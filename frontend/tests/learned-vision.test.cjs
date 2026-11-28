const test=require('node:test');
const assert=require('node:assert/strict');
const vision=require('../public/learned-vision.js');
function fixture(x,y){const data=new Float32Array(257*384);for(let i=0;i<257;i++){data[i*384]=x;data[i*384+1]=y}return vision.tokens({dims:[1,257,384],data})}
test('global learned representation ranking',()=>{const a=fixture(1,0),b=fixture(0,1);assert.equal(vision.rank(a,[{record:{id:'B'},embedding:b},{record:{id:'A'},embedding:a}])[0].record.id,'A')});
test('unchanged patches have zero distance',()=>{const a=fixture(1,0);assert.equal(vision.changes(a,a).max,0)});
test('changed patch isolated in spatial grid',()=>{const a=fixture(1,0),b=fixture(1,0);b.patches[17*384]=0;b.patches[17*384+1]=1;const d=vision.changes(a,b);assert.equal(d.values[17],1);assert.equal(d.mean,1/256);assert.equal(d.max,1)});
test('invalid shapes and zero vectors fail explicitly',()=>{assert.throws(()=>vision.tokens({dims:[1,2],data:new Float32Array(2)}));assert.throws(()=>vision.cosine([0],[1]))});
