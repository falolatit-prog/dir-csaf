"""Persistent media, environmental measurements, and fitted-model workflows."""
import base64
import hashlib
import io
import json
import math
import uuid
from datetime import datetime, timezone
from PIL import Image, ImageOps
from dircsaf import get_object, audit, now
from intelligence import train_risk_model, predict_risk

Image.MAX_IMAGE_PIXELS = 12000000

def initialize_extensions(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS photos(
      id TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES objects(id),
      digest TEXT NOT NULL, image BLOB NOT NULL, thumbnail TEXT NOT NULL,
      actor TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(object_id,digest));
    CREATE TABLE IF NOT EXISTS photo_originals(
      photo_id TEXT PRIMARY KEY REFERENCES photos(id), bytes BLOB NOT NULL, mime TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS environment(
      id TEXT PRIMARY KEY, location TEXT NOT NULL, temperature REAL NOT NULL,
      humidity REAL NOT NULL, measured_at TEXT NOT NULL, actor TEXT NOT NULL,
      created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS environment_limits(
      location TEXT PRIMARY KEY, min_temperature REAL NOT NULL,max_temperature REAL NOT NULL,
      min_humidity REAL NOT NULL,max_humidity REAL NOT NULL, actor TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fitted_models(
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, model TEXT NOT NULL,
      actor TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL);
    """)

def text(value, name, limit=256):
    if not isinstance(value,str) or not value.strip() or len(value)>limit:
        raise ValueError(name+" is required")
    return value.strip()

def decode_photo(encoded):
    if not isinstance(encoded,str) or len(encoded)>850000:
        raise ValueError("photo exceeds upload limit")
    raw=base64.b64decode(encoded,validate=True)
    if not raw or len(raw)>630000: raise ValueError("invalid photo size")
    try:
        with Image.open(io.BytesIO(raw)) as im:
            if im.format not in ("JPEG","PNG") or im.width*im.height>12000000:
                raise ValueError("unsupported image")
            im.load()
            clean=ImageOps.exif_transpose(im).convert("RGB")
            clean.thumbnail((1600,1600))
            out=io.BytesIO();clean.save(out,"JPEG",quality=85)
            thumb=clean.copy();thumb.thumbnail((240,240))
            t=io.BytesIO();thumb.save(t,"JPEG",quality=65)
            return raw,out.getvalue(),base64.b64encode(t.getvalue()).decode()
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("invalid photo") from exc

def upload_photo(db,p,actor):
    oid=text(p["object_id"],"object ID",128)
    if get_object(db,oid) is None: raise LookupError("object not found")
    original,clean,thumb=decode_photo(p["image_base64"])
    digest=hashlib.sha256(original).hexdigest()
    eid=hashlib.sha256((oid+"\0"+digest).encode()).hexdigest()
    with db:
        cur=db.execute("INSERT OR IGNORE INTO photos VALUES(?,?,?,?,?,?,?)",
                       (eid,oid,digest,clean,thumb,actor,now()))
        if cur.rowcount:
            db.execute("INSERT INTO photo_originals VALUES(?,?,?)",(eid,original,"image/png" if original[:4]==bytes((137,80,78,71)) else "image/jpeg"))
            db.execute("INSERT INTO evidence VALUES(?,?,?,?,?,?,?)",
                       (eid,oid,"photo","photo:"+eid,hashlib.sha256(clean).hexdigest(),actor,now()))
            audit(db,"photo_received",eid,actor,{"object_id":oid,"original_sha256":digest,"stored_sha256":hashlib.sha256(clean).hexdigest()})
    return {"id":eid,"object_id":oid,"reference":"photo:"+eid,"original_sha256":digest,
            "stored_sha256":hashlib.sha256(clean).hexdigest(),"status":"received_not_authenticated"}

def photo_content(db,pid):
    row=db.execute("SELECT id,object_id,image,actor,created_at FROM photos WHERE id=?",(pid,)).fetchone()
    if row is None: raise LookupError("photo not found")
    original=db.execute("SELECT bytes,mime FROM photo_originals WHERE photo_id=?",(pid,)).fetchone()
    if original is None: return {"id":row["id"],"object_id":row["object_id"],"image_base64":base64.b64encode(row["image"]).decode(),"mime":"image/jpeg","sha256":hashlib.sha256(row["image"]).hexdigest(),"variant":"normalized"}
    return {"id":row["id"],"object_id":row["object_id"],"image_base64":base64.b64encode(original["bytes"]).decode(),"mime":original["mime"],"sha256":hashlib.sha256(original["bytes"]).hexdigest(),"variant":"received_original"}

def catalog(db):
    # One bounded thumbnail per object; no original bytes in the list.
    return [dict(r) for r in db.execute("""SELECT o.*,
        (SELECT thumbnail FROM photos p WHERE p.object_id=o.id ORDER BY created_at DESC,id DESC LIMIT 1) AS thumbnail
        FROM objects o ORDER BY o.id LIMIT 50""")]

def photo_list(db,oid):
    return [dict(r) for r in db.execute("SELECT id,object_id,digest,actor,created_at FROM photos WHERE object_id=? ORDER BY created_at,id LIMIT 100",(oid,))]

def features(db,pid):
    row=db.execute("SELECT image FROM photos WHERE id=?",(pid,)).fetchone()
    if row is None: raise LookupError("photo not found")
    with Image.open(io.BytesIO(row[0])) as im:
        # Spatial RGB averages plus channel histograms; not a pretrained vision network.
        im=im.convert("RGB")
        small=im.resize((8,8))
        values=[v/255 for pixel in small.getdata() for v in pixel]
        hist=im.histogram()
        n=im.width*im.height
        values += [sum(hist[c*256+i:c*256+i+32])/n for c in range(3) for i in range(0,256,32)]
        return values

def delta(a,b):
    return [abs(x-y) for x,y in zip(a,b)]

def fit_centroids(rows):
    groups={}
    for label,x in rows: groups.setdefault(label,[]).append(x)
    if len(groups)<2 or any(len(v)<2 for v in groups.values()):
        raise ValueError("at least two distinct examples per class and two classes required")
    return {k:[sum(col)/len(v) for col in zip(*v)] for k,v in groups.items()}

def classify(centroids,x):
    results=[{"label":k,"distance":round(math.sqrt(sum((a-b)**2 for a,b in zip(v,x))/len(x)),6)}
             for k,v in centroids.items()]
    return sorted(results,key=lambda r:(r["distance"],r["label"]))

def train(db,p,actor):
    kind=p["kind"]; examples=p["examples"]; source=text(p["source"],"label provenance",1000)
    if not isinstance(examples,list) or not 4<=len(examples)<=200:
        raise ValueError("4 to 200 labeled examples required")
    if kind=="risk":
        horizon=p.get("horizon_days")
        if type(horizon) is not int or not 1<=horizon<=3650: raise ValueError("risk horizon_days must be 1 to 3650")
        model=train_risk_model(examples)
        model["horizon_days"]=horizon
        model["training_feature_hashes"]=sorted({hashlib.sha256(json.dumps(e["features"],sort_keys=True).encode()).hexdigest() for e in examples})
        if len(model["training_feature_hashes"])!=len(examples): raise ValueError("duplicate feature vectors")
    elif kind in ("recognition","condition_change"):
        rows=[]; seen=set()
        for e in examples:
            if kind=="recognition":
                pid=e["photo_id"]; label=text(e["label"],"label",128)
                obj=db.execute("SELECT object_id FROM photos WHERE id=?",(pid,)).fetchone()
                if not obj or obj[0]!=label: raise ValueError("photo and object label mismatch")
                key=pid; x=features(db,pid)
            else:
                a,b=e["before"],e["after"]; label=e["label"]
                if a==b or label not in ("changed","unchanged"): raise ValueError("invalid change label")
                pair=db.execute("SELECT DISTINCT object_id FROM photos WHERE id IN (?,?)",(a,b)).fetchall()
                if len(pair)!=1: raise ValueError("compare photographs of the same object")
                key=tuple(sorted((a,b))); x=delta(features(db,a),features(db,b))
            if key in seen: raise ValueError("duplicate example")
            seen.add(key); rows.append((label,x))
        model={"centroids":fit_centroids(rows),"training_count":len(rows),"training_photo_ids":sorted({pid for key in seen for pid in ((key,) if isinstance(key,str) else key)})}
    else: raise ValueError("unknown model kind")
    mid=str(uuid.uuid4())
    with db:
        db.execute("INSERT INTO fitted_models VALUES(?,?,?,?,?,?)",(mid,kind,json.dumps(model),actor,source,now()))
        audit(db,"model_fitted",mid,actor,{"kind":kind,"source":source})
    return {"id":mid,"kind":kind,"validation_status":"not_validated"}

def models(db):
    return [dict(r) for r in db.execute("SELECT id,kind,actor,source,created_at FROM fitted_models ORDER BY created_at DESC LIMIT 100")]

def predict(db,p,actor):
    row=db.execute("SELECT * FROM fitted_models WHERE id=?",(p["model_id"],)).fetchone()
    if not row: raise LookupError("model not found")
    model=json.loads(row["model"]); kind=row["kind"]
    if kind=="recognition":
        result={"candidates":classify(model["centroids"],features(db,p["photo_id"]))[:5]}
    elif kind=="condition_change":
        a,b=p["before"],p["after"]
        if a==b or len(db.execute("SELECT DISTINCT object_id FROM photos WHERE id IN (?,?)",(a,b)).fetchall())!=1:
            raise ValueError("distinct photos of the same object required")
        result={"candidates":classify(model["centroids"],delta(features(db,a),features(db,b))),
                "limitation":"Lighting, camera angle and background can resemble condition change."}
    else:
        result=predict_risk(model,p["features"])
        result["horizon_days"]=model.get("horizon_days")
    result.update({"model_id":row["id"],"kind":kind,"validation_status":"not_validated",
                   "decision":"human_review_required"})
    with db: audit(db,"model_inference",row["id"],actor,{"kind":kind,"result":result})
    return result

def record_environment(db,p,actor):
    location=text(p["location"],"location")
    t,h=float(p["temperature_c"]),float(p["relative_humidity"])
    if not math.isfinite(t) or not math.isfinite(h) or not -80<=t<=100 or not 0<=h<=100:
        raise ValueError("invalid temperature or humidity")
    measured=text(p["measured_at"],"measurement time")
    stamp=datetime.fromisoformat(measured.replace("Z","+00:00"))
    if stamp.tzinfo is None: raise ValueError("timezone required")
    eid=str(uuid.uuid4())
    with db:
        db.execute("INSERT INTO environment VALUES(?,?,?,?,?,?,?)",(eid,location,t,h,stamp.astimezone(timezone.utc).isoformat(),actor,now()))
        audit(db,"environment_recorded",eid,actor,{"location":location})
    return {"id":eid}

def set_environment_limits(db,p,actor):
    location=text(p["location"],"location")
    vals=[float(p[k]) for k in ("min_temperature","max_temperature","min_humidity","max_humidity")]
    if not all(math.isfinite(x) for x in vals) or not -80<=vals[0]<vals[1]<=100 or not 0<=vals[2]<vals[3]<=100:
        raise ValueError("invalid environmental limits")
    with db:
        db.execute("INSERT OR REPLACE INTO environment_limits VALUES(?,?,?,?,?,?,?)",(location,*vals,actor,now()))
        audit(db,"environment_limits_configured",location,actor,{"limits":vals})
    return {"location":location,"limits":vals}

def environment(db):
    rows=db.execute("""SELECT e.*,l.min_temperature,l.max_temperature,l.min_humidity,l.max_humidity
        FROM environment e LEFT JOIN environment_limits l ON e.location=l.location
        ORDER BY measured_at DESC LIMIT 100""")
    out=[]
    for row in rows:
        r=dict(row)
        r["status"]="limits_not_configured" if r["min_temperature"] is None else (
            "outside_configured_range" if not r["min_temperature"]<=r["temperature"]<=r["max_temperature"] or not r["min_humidity"]<=r["humidity"]<=r["max_humidity"] else "within_configured_range")
        out.append(r)
    return out

def evaluate(db,p,actor):
    row=db.execute("SELECT * FROM fitted_models WHERE id=?",(p["model_id"],)).fetchone()
    if not row: raise LookupError("model not found")
    examples=p["examples"]
    source=text(p["source"],"evaluation label provenance",1000)
    if not isinstance(examples,list) or not 2<=len(examples)<=200: raise ValueError("2 to 200 labeled examples required")
    model=json.loads(row["model"]); kind=row["kind"]; truth=[]; predictions=[]; seen=set()
    for e in examples:
        label=e["label"]
        if kind=="recognition":
            pid=e["photo_id"]; ids=[pid]
            obj=db.execute("SELECT object_id FROM photos WHERE id=?",(pid,)).fetchone()
            if obj is None or obj[0]!=label: raise ValueError("evaluation label mismatch")
            if label not in model["centroids"]: raise ValueError("label outside fitted classes")
            pred=classify(model["centroids"],features(db,pid))[0]["label"]
        elif kind=="condition_change":
            ids=[e["before"],e["after"]]
            if ids[0]==ids[1] or label not in ("changed","unchanged"): raise ValueError("invalid pair")
            if len(db.execute("SELECT DISTINCT object_id FROM photos WHERE id IN (?,?)",ids).fetchall())!=1: raise ValueError("different objects")
            pred=classify(model["centroids"],delta(features(db,ids[0]),features(db,ids[1])))[0]["label"]
        else:
            if type(label) is not int or label not in (0,1): raise ValueError("binary label required")
            ids=[hashlib.sha256(json.dumps(e["features"],sort_keys=True).encode()).hexdigest()]
            if ids[0] in model.get("training_feature_hashes",[]): raise ValueError("training features cannot be reused for evaluation")
            pred=int(predict_risk(model,e["features"])["score"]>=0.5)
        if kind!="risk" and set(ids)&set(model.get("training_photo_ids",[])): raise ValueError("training photos cannot be reused for evaluation")
        key=tuple(sorted(ids))
        if key in seen: raise ValueError("duplicate evaluation example")
        seen.add(key); truth.append(label); predictions.append(pred)
    if len(set(truth))<2: raise ValueError("evaluation needs at least two outcome classes")
    correct=sum(a==b for a,b in zip(truth,predictions))
    confusion={}
    for a,b in zip(truth,predictions):
        key=str(a)+" -> "+str(b);confusion[key]=confusion.get(key,0)+1
    result={"model_id":row["id"],"kind":kind,"n":len(truth),"correct":correct,"accuracy":correct/len(truth),
            "confusion":confusion,"source":source,"status":"user_supplied_evaluation_not_independently_validated",
            "limitation":"Dataset representativeness and label independence are not established; risk temporal and collection-level partitioning requires external verification."}
    with db: audit(db,"model_evaluation",row["id"],actor,result)
    return result
