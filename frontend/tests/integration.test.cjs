const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {allowed}=require('../api/proxy.cjs');
test('new authenticated routes and traversal rejection',()=>{
 for(const p of ['catalog','environment','inspections','ai/models','photos/A','photo-content/'+'a'.repeat(64)])assert.equal(allowed('GET',p),true,p);
 for(const p of ['photos','environment/limits','ai/train','ai/evaluate','ai/predict','observations/sync'])assert.equal(allowed('POST',p),true,p);
 for(const p of ['risk/..','photos/.','photos/..','cases/../review','%2e%2e/admin'])assert.equal(allowed('GET',p)||allowed('POST',p),false,p);
});
test('dashboard controls referenced by script exist in HTML',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
 for(const m of js.matchAll(/\$\('([^']+)'\)/g)){
   if(m[1].startsWith('field-'))continue;
   assert.ok(html.includes('id="'+m[1]+'"'),'missing '+m[1]);
 }
});
