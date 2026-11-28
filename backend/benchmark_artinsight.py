"""ArtInsight external patch-region pilot. Fixed train/test paintings; not a deterioration forecast."""
import argparse
import hashlib
import json
import platform
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score, precision_score, recall_score, f1_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

DATASET = "biglam/artinsight-painting-deterioration"
DATA_REV = "6cfa3c9151607f3539ccf40e64d9b8fbfa667486"
MODEL = "facebook/dinov2-small"
MODEL_REV = "ed25f3a31f01632728cabb09d1542f84ab7b0056"
SIDE, PATCH = 518, 14
GRID = SIDE // PATCH
THRESHOLD = 0.25
SEED = 20261128
EXPECTED = {"train": 14, "test": 6}

def prepare(row, shape_names=None):
    image = row["image"].convert("RGB")
    w, h = image.size
    if (w, h) != (row["width"], row["height"]):
        raise ValueError("Image dimensions disagree with annotation metadata")
    scale = min(SIDE / w, SIDE / h)
    nw, nh = round(w * scale), round(h * scale)
    ox, oy = (SIDE - nw) // 2, (SIDE - nh) // 2
    canvas = Image.new("RGB", (SIDE, SIDE), (127, 127, 127))
    canvas.paste(image.resize((nw, nh), Image.Resampling.LANCZOS), (ox, oy))
    mask = Image.new("L", (SIDE, SIDE), 0)
    draw = ImageDraw.Draw(mask)
    points = []
    polygons = 0
    degenerate = 0
    excluded = Image.new('L', (SIDE, SIDE), 0)
    exclude_draw = ImageDraw.Draw(excluded)
    for obj in row["objects"]:
        coords = [(float(x)*nw/w+ox, float(y)*nh/h+oy) for x,y in obj["polygon"]]
        shape = obj["shape"]
        if not isinstance(shape, str):
            if shape_names is None or not isinstance(shape, (int, np.integer)) or not 0 <= shape < len(shape_names):
                raise ValueError(f"Unknown annotation shape code: {shape!r}")
            shape = shape_names[shape]
        if not coords or not all(np.isfinite([v for pair in coords for v in pair])):
            raise ValueError("Missing or nonfinite annotation coordinates")
        if shape == "point":
            if len(coords) != 1:
                raise ValueError(f"Point annotation has {len(coords)} coordinates")
            points.extend(coords)
        elif shape == "polygon":
            polygons += 1
            if len(set(coords)) < 3 or abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(coords,coords[1:]+coords[:1]))) < 1e-9:
                degenerate += 1
                if len(coords) == 1:
                    exclude_draw.point(coords[0],fill=1)
                else:
                    exclude_draw.line(coords+[coords[0]],fill=1,width=1)
            else:
                draw.polygon(coords, fill=1)
        else:
            raise ValueError(f"Unknown annotation shape: {shape!r}, vertices={len(coords)}")
    def patches(a):
        return a.reshape(GRID,PATCH,GRID,PATCH,*a.shape[2:]).swapaxes(1,2).reshape(GRID*GRID,PATCH*PATCH,*a.shape[2:])
    area = patches(np.asarray(mask)).mean(axis=1)
    valid = np.zeros((SIDE,SIDE),dtype=np.uint8)
    valid[oy:oy+nh,ox:ox+nw] = 1
    full = patches(valid).mean(axis=1) == 1
    labels = np.where(area >= THRESHOLD, 1, np.where(area == 0,0,-1))
    for x,y in points:
        if 0 <= x < SIDE and 0 <= y < SIDE:
            j=int(y)//PATCH*GRID+int(x)//PATCH
            if labels[j] == 0:
                labels[j] = -1
    labels[(patches(np.asarray(excluded)).max(axis=1)>0)&(labels==0)]=-1
    keep = full & (labels >= 0)
    rgb = patches(np.asarray(canvas,dtype=np.float32)/255)
    # Color and texture comparator, identical patch selection for both models.
    gray = rgb.mean(axis=2).reshape(-1,PATCH,PATCH)
    texture = np.column_stack((np.abs(np.diff(gray,axis=1)).mean(axis=(1,2)), np.abs(np.diff(gray,axis=2)).mean(axis=(1,2))))
    baseline = np.column_stack((rgb.mean(axis=1),rgb.std(axis=1),texture))
    return canvas, keep, labels, baseline, {"polygons":polygons,"degenerate_polygons":degenerate,"point_annotations":len(points),"eligible_patches":int(keep.sum()),"positive":int((labels[keep]==1).sum()),"unlabeled_background":int((labels[keep]==0).sum()),"image_sha256":hashlib.sha256(image.tobytes()).hexdigest(),"image_size":[w,h]}

def embed(model, canvas):
    import torch
    x=np.asarray(canvas,dtype=np.float32)/255
    x=(x-np.array([.485,.456,.406],dtype=np.float32))/np.array([.229,.224,.225],dtype=np.float32)
    tensor=torch.from_numpy(x.transpose(2,0,1).copy()).unsqueeze(0)
    with torch.inference_mode():
        out=model(pixel_values=tensor).last_hidden_state[0,1:].cpu().numpy()
    if out.shape != (GRID*GRID,384) or not np.isfinite(out).all():
        raise ValueError(f"Unexpected model output {out.shape}")
    return out

