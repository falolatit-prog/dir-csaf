"""Evidence-linked movement reconciliation with learned transition-frequency scores."""
import json
import math
import uuid
from collections import Counter
from datetime import datetime,timezone
from dircsaf import get_object, audit, now

def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS movement_log(
      id TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES objects(id),
      from_location TEXT NOT NULL,to_location TEXT NOT NULL,effective_at TEXT NOT NULL,
      evidence_ref TEXT NOT NULL,reviewed_by TEXT NOT NULL,created_at TEXT NOT NULL,
      UNIQUE(object_id,effective_at,evidence_ref));
    CREATE TABLE IF NOT EXISTS movement_findings(
      id TEXT PRIMARY KEY,object_id TEXT NOT NULL REFERENCES objects(id),
      result TEXT NOT NULL,actor TEXT NOT NULL,created_at TEXT NOT NULL);
    """)

def require_text(p,key,max_len=512):
    value=p.get(key)
    if not isinstance(value,str) or not value.strip() or len(value)>max_len:
        raise ValueError(key+" required")
    return value.strip()

def record(db,p,actor):
    oid=require_text(p,"object_id",128)
    if not get_object(db,oid): raise LookupError("object not found")
    origin=require_text(p,"from_location");target=require_text(p,"to_location")
    if origin.casefold()==target.casefold():raise ValueError("movement must change location")
    evidence=require_text(p,"evidence_ref",1000)
    stamp=datetime.fromisoformat(require_text(p,"effective_at").replace("Z","+00:00"))
    if stamp.tzinfo is None or stamp>datetime.now(timezone.utc):raise ValueError("past timestamp with timezone required")
    mid=str(uuid.uuid4())
    with db:
        db.execute("INSERT INTO movement_log VALUES(?,?,?,?,?,?,?,?)",
                   (mid,oid,origin,target,stamp.astimezone(timezone.utc).isoformat(),evidence,actor,now()))
        audit(db,"reviewed_movement_record",mid,actor,{"object_id":oid,"evidence_ref":evidence})
    return {"id":mid,"status":"reviewed_record_imported","object_id":oid}

def norm(s): return s.strip().casefold()

def surprise(history,origin,target):
    # Categorical transition model fitted only to earlier reviewed movements.
    start,end=norm(origin),norm(target)
    targets={norm(r["to_location"]) for r in history}
    counts=Counter((norm(r["from_location"]),norm(r["to_location"])) for r in history)
    origins=Counter(norm(r["from_location"]) for r in history)
    if len(history)<30 or origins[start]<5:
        return {"status":"insufficient_transition_history","prior_movements":len(history),"prior_from_location":origins[start]}
    # Reserve an unseen destination bucket; add-one smoothing.
    probability=(counts[(start,end)]+1)/(origins[start]+len(targets)+1)
    return {"status":"learned_transition_score","negative_log_likelihood":-math.log(probability),
            "prior_movements":len(history),"prior_from_location":origins[start],
            "prior_same_transition":counts[(start,end)],"model":"smoothed_categorical_transition_v1",
            "limitation":"Relative rarity, not a calibrated probability of loss or misconduct."}

def reconcile(db,p,actor):
    oid=require_text(p,"object_id",128)
    obj=get_object(db,oid)
    if not obj:raise LookupError("object not found")
    movements=db.execute("SELECT * FROM movement_log WHERE object_id=? ORDER BY effective_at,id LIMIT 1001",(oid,)).fetchall()
    if len(movements)>1000:raise ValueError("movement history exceeds supported review window")
    obs=db.execute("SELECT * FROM observations WHERE object_id=? ORDER BY observed_at DESC,id DESC LIMIT 1",(oid,)).fetchone()
    discrepancies=[]
    for i,r in enumerate(movements):
        if i and (norm(movements[i-1]["to_location"])!=norm(r["from_location"]) or movements[i-1]["effective_at"]==r["effective_at"]):
            discrepancies.append({"kind":"movement_chain_conflict","evidence_ids":[movements[i-1]["id"],r["id"]]})
    if movements and norm(obj["expected_location"])!=norm(movements[-1]["to_location"]):
        discrepancies.append({"kind":"catalog_movement_disagreement","evidence_ids":[oid,movements[-1]["id"]]})
    if obs and norm(obj["expected_location"])!=norm(obs["observed_location"]):
        discrepancies.append({"kind":"catalog_observation_disagreement","evidence_ids":[oid,obs["id"]]})
    as_of=[r for r in movements if obs and r["effective_at"]<=obs["observed_at"]]
    if obs and as_of and norm(as_of[-1]["to_location"])!=norm(obs["observed_location"]):
        discrepancies.append({"kind":"movement_observation_disagreement","evidence_ids":[as_of[-1]["id"],obs["id"]]})
    model={"status":"insufficient_transition_history"}
    if movements:
        latest=movements[-1]
        history=db.execute("SELECT from_location,to_location FROM movement_log WHERE effective_at<? ORDER BY effective_at DESC,id DESC LIMIT 10000",(latest["effective_at"],)).fetchall()
        model=surprise(history,latest["from_location"],latest["to_location"])
        model["movement_id"]=latest["id"]
    result={"finding_id":str(uuid.uuid4()),"object_id":oid,"catalog_location":obj["expected_location"],
            "latest_movement":dict(movements[-1]) if movements else None,"latest_observation":dict(obs) if obs else None,
            "discrepancies":discrepancies,"transition_model":model,
            "status":"review_required" if discrepancies else "insufficient_evidence" if not obs or not movements else "records_consistent_unverified"}
    with db:
        db.execute("INSERT INTO movement_findings VALUES(?,?,?,?,?)",(result["finding_id"],oid,json.dumps(result),actor,now()))
        audit(db,"movement_reconciliation",result["finding_id"],actor,{"object_id":oid,"discrepancy_count":len(discrepancies)})
    return result

def records(db):
    return {"movements":[dict(r) for r in db.execute("SELECT * FROM movement_log ORDER BY effective_at DESC LIMIT 100")],
            "findings":[json.loads(r[0]) for r in db.execute("SELECT result FROM movement_findings ORDER BY created_at DESC LIMIT 100")]}
