"""Institutional DINOv2 inference. No heuristic fallback on model failure."""
import os
import io
import json
import math
import threading
import hashlib
from PIL import Image, ImageOps
from dircsaf import audit, now, get_object

MODEL="facebook/dinov2-small"
REVISION="ed25f3a31f01632728cabb09d1542f84ab7b0056"
_LOCK=threading.Lock()
_MODEL=None

class VisionUnavailable(RuntimeError): pass

def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS vision_references(
      photo_id TEXT PRIMARY KEY REFERENCES photos(id),
      object_id TEXT NOT NULL REFERENCES objects(id),
      model_revision TEXT NOT NULL, embedding TEXT NOT NULL,
      source_evidence TEXT NOT NULL, approved_by TEXT NOT NULL, approved_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS vision_findings(
      id TEXT PRIMARY KEY, photo_id TEXT NOT NULL REFERENCES photos(id),
      kind TEXT NOT NULL, result TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL);
    """)

def encoder():
    global _MODEL
    if os.environ.get("DIRCSAF_ENABLE_VISION")!="1":
        raise VisionUnavailable("Institutional vision engine is not enabled")
    if _MODEL is None:
        try:
            import torch
            from transformers import AutoImageProcessor, AutoModel
            torch.set_num_threads(2)
            processor=AutoImageProcessor.from_pretrained(MODEL,revision=REVISION,trust_remote_code=False)
            model=AutoModel.from_pretrained(MODEL,revision=REVISION,trust_remote_code=False,use_safetensors=True).eval()
            _MODEL=(torch,processor,model)
        except Exception as exc:
            raise VisionUnavailable("Pretrained model could not be loaded") from exc
    return _MODEL

def embed(raw):
    with _LOCK:
        torch,processor,model=encoder()
        with Image.open(io.BytesIO(raw)) as img:
            frame=ImageOps.pad(img.convert("RGB"),(224,224),color="white")
            inputs=processor(images=frame,return_tensors="pt")
        with torch.inference_mode():
            result=model(**inputs).last_hidden_state[0].cpu()
        if tuple(result.shape)!=(257,384):
            raise VisionUnavailable("Unexpected model output shape")
        return result[0].tolist(),result[1:].tolist()

def photo(db,pid):
    if not isinstance(pid,str) or len(pid)!=64: raise ValueError("invalid photo identifier")
    row=db.execute("SELECT id,object_id,image FROM photos WHERE id=?",(pid,)).fetchone()
    if row is None: raise LookupError("photo not found")
    return row

def cosine(a,b):
    if len(a)!=len(b) or not a or any(not math.isfinite(v) for v in [*a,*b]):
        raise ValueError("invalid embedding")
    aa=sum(x*x for x in a); bb=sum(y*y for y in b)
    if aa==0 or bb==0: raise ValueError("zero embedding")
    return max(-1.,min(1.,sum(x*y for x,y in zip(a,b))/math.sqrt(aa*bb)))

def approve_reference(db,p,actor):
    r=photo(db,p["photo_id"])
    evidence=p.get("evidence_ref")
    if not isinstance(evidence,str) or not evidence.strip() or len(evidence)>1000:
        raise ValueError("independent identity evidence reference required")
    global_vector,_=embed(r["image"])
    with db:
        db.execute("INSERT OR REPLACE INTO vision_references VALUES(?,?,?,?,?,?,?)",
                   (r["id"],r["object_id"],REVISION,json.dumps(global_vector),evidence,actor,now()))
        audit(db,"vision_reference_approved",r["id"],actor,{"object_id":r["object_id"],"evidence_ref":evidence,"model_revision":REVISION})
    return {"photo_id":r["id"],"object_id":r["object_id"],"status":"reviewer_designated_reference","model_revision":REVISION}

def record(db,query,kind,result,actor):
    # Persist output and link it to photo evidence; never change inventory automatically.
    import uuid
    result.update({"finding_id":str(uuid.uuid4()),"model":MODEL,"model_revision":REVISION,
                   "photo_id":query["id"],"object_id":query["object_id"],"decision":"human_review_required"})
    with db:
        db.execute("INSERT INTO vision_findings VALUES(?,?,?,?,?,?)",
                   (result["finding_id"],query["id"],kind,json.dumps(result),actor,now()))
        audit(db,"learned_vision_finding",result["finding_id"],actor,{"kind":kind,"photo_id":query["id"],"model_revision":REVISION})
    return result

def recognize(db,p,actor):
    query=photo(db,p["photo_id"])
    rows=db.execute("SELECT * FROM vision_references WHERE model_revision=? AND photo_id<>? ORDER BY photo_id LIMIT 1001",(REVISION,query["id"])).fetchall()
    if len(rows)>1000: raise ValueError("reference index exceeds 1000 photos; partition index before searching")
    if not rows:
        return record(db,query,"recognition",{"status":"insufficient_reference_evidence","candidates":[]},actor)
    vector,_=embed(query["image"])
    best={}
    for r in rows:
        score=cosine(vector,json.loads(r["embedding"]))
        candidate={"object_id":r["object_id"],"photo_id":r["photo_id"],"similarity":score,"reference_evidence":r["source_evidence"]}
        if r["object_id"] not in best or score>best[r["object_id"]]["similarity"]: best[r["object_id"]]=candidate
    ranked=sorted(best.values(),key=lambda r:(-r["similarity"],r["object_id"]))[:5]
    return record(db,query,"recognition",{"status":"ranked_candidates","candidates":ranked,"reference_count":len(rows),
        "label_agreement":ranked[0]["object_id"]==query["object_id"],
        "limitation":"No calibrated match threshold; label agreement is not identity verification."},actor)

def change(db,p,actor):
    a=photo(db,p["before"]);b=photo(db,p["after"])
    if a["id"]==b["id"] or a["object_id"]!=b["object_id"]: raise ValueError("distinct photographs of the same recorded object required")
    av,ap=embed(a["image"]);bv,bp=embed(b["image"])
    values=[1-cosine(x,y) for x,y in zip(ap,bp)]
    return record(db,b,"condition_change",{"status":"visual_change_review","before":a["id"],"grid":16,
      "patch_distances":values,"mean_distance":sum(values)/len(values),"max_distance":max(values),
      "global_similarity":cosine(av,bv),"limitation":"Requires aligned capture conditions; visual change is not a damage diagnosis."},actor)

def findings(db):
    return [json.loads(r[0]) for r in db.execute("SELECT result FROM vision_findings ORDER BY created_at DESC LIMIT 100")]
