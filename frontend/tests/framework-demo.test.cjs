const test=require('node:test');
const assert=require('node:assert/strict');
const demo=require('../public/framework-demo.js');
const record={id:'MET-TEST',source:'https://example.org/catalog',conservation_history:[{source:'https://example.org/treatment'}]};
test('controlled location discrepancy is linked to source evidence',()=>{
 const e=demo.controlledRecord(record,'misplaced');
 const r=demo.reconcile(e.catalog,e.movement,e.inspection,[]);
 assert.equal(r.status,'review_required');
 assert.equal(r.findings.length,2);
 assert.equal(e.scope,'controlled_scenario_not_institutional_records');
});
test('identifier discrepancy does not assert a physical location mismatch for a different object',()=>{
 const e=demo.controlledRecord(record,'wrong_identifier');
 const r=demo.reconcile(e.catalog,e.movement,e.inspection,[]);
 assert.equal(r.findings.length,1);
 assert.equal(r.findings[0].kind,'inspection_identifier_conflict');
});
test('consistent records do not assert physical verification',()=>{
 const e=demo.controlledRecord(record,'consistent');
 assert.equal(demo.reconcile(e.catalog,e.movement,e.inspection,[]).status,'records_consistent_unverified');
});
test('visual disagreement produces review, not automatic reassignment',()=>{
 const e=demo.controlledRecord(record,'consistent');
 const r=demo.reconcile(e.catalog,e.movement,e.inspection,[{id:'OTHER'}]);
 assert.equal(r.object_id,record.id);
 assert.equal(r.findings[0].kind,'visual_candidate_disagreement');
 assert.equal(r.decision,'human_review');
});
test('missing evidence prevents confirmation',()=>{
 assert.equal(demo.reconcile({id:record.id},null,null,[]).status,'insufficient_evidence');
});
test('preservation plan prioritizes observed deterioration and abstains from forecasting',()=>{
 const r=demo.plan({object:record,condition:'active deterioration',environment:'outside limits',source:'CONTROLLED',change:{mean:.2,evidence_ref:'image-pair'}});
 assert.equal(r.actions[0].priority,1);
 assert.equal(r.forecast.status,'not_estimated');
 assert.ok(r.actions.some(a=>a.evidence==='image-pair'));
});
test('accuracy is calculated from actual rankings, missing results not fabricated',()=>{
 assert.deepEqual(demo.metrics([]),{n:0,top1:null,top3:null});
 assert.deepEqual(demo.metrics([{expected:'A',ranked:['A','B']},{expected:'B',ranked:['A','B']}]),{n:2,top1:.5,top3:1});
});