def metrics(y,p):
    if len(set(y)) != 2:
        return None
    q=p>=.5
    return {"average_precision":float(average_precision_score(y,p)),"roc_auc":float(roc_auc_score(y,p)),"precision_at_0_5":float(precision_score(y,q,zero_division=0)),"recall_at_0_5":float(recall_score(y,q,zero_division=0)),"f1_at_0_5":float(f1_score(y,q,zero_division=0)),"prevalence":float(np.mean(y))}

def fit(items,key):
    x=np.concatenate([r[key] for r in items])
    y=np.concatenate([r["y"] for r in items])
    weights=np.concatenate([np.full(len(r["y"]),1/len(r["y"])) for r in items])
    weights*=len(weights)/weights.sum()
    model=make_pipeline(StandardScaler(),LogisticRegression(C=1,max_iter=2000,random_state=SEED))
    model.fit(x,y,logisticregression__sample_weight=weights)
    return model

def run():
    import torch
    import transformers
    import datasets
    from transformers import AutoModel
    from datasets import load_dataset
    torch.set_num_threads(2)
    torch.manual_seed(SEED)
    model=AutoModel.from_pretrained(MODEL,revision=MODEL_REV).eval()
    all_rows={}
    for split,n in EXPECTED.items():
        ds=load_dataset(DATASET,revision=DATA_REV,split=split)
        if len(ds)!=n: raise ValueError(f"Unexpected {split} size")
        items=[]
        geometry = ds.features["objects"]
        fields = getattr(geometry, "feature", geometry)
        if isinstance(fields, list):
            fields=fields[0]
        shape_names=getattr(fields["shape"],"names",None)
        print("Annotation shape vocabulary:",shape_names,flush=True)
        for row in ds:
            canvas,keep,labels,baseline,meta=prepare(row,shape_names)
            print(split,row["file_name"],meta,flush=True)
            if not keep.any(): raise ValueError("No eligible patches")
            items.append({"id":row["file_name"],"subset":int(row["subset"]),"y":labels[keep],"rgb":baseline[keep],"dino":embed(model,canvas)[keep],**meta})
        all_rows[split]=items
    train,test=all_rows["train"],all_rows["test"]
    for key in ["id","image_sha256"]:
        if len({r[key] for r in train+test})!=20:
            raise ValueError(f"Duplicate paintings or images: {key}")
    for group,polys,pts in [(train,1137,862),(test,910,0)]:
        if sum(r["polygons"] for r in group)!=polys or sum(r["point_annotations"] for r in group)!=pts:
            raise ValueError("Annotation counts disagree with documented split")
    models={k:fit(train,k) for k in ["rgb","dino"]}
    prevalence=float(np.concatenate([r["y"] for r in train]).mean())
    reports=[]
    for r in test:
        pred={k:m.predict_proba(r[k])[:,1] for k,m in models.items()}
        pred["prevalence"]=np.full(len(r["y"]),prevalence)
        reports.append({**{k:v for k,v in r.items() if k not in ("y","rgb","dino")},"metrics":{k:metrics(r["y"],p) for k,p in pred.items()}})
    aggregate={}
    for key in ["rgb","dino","prevalence"]:
        valid=[r["metrics"][key] for r in reports if r["metrics"][key] is not None]
        aggregate[key]={k:float(np.mean([v[k] for v in valid])) for k in valid[0]} if valid else None
    return {"status":"executed_external_patch_pilot","dataset":DATASET,"dataset_revision":DATA_REV,"doi":"10.5281/zenodo.15640972","license":"CC-BY-4.0","model":MODEL,"model_revision":MODEL_REV,"python":platform.python_version(),"torch":torch.__version__,"transformers":transformers.__version__,"datasets":datasets.__version__,"protocol":{"side":SIDE,"patch":PATCH,"positive_min_coverage":THRESHOLD,"negative":"zero polygon coverage, excluding annotated points, degenerate-polygon pixels and padding; not verified undamaged","train_paintings":14,"test_paintings":6,"seed":SEED,"classifier":"fixed logistic regression, inverse painting patch count weights","metric":"macro average by evaluable painting","threshold":0.5},"train":[{k:v for k,v in r.items() if k not in ("y","rgb","dino")} for r in train],"test":reports,"macro_metrics":aggregate,"evaluable_test_paintings":sum(r["metrics"]["dino"] is not None for r in reports),"limitations":["Small specialist sample; not an institution-level study.","Stucco is restoration filler, not necessarily ongoing deterioration.","Unlabeled patches are not proven sound.","Single images; no temporal prediction, treatment benefit or operational efficacy established.","Full-frame resize discards fine damage detail."]}

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--output",default="artinsight-result.json")
    args=parser.parse_args()
    result=run()
    Path(args.output).write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
    print(json.dumps(result["macro_metrics"],indent=2))
