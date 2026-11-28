const test=require('node:test'),assert=require('node:assert/strict');
const automatic=require('../src/shared/automatic-vision.js'),local=require('../src/shared/local-collection.js'),loop=require('../src/shared/stewardship-loop.js'),vision=require('../src/shared/learned-vision.js');
const key='test-model',stamp='2026-11-28T12:00:00Z';
function setup(){
 const ref={sha256:'ref',blob:'reference',embedding:null,model:null},photo={sha256:'new',blob:'inspection',model:null};
 const r=local.registration({id:'A1',title:'Object',material:'glass',location:'Storage A',condition:'good',operator:'a'},[ref]);
 const draft=local.addInspection(r,{location:'Storage B',condition:'fair',operator:'b',inspection_id:'i1'},photo,{status:'pending_visual_analysis'});
 const inspected=loop.attach(draft,draft.inspections[0],null,true);
 return {...inspected,movements:[{id:'later',to:'Storage B'}]}
}
function opts(embed){return {embed,vision,local,loop,modelKey:key,source:p=>p.blob,now:()=>stamp}}
function features(file){const data=new Float32Array(256*384);for(let j=0;j<256;j++)data[j*384+(file==='reference'?0:1)]=1;return {global:[1,0],patches:data,grid:16,dim:384}}
test('unavailable inference leaves evidence unchanged and retryable',async()=>{const r=setup(),before=JSON.stringify(r);const out=await automatic.process(r,[r],opts(async()=>{throw Error('offline')}));assert.equal(out.changed,false);assert.equal(JSON.stringify(r),before);assert.ok(automatic.hasPending(r,key));assert.ok(out.failed>0)});
test('retry preserves historic location and original assessment',async()=>{const r=setup(),out=await automatic.process(r,[r],opts(async f=>features(f)));assert.equal(out.changed,true);assert.equal(out.record.version,r.version+1);const i=out.record.inspections[0];assert.equal(i.expected_location,'Storage A');assert.equal(i.assessment.inputs.location,1);assert.equal(i.analysis.change.before_sha256,'ref');assert.equal(i.analysis.change.after_sha256,'new');assert.equal(i.analysis.change.mean,1);assert.equal(i.analysis.analyzed_at,stamp);assert.deepEqual(i.assessment_before_visual,r.inspections[0].assessment);assert.equal(i.analysis.candidate,null);assert.equal(automatic.hasPending(out.record,key),false)});
test('successful retry is idempotent and does not overwrite original evidence',async()=>{const r=setup(),first=await automatic.process(r,[r],opts(async f=>features(f)));const next=await automatic.process(first.record,[first.record],opts(async()=>{throw Error('should not run')}));assert.equal(next.changed,false);assert.deepEqual(next.record,first.record)});
test('legacy inspection without historic context is not reassessed',async()=>{const r=setup();delete r.inspections[0].expected_location;delete r.inspections[0].assessment;const out=await automatic.process(r,[r],opts(async f=>features(f)));assert.equal(out.record.inspections[0].analysis.status,'pending_visual_analysis');assert.equal(automatic.hasPending(out.record,key),false)});
