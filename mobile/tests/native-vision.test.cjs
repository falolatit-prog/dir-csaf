const test=require('node:test'),assert=require('node:assert/strict');
const {tensorFromRGBA,validatedTokens}=require('../src/nativeVisionMath.cjs');
const v=require('../src/shared/learned-vision.js');
test('native input has expected normalized NCHW dimensions',()=>{const x=tensorFromRGBA({width:1,height:1,data:new Uint8Array([255,0,128,255])});assert.equal(x.length,3*224*224);assert.ok(Math.abs(x[0]-(1-.485)/.229)<1e-6);assert.ok(Math.abs(x[224*224]+.456/.224)<1e-6)});
test('aspect preserving white padding is not stretched object content',()=>{const x=tensorFromRGBA({width:2,height:1,data:new Uint8Array([0,0,0,255,0,0,0,255])});assert.ok(x[0]>2);assert.ok(x[112*224+112]<-2)});
test('invalid source dimensions rejected',()=>{assert.throws(()=>tensorFromRGBA({width:0,height:1,data:[]}));assert.throws(()=>tensorFromRGBA({width:2,height:2,data:[]}))});
test('native output rejects invalid shape and nonfinite numbers',()=>{assert.throws(()=>validatedTokens({dims:[1,384],data:new Float32Array(384)}));const data=new Float32Array(257*384);data[0]=NaN;assert.throws(()=>validatedTokens({dims:[1,257,384],data}))});
test('patch comparison reads native DINO shape',()=>{const data=new Float32Array(257*384);for(let i=0;i<257;i++)data[i*384]=1;const a=validatedTokens({dims:[1,257,384],data});assert.equal(v.changes(a,a).max,0)});
