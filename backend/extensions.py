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
    CREATE TABLE IF NOT EXISTS environment(
      id TEXT PRIMARY KEY, location TEXT NOT NULL, temperature REAL NOT NULL,
      humidity REAL NOT NULL, measured_at TEXT NOT NULL, actor TEXT NOT NULL,
      created_at TEXT NOT NULL);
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
            db.execute("INSERT INTO evidence VALUES(?,?,?,?,?,?,?)",
                       (eid,oid,"photo","photo:"+eid,hashlib.sha256(clean).hexdigest(),actor,now()))
            audit(db,"photo_received",eid,actor,{"object_id":oid,"original_sha256":digest,"stored_sha256":hashlib.sha256(clean).hexdigest()})
    return {"id":eid,"object_id":oid,"reference":"photo:"+eid,"original_sha256":digest,
            "stored_sha256":hashlib.sha256(clean).hexdigest(),"status":"received_not_authenticated"}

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
        model=train_risk_model(examples)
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
        model={"centroids":fit_centroids(rows),"training_count":len(rows)}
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

def environment(db):
    return [dict(r) for r in db.execute("SELECT * FROM environment ORDER BY measured_at DESC LIMIT 100")]
