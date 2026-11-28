"""Paired inventory accountability evaluation. Private authorized records only."""
import argparse
import hashlib
import json
import math
import random
import statistics
from pathlib import Path

KINDS = ("location_conflict", "movement_chain_conflict", "identifier_conflict", "missing_evidence")
STATES = ("present", "absent", "unresolved")
METHODS = ("existing_procedure", "dircsaf")
SEED = 20261128

def require_text(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(label + " required")
    return value.strip()

def require_timestamp(value):
    from datetime import datetime
    t = datetime.fromisoformat(require_text(value, "timestamp").replace("Z", "+00:00"))
    if t.tzinfo is None:
        raise ValueError("timezone required")
    return t

def validate(data):
    if data.get("scope") not in ("authorized_institutional", "controlled_fixture"):
        raise ValueError("Explicit evidence scope required")
    for field in ("protocol_id", "institution_code", "authorization_ref"):
        require_text(data.get(field), field)
    frozen = require_timestamp(data.get("protocol_frozen_at"))
    cases = data.get("cases")
    if not isinstance(cases, list) or not cases:
        raise ValueError("Nonempty paired cases required")
    seen = set()
    for c in cases:
        oid = require_text(c.get("case_id"), "case id")
        if oid in seen:
            raise ValueError("Duplicate case")
        seen.add(oid)
        require_text(c.get("object_code"), "pseudonymous object code")
        evidence = require_text(c.get("evidence_snapshot_sha256"), "evidence snapshot hash")
        if len(evidence) != 64 or any(x not in "0123456789abcdef" for x in evidence):
            raise ValueError("Expected SHA-256")
        adjudicator = require_text(c.get("adjudicator"), "adjudicator").casefold()
        require_text(c.get("adjudication_ref"), "independent adjudication evidence")
        if c.get("adjudicator_blinded") is not True:
            raise ValueError("Independent blinded adjudication required")
        truth = c.get("truth", {})
        if set(truth) != set(KINDS) or any(v not in STATES for v in truth.values()):
            raise ValueError("Complete adjudication required; use unresolved where uncertain")
        truth_at = require_timestamp(c.get("adjudicated_at"))
        if truth_at < frozen:
            raise ValueError("Adjudication predates protocol freeze")
        reviewers = set()
        for name in METHODS:
            m = c.get(name, {})
            reviewer = require_text(m.get("reviewer"), name + " reviewer").casefold()
            if reviewer == adjudicator or reviewer in reviewers:
                raise ValueError("Separate reviewers and adjudicator required")
            reviewers.add(reviewer)
            if m.get("evidence_snapshot_sha256") != evidence:
                raise ValueError("Methods must use the same evidence snapshot")
            if m.get("blinded_to_other_result") is not True:
                raise ValueError("Method reviewers must be blinded to each other")
            if require_timestamp(m.get("completed_at")) < frozen:
                raise ValueError("Method execution predates protocol freeze")
            if not isinstance(m.get("seconds"), (float, int)) or isinstance(m["seconds"], bool) or not math.isfinite(m["seconds"]) or m["seconds"] <= 0:
                raise ValueError("Positive measured elapsed time required")
            p = m.get("findings", {})
            if set(p) != set(KINDS) or any(v not in STATES for v in p.values()):
                raise ValueError("Complete method decision required")
    return cases

def counts(cases, method, kind=None):
    n = dict(tp=0, tn=0, fp=0, fn=0, abstained_positive=0, abstained_negative=0, unresolved_truth=0)
    for c in cases:
        for k in ([kind] if kind else KINDS):
            y,p = c["truth"][k],c[method]["findings"][k]
            if y == "unresolved":
                n["unresolved_truth"] += 1
            elif p == "unresolved":
                n["abstained_positive" if y == "present" else "abstained_negative"] += 1
            else:
                n[{("present","present"):"tp",("absent","absent"):"tn",("absent","present"):"fp",("present","absent"):"fn"}[y,p]] += 1
    return n

def ratio(a,b):
    return a/b if b else None

def metrics(n):
    known = sum(n[k] for k in n if k != "unresolved_truth")
    answered = n["tp"]+n["tn"]+n["fp"]+n["fn"]
    return dict(**n, adjudicated=known, coverage=ratio(answered,known),
        recall_including_abstentions=ratio(n["tp"],n["tp"]+n["fn"]+n["abstained_positive"]),
        specificity_including_abstentions=ratio(n["tn"],n["tn"]+n["fp"]+n["abstained_negative"]),
        precision=ratio(n["tp"],n["tp"]+n["fp"]),
        correct_fraction=ratio(n["tp"]+n["tn"],known))

def bootstrap(cases, reps=2000):
    # Resample objects, not correlated findings or repeated cases.
    groups={}
    for c in cases: groups.setdefault(c["object_code"],[]).append(c)
    keys=sorted(groups)
    if len(keys)<10: return None
    rng=random.Random(SEED)
    deltas=[]
    for _ in range(reps):
        sample=[c for k in rng.choices(keys,k=len(keys)) for c in groups[k]]
        a=metrics(counts(sample,METHODS[0]))["correct_fraction"]
        b=metrics(counts(sample,METHODS[1]))["correct_fraction"]
        if a is not None and b is not None: deltas.append(b-a)
    if len(deltas)<reps*.95: return None
    deltas.sort()
    return [deltas[int(.025*(len(deltas)-1))],deltas[int(.975*(len(deltas)-1))]]

def evaluate(data):
    cases=validate(data)
    per={m:metrics(counts(cases,m)) for m in METHODS}
    a,b=(per[m]["correct_fraction"] for m in METHODS)
    times={m:statistics.median(c[m]["seconds"] for c in cases) for m in METHODS}
    # Timing is paired by case rather than a ratio of aggregate medians.
    paired=statistics.median(c[METHODS[0]]["seconds"]-c[METHODS[1]]["seconds"] for c in cases)
    return {"scope":data["scope"],"protocol_id":data["protocol_id"],"institution_code":data["institution_code"],
      "cases":len(cases),"distinct_objects":len({c["object_code"] for c in cases}),
      "methods":per,"by_discrepancy":{k:{m:metrics(counts(cases,m,k)) for m in METHODS} for k in KINDS},
      "paired_correct_fraction_difference":None if a is None or b is None else b-a,
      "exploratory_object_bootstrap_95_interval":bootstrap(cases),
      "median_seconds":times,"median_paired_seconds_saved":paired,
      "interpretation":"Controlled fixture: software check only." if data["scope"]=="controlled_fixture" else "Authorized records as supplied; independence and evidence authenticity require external audit. Observational comparison, not causal impact.",
      "limitations":["Unresolved truth excluded from accuracy denominators and separately counted.","Method abstentions count against full-coverage correct fraction and recall/specificity.","No generalization from a single institution. Bootstrap is exploratory."]}

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("input",type=Path)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    raw=a.input.read_bytes()
    result=evaluate(json.loads(raw))
    result["input_sha256"]=hashlib.sha256(raw).hexdigest()
    a.output.write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
