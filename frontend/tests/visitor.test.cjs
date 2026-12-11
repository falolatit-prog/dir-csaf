const test=require('node:test');
const assert=require('node:assert/strict');
const visitor=require('../public/visitor-workspace.js');
const learning=require('../public/preservation-learning.js');
test('every catalog record gets stable separate simulated history',()=>{
 const records=require('../public/collections.json').records;
 for(const record of records){const before=JSON.stringify(record),a=visitor.scenario(record),b=visitor.scenario(record);assert.deepEqual(a,b);assert.equal(a.history.length,6);assert.ok(a.history.every(x=>x.scope==='simulated_operational_history'));assert.equal(JSON.stringify(record),before);assert.ok(a.features.every(x=>x>=0&&x<=1));}
});
test('synthetic forecast trains on earlier objects and tests later distinct objects',()=>{
 const rows=visitor.trainingRows();assert.equal(new Set(rows.map(r=>r.object_id)).size,60);
 const {result,prediction}=visitor.forecast({id:'MET-11417'},learning);
 assert.equal(result.status,'exploratory_evaluation');assert.equal(result.train_count,40);assert.equal(result.heldout_count,20);
 assert.ok(['exploratory_score','abstained'].includes(prediction.status));
 assert.ok(result.predictions.every(x=>!result.train_ids.includes(x.object_id)));
});
