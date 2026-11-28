"""Time-separated preservation forecasting from immutable evidence snapshots."""
import json
import math
import uuid
from datetime import datetime,timedelta,timezone
from dircsaf import audit,now,get_object
from intelligence import sigmoid

FEATURES=("condition_severity","environment_excursion_fraction","visual_change_distance","unresolved_discrepancy")
SEVERITY={"good":0.0,"fair":1/3,"poor":2/3,"critical":1.0}
HORIZON=90

def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS preservation_snapshots(
      id TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES objects(id),
      captured_at TEXT NOT NULL, features TEXT NOT NULL, evidence TEXT NOT NULL,
      actor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS preservation_outcomes(
      snapshot_id TEXT PRIMARY KEY REFERENCES preservation_snapshots(id),
      label INTEGER NOT NULL CHECK(label IN (0,1)), evidence_ref TEXT NOT NULL,
      actor TEXT NOT NULL, recorded_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS preservation_models(
      id TEXT PRIMARY KEY, model TEXT NOT NULL, evaluation TEXT NOT NULL,
      actor TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS preservation_predictions(
      id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL REFERENCES preservation_snapshots(id),
      model_id TEXT NOT NULL REFERENCES preservation_models(id),
      result TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL);
    """)

def capture(db,p,actor):
    oid=p["object_id"]
    if not get_object(db,oid): raise LookupError("object not found")
    # Snapshot only present evidence; never reconstruct earlier features from current records.
    from sync import initialize as init_sync
    init_sync(db)
    obs=db.execute("""SELECT o.*,d.condition,d.photo_id FROM observations o
      JOIN inspection_details d ON d.observation_id=o.id WHERE o.object_id=?
      ORDER BY o.observed_at DESC,o.id DESC LIMIT 1""",(oid,)).fetchone()
    missing=[]
    if obs is None or obs["condition"] not in SEVERITY or not obs["photo_id"]:
        missing.append("dated_inspection_with_known_condition_and_photo")
    if missing: return {"status":"insufficient_evidence","missing":missing}
    captured=datetime.now(timezone.utc)
    try: observed=datetime.fromisoformat(obs["observed_at"])
    except ValueError: raise ValueError("invalid observation timestamp")
    if observed.tzinfo is None or not captured-timedelta(days=30)<=observed<=captured:
        return {"status":"insufficient_evidence","missing":["inspection_within_previous_30_days"]}
    readings=db.execute("""SELECT * FROM environment WHERE location=? AND measured_at>=? AND measured_at<=?
      ORDER BY measured_at,id""",(obs["observed_location"],(captured-timedelta(days=30)).isoformat(),captured.isoformat())).fetchall()
    limits=db.execute("SELECT * FROM environment_limits WHERE location=?",(obs["observed_location"],)).fetchone()
    if len(readings)<3 or limits is None: missing.append("three_environment_readings_and_location_limits")
    found=db.execute("SELECT result FROM vision_findings WHERE photo_id=? AND kind='condition_change' ORDER BY created_at DESC LIMIT 1",(obs["photo_id"],)).fetchone()
    if found is None: missing.append("learned_comparison_with_earlier_photo")
    if missing:return {"status":"insufficient_evidence","missing":missing}
    change=json.loads(found[0])
    distance=change.get("mean_distance")
    if not isinstance(distance,(int,float)) or not math.isfinite(distance) or not 0<=distance<=2:
        raise ValueError("invalid visual distance")
    exceptions=[r["id"] for r in readings if not (limits["min_temperature"]<=r["temperature"]<=limits["max_temperature"] and limits["min_humidity"]<=r["humidity"]<=limits["max_humidity"])]
    cases=[r[0] for r in db.execute("SELECT id FROM cases WHERE object_id=? AND status='needs_evidence'",(oid,))]
    features=[SEVERITY[obs["condition"]],len(exceptions)/len(readings),distance/2,float(bool(cases))]
    evidence={"observation_id":obs["id"],"photo_id":obs["photo_id"],"recorded_location":obs["observed_location"],
              "environment_ids":[r["id"] for r in readings],"excursion_ids":exceptions,"limits":dict(limits),
              "vision_finding_id":change["finding_id"],"unresolved_case_ids":cases}
    sid=str(uuid.uuid4());stamp=captured.isoformat()
    with db:
        db.execute("INSERT INTO preservation_snapshots VALUES(?,?,?,?,?,?)",(sid,oid,stamp,json.dumps(features),json.dumps(evidence),actor))
        audit(db,"preservation_snapshot",sid,actor,{"object_id":oid,"evidence":evidence})
    return {"status":"snapshot_recorded","snapshot_id":sid,"object_id":oid,"captured_at":stamp,"horizon_days":HORIZON,
            "features":dict(zip(FEATURES,features)),"evidence":evidence}

def outcome(db,p,actor):
    sid=p["snapshot_id"]; row=db.execute("SELECT * FROM preservation_snapshots WHERE id=?",(sid,)).fetchone()
    if not row: raise LookupError("snapshot not found")
    if actor==row["actor"]: raise ValueError("outcome must be recorded by a different reviewer")
    if datetime.now(timezone.utc)<datetime.fromisoformat(row["captured_at"])+timedelta(days=HORIZON):
        raise ValueError("90-day observation horizon has not elapsed")
    label=p["label"];ref=p["evidence_ref"]
    if type(label) is not int or label not in (0,1) or not isinstance(ref,str) or not ref.strip() or len(ref)>1000:
        raise ValueError("reviewed binary outcome and evidence required")
    if ref in json.dumps(json.loads(row["evidence"])):
        raise ValueError("provide independent follow-up evidence")
    stamp=now()
    with db:
        db.execute("INSERT INTO preservation_outcomes VALUES(?,?,?,?,?)",(sid,label,ref,actor,stamp))
        audit(db,"preservation_outcome_recorded",sid,actor,{"label":label,"evidence_ref":ref,"horizon_days":HORIZON})
    return {"snapshot_id":sid,"label":label,"status":"reviewer_recorded_outcome"}

def score(model,x):
    return sigmoid(model["bias"]+sum(w*v for w,v in zip(model["weights"],x)))

def fit_rows(rows):
    weights=[0.0]*4;bias=0.0
    for _ in range(600):
        errors=[score({"weights":weights,"bias":bias},x)-y for x,y in rows]
        n=len(rows)
        weights=[w-.2*(sum(e*x[j] for e,(x,y) in zip(errors,rows))/n+.01*w) for j,w in enumerate(weights)]
        bias-=.2*sum(errors)/n
    return {"weights":weights,"bias":bias}

def fit(db,p,actor):
    cutoff=datetime.fromisoformat(p["cutoff"].replace("Z","+00:00"))
    if cutoff.tzinfo is None: raise ValueError("cutoff needs timezone")
    cutoff=cutoff.astimezone(timezone.utc)
    rows=db.execute("""SELECT s.*,o.label,o.recorded_at FROM preservation_snapshots s
        JOIN preservation_outcomes o ON o.snapshot_id=s.id ORDER BY s.captured_at,s.id LIMIT 10001""").fetchall()
    if len(rows)>10000:raise ValueError("partition dataset before fitting")
    train=[r for r in rows if datetime.fromisoformat(r["recorded_at"])<=cutoff and datetime.fromisoformat(r["captured_at"])+timedelta(days=HORIZON)<=cutoff]
    train_objects={r["object_id"] for r in train}
    held=[r for r in rows if datetime.fromisoformat(r["captured_at"])>cutoff and r["object_id"] not in train_objects]
    if len(train)<20 or len(held)<10 or len({r["object_id"] for r in train})<5 or len({r["object_id"] for r in held})<5 or any(len({r["label"] for r in group})!=2 for group in (train,held)):
        return {"status":"insufficient_labeled_history","train_count":len(train),"heldout_count":len(held),
          "requirement":"20 training, 10 later held-out snapshots, at least 5 distinct objects in each split, both outcomes in both splits"}
    # Cap repeat observations from the same object by choosing the first snapshot per object.
    def unique_objects(group):
        chosen={}
        for r in group:chosen.setdefault(r["object_id"],r)
        return list(chosen.values())
    train,held=unique_objects(train),unique_objects(held)
    if len(train)<20 or len(held)<10 or any(len({r["label"] for r in group})!=2 for group in (train,held)):
        return {"status":"insufficient_independent_objects","train_count":len(train),"heldout_count":len(held),
                "requirement":"20 distinct training objects and 10 distinct later held-out objects, both classes"}
    samples=lambda group:[(json.loads(r["features"]),r["label"]) for r in group]
    tr,te=samples(train),samples(held)
    model=fit_rows(tr);base=sum(y for x,y in tr)/len(tr)
    probs=[score(model,x) for x,y in te]
    brier=sum((q-y)**2 for q,(x,y) in zip(probs,te))/len(te)
    baseline=sum((base-y)**2 for x,y in te)/len(te)
    evaluation={"train_count":len(tr),"heldout_count":len(te),"brier":brier,"constant_prevalence_brier":baseline,
                "model_beats_prevalence":brier<baseline,"cutoff":cutoff.isoformat(),
                "train_snapshot_ids":[r["id"] for r in train],"heldout_snapshot_ids":[r["id"] for r in held]}
    mid=str(uuid.uuid4())
    with db:
        db.execute("INSERT INTO preservation_models VALUES(?,?,?,?,?)",(mid,json.dumps(model),json.dumps(evaluation),actor,now()))
        audit(db,"preservation_model_fitted",mid,actor,evaluation)
    return {"status":"fitted_exploratory","model_id":mid,"horizon_days":HORIZON,"evaluation":evaluation}

def predict(db,p,actor):
    s=db.execute("SELECT * FROM preservation_snapshots WHERE id=?",(p["snapshot_id"],)).fetchone()
    m=db.execute("SELECT * FROM preservation_models WHERE id=?",(p["model_id"],)).fetchone()
    if not s or not m:raise LookupError("snapshot or model not found")
    ev=json.loads(m["evaluation"])
    if not ev["model_beats_prevalence"]:
        return {"status":"abstained","reason":"held-out Brier score did not beat prevalence baseline"}
    if s["id"] in ev["train_snapshot_ids"]+ev["heldout_snapshot_ids"] or s["captured_at"]<=m["created_at"]:
        raise ValueError("use a new evidence snapshot captured after model fitting")
    model=json.loads(m["model"]);x=json.loads(s["features"])
    result={"status":"advisory_model_score","prediction_id":str(uuid.uuid4()),"snapshot_id":s["id"],"object_id":s["object_id"],
            "model_id":m["id"],"horizon_days":HORIZON,"score":score(model,x),
            "contributions":dict(zip(FEATURES,[w*v for w,v in zip(model["weights"],x)])),
            "evidence":json.loads(s["evidence"]),"decision":"conservator_review_required",
            "limitation":"Exploratory score, not a validated or calibrated deterioration probability"}
    with db:
        db.execute("INSERT INTO preservation_predictions VALUES(?,?,?,?,?,?)",(result["prediction_id"],s["id"],m["id"],json.dumps(result),actor,now()))
        audit(db,"preservation_prediction",result["prediction_id"],actor,result)
    return result

def records(db):
    return {"snapshots":[dict(r) for r in db.execute("SELECT id,object_id,captured_at FROM preservation_snapshots ORDER BY captured_at DESC LIMIT 100")],
            "models":[{"id":r["id"],"evaluation":json.loads(r["evaluation"]),"created_at":r["created_at"]} for r in db.execute("SELECT * FROM preservation_models ORDER BY created_at DESC LIMIT 20")],
            "predictions":[json.loads(r[0]) for r in db.execute("SELECT result FROM preservation_predictions ORDER BY created_at DESC LIMIT 50")]}
