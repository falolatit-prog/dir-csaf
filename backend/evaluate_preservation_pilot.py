"""Paired preservation priority evaluation, independent expert labels."""
import argparse
import hashlib
import json
import math
from pathlib import Path
from evaluate_inventory_pilot import require_text, require_timestamp, ratio

METHODS = ("existing_procedure", "dircsaf")

def dcg(grades):
    return sum((2**g-1)/math.log2(i+2) for i,g in enumerate(grades))

def evaluate(data):
    if data.get("scope") not in ("authorized_institutional","controlled_fixture"):
        raise ValueError("Explicit evidence scope required")
    for key in ("protocol_id","institution_code","authorization_ref"):
        require_text(data.get(key),key)
    frozen=require_timestamp(data.get("protocol_frozen_at"))
    reviewer=require_text(data.get("expert_reviewer"),"expert reviewer").casefold()
    require_text(data.get("expert_rubric_ref"),"expert rubric")
    require_text(data.get("adjudication_ref"),"adjudication evidence")
    if data.get("expert_blinded") is not True or require_timestamp(data.get("adjudicated_at"))<frozen:
        raise ValueError("Blinded expert adjudication after protocol freeze required")
    cases=data.get("cases")
    if not isinstance(cases,list) or not cases:
        raise ValueError("Nonempty cases required")
    labels={}
    hashes={}
    for c in cases:
        oid=require_text(c.get("object_code"),"object code")
        if oid in labels: raise ValueError("Duplicate object")
        h=require_text(c.get("evidence_snapshot_sha256"),"snapshot hash")
        if len(h)!=64 or any(x not in "0123456789abcdef" for x in h):
            raise ValueError("Expected SHA-256")
        grade=c.get("expert_priority")
        if grade is not None and (type(grade) is not int or not 0<=grade<=3):
            raise ValueError("Priority must be integer 0 to 3 or null")
        labels[oid]=grade
        hashes[oid]=h
    k=data.get("review_budget")
    if type(k) is not int or not 1<=k<=len(labels):
        raise ValueError("Review budget outside sample size")
    if data.get("budget_frozen_before_review") is not True:
        raise ValueError("Predeclared review budget required")
    valid={oid:g for oid,g in labels.items() if g is not None}
    ideal=dcg(sorted(valid.values(),reverse=True)[:k])
    urgent=sum(g==3 for g in valid.values())
    results={}
    reviewers={reviewer}
    for name in METHODS:
        m=data.get(name,{})
        actor=require_text(m.get("reviewer"),name+" reviewer").casefold()
        if actor in reviewers or m.get("blinded_to_other_result") is not True:
            raise ValueError("Separate blinded reviewers required")
        reviewers.add(actor)
        if require_timestamp(m.get("completed_at"))<frozen:
            raise ValueError("Method execution predates protocol freeze")
        if m.get("snapshot_hashes")!=hashes:
            raise ValueError("Methods must use same evidence")
        ranking=m.get("ranking")
        abstained=m.get("abstained")
        if not isinstance(ranking,list) or not isinstance(abstained,list):
            raise ValueError("Ranked and abstained object lists required")
        if len(set(ranking+abstained))!=len(ranking+abstained) or set(ranking+abstained)!=set(labels):
            raise ValueError("Ranked and abstained objects must partition cohort")
        chosen=ranking[:k]
        grades=[labels[x] for x in chosen]
        # Unknown expert grades are not treated as confirmed low priority.
        # Report bounded gain: zero or maximum relevance for unadjudicated items.
        known_chosen=[g for g in grades if g is not None]
        lower=dcg([g if g is not None else 0 for g in grades])
        ndcg=lower/ideal if ideal and all(g is not None for g in labels.values()) else None
        results[name]={"ranked":len(ranking),"abstained":len(abstained),"selected":len(chosen),
            "adjudicated_selected":len(known_chosen),"unknown_selected":sum(g is None for g in grades),
            "urgent_selected":sum(g==3 for g in known_chosen),
            "urgent_recall_at_budget":ratio(sum(g==3 for g in known_chosen),urgent),
            "urgent_precision_among_adjudicated_selected":ratio(sum(g==3 for g in known_chosen),len(known_chosen)),
            "urgent_abstained":sum(labels[x]==3 for x in abstained),
            "ndcg_at_budget":ndcg,"known_gain_at_budget":lower,
            "unadjudicated_gain_upper_bound":dcg([g if g is not None else 3 for g in grades])}
    a,b=[results[m]["urgent_recall_at_budget"] for m in METHODS]
    return {"scope":data["scope"],"protocol_id":data["protocol_id"],"institution_code":data["institution_code"],
            "objects":len(labels),"adjudicated_objects":len(valid),"urgent_objects":urgent,"review_budget":k,
            "methods":results,"urgent_recall_difference":None if a is None or b is None else b-a,
            "interpretation":"Controlled fixture, not institutional evidence." if data["scope"]=="controlled_fixture" else "Expert-priority agreement, not demonstrated preservation benefit; supplied evidence and independence require audit.",
            "limitations":["Unadjudicated priorities are not negative labels.","NDCG unavailable if any expert grade is unresolved.","Abstentions and unfilled review slots are not silently ranked.","No causal outcome or physical-damage probability established."]}
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("input",type=Path)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    raw=a.input.read_bytes()
    report=evaluate(json.loads(raw))
    report["input_sha256"]=hashlib.sha256(raw).hexdigest()
    a.output.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
