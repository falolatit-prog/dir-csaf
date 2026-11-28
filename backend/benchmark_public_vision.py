"""Benchmark on Met public-domain catalog objects with separate published views.
No accuracy claim if alternate-view coverage is inadequate."""
import base64
import hashlib
import io
import json
import os
import urllib.request
from urllib.parse import urlparse
from pathlib import Path
from PIL import Image, ImageOps
import learned_vision as vision

HOSTS={"collectionapi.metmuseum.org","images.metmuseum.org"}
class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        check(newurl)
        return super().redirect_request(req,fp,code,msg,headers,newurl)
def check(url):
    p=urlparse(url)
    if p.scheme!="https" or p.hostname not in HOSTS or p.username or p.password or p.port:
        raise ValueError("invalid public source URL")
def fetch(url,limit):
    check(url)
    with urllib.request.build_opener(SafeRedirect()).open(urllib.request.Request(url,headers={"User-Agent":"DIR-CSAF benchmark/1.0"}),timeout=20) as response:
        check(response.geturl())
        data=response.read(limit+1)
    if len(data)>limit: raise ValueError("source response too large")
    return data
def rgb_baseline(raw):
    with Image.open(io.BytesIO(raw)) as im:
        im=ImageOps.pad(ImageOps.exif_transpose(im).convert("RGB"),(8,8),color="white")
        return [v/255 for p in im.getdata() for v in p]
def evaluate():
    dataset=json.loads((Path(__file__).resolve().parent.parent/"frontend/public/collections.json").read_text())["records"]
    refs=[];queries=[];failures=[];seen=set()
    for record in dataset:
        if not record["id"].startswith("MET-") or not record.get("api"): continue
        try:
            meta=json.loads(fetch(record["api"],500000))
            if meta.get("isPublicDomain") is not True or str(meta.get("objectID"))!=record["id"][4:]:
                raise ValueError("public domain or object identifier not confirmed")
            primary=meta["primaryImageSmall"]
            raw=fetch(primary,8000000);digest=hashlib.sha256(raw).hexdigest()
            if digest in seen: raise ValueError("duplicate image bytes")
            vector,_=vision.embed(raw);seen.add(digest)
            refs.append({"id":record["id"],"vector":vector,"baseline":rgb_baseline(raw),"url":primary,"sha256":digest})
            for url in (meta.get("additionalImages") or [])[:2]:
                try:
                    sample=fetch(url,8000000);sha=hashlib.sha256(sample).hexdigest()
                    if sha in seen: continue
                    # Exclude identical normalized pixels even if file encoding differs.
                    baseline=rgb_baseline(sample)
                    if baseline==rgb_baseline(raw): continue
                    v,_=vision.embed(sample);seen.add(sha)
                    queries.append({"id":record["id"],"vector":v,"baseline":baseline,"url":url,"sha256":sha})
                except Exception as e: failures.append({"id":record["id"],"stage":"alternate_view","error":str(e)})
        except Exception as e: failures.append({"id":record["id"],"stage":"reference","error":str(e)})
    # Exact image hashes never overlap, but near-duplicates and publication context remain possible.
    assert not {x["sha256"] for x in refs}&{x["sha256"] for x in queries}
    rows=[]
    for q in queries:
        def ranking(key):
            return [r["id"] for r in sorted(refs,key=lambda r:(-vision.cosine(q[key],r[key]),r["id"]))]
        learned=ranking("vector");baseline=ranking("baseline")
        rows.append({"object_id":q["id"],"query_url":q["url"],"query_sha256":q["sha256"],"learned_top3":learned[:3],"baseline_top3":baseline[:3]})
    n=len(rows);classes=len({q["id"] for q in queries})
    eligible=n>=10 and classes>=5 and len(refs)>=5
    metrics={}
    if eligible:
        for key in ("learned","baseline"):
            metrics[key]={"top1_correct":sum(r["object_id"]==r[key+"_top3"][0] for r in rows),"top3_correct":sum(r["object_id"] in r[key+"_top3"] for r in rows),"n":n}
            metrics[key]["top1_accuracy"]=metrics[key]["top1_correct"]/n
            metrics[key]["top3_accuracy"]=metrics[key]["top3_correct"]/n
    return {"model":vision.MODEL,"revision":vision.REVISION,"reference_count":len(refs),"query_count":n,"query_objects":classes,
            "status":"measured_exploratory" if eligible else "insufficient_coverage",
            "metrics":metrics,"references":[{k:r[k] for k in ("id","url","sha256")} for r in refs],"queries":rows,"failures":failures,
            "scope":"Closed-set alternate published view retrieval; not physical identity, unseen-object recognition, condition damage or institutional effectiveness."}
if __name__=="__main__":
    os.environ["DIRCSAF_ENABLE_VISION"]="1"
    result=evaluate()
    print(json.dumps(result,indent=2))
