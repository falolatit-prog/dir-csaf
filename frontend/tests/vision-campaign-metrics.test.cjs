const {test}=require('node:test'),a=require('node:assert/strict'),m=require('../scripts/vision-campaign-metrics.cjs');
test('lexical evidence is not hallucination truth',()=>{const x=m.lexical(['cats','remote','pottery'],['Two cats and a remote']);a.equal(x.supported,2);a.equal(x.generated,3);a.deepEqual(x.unsupported,['pottery'])});
test('calibration and evaluation are explicit',()=>{const cal=[{known:true,top:.9,correct:true},{known:false,top:.4}];const g=m.fit(cal);a.ok(g.threshold>.4);const r=m.report([{known:true,correct:true,top5:true,top:.8},{known:false,top:.2}],g.threshold);a.equal(r.unknown_rejection,1);a.equal(r.top1,1)});
test('ranking uses cosine rather than category names',()=>{a.equal(m.rank([1,0],[{id:'b',vector:[0,1]},{id:'a',vector:[1,0]}])[0].id,'a')});
