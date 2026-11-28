const test=require('node:test');
const assert=require('node:assert/strict');
const {add,markSynced,pending}=require('../src/queue.cjs');
test('offline queue retains condition, photo and notes across serialization',()=>{
 const entry={local_id:'test',object_id:'A',observed_location:'Store',observer:'field',evidence_ref:'note',condition:'poor',notes:'test damage',photo_uri:'file:///test.jpg'};
 const saved=JSON.parse(JSON.stringify(add([],entry)));
 assert.equal(saved[0].condition,'poor');
 assert.equal(saved[0].photo_uri,entry.photo_uri);
 assert.equal(saved[0].notes,entry.notes);
 assert.equal(pending(markSynced(saved,'test',{observation_id:'receipt'})).length,0);
});
