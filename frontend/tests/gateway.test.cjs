const test=require('node:test'),assert=require('node:assert/strict');
const gateway=require('../api/gateway.js');
const visitor=require('../public/visitor-collection-client.js');
test('fixed gateway forwards supported visitor and staff routes without exposing visitor credentials',async()=>{
 const old=global.fetch,env={...process.env},calls=[],token='mlv_'+'x'.repeat(43);
 process.env.DIRCSAF_AUTH_MODE='individual';process.env.DIRCSAF_BACKEND_URL='https://api.museolens.com';
 global.fetch=async(url,opts)=>{calls.push({url:String(url),opts});return {ok:true,status:200,json:async()=>String(url).endsWith('/workspace')?{id:'a'.repeat(32),email_verified:false,token}:String(url).endsWith('/auth/login')?{token:'mls_'+'y'.repeat(43)}:{objects:[]}}};
 async function req(route,{url='/api/gateway?route='+encodeURIComponent(route),method='POST',origin='https://museolens.com',cookie='',body={}}={}){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;return this},status(v){this.code=v;return this},json(v){this.body=v;return this},send(v){this.body=v;return this}};
  await gateway({url,method,headers:{origin,cookie},body},res);return res
 }
 try{
  const created=await req('visitor/workspace',{body:{email:'visitor@example.org',consent:true}});
  assert.equal(created.code,200);assert.equal(created.body.token,undefined);
  assert.match(created.headers['Set-Cookie'],/HttpOnly/);assert.match(created.headers['Set-Cookie'],/SameSite=Strict/);
  assert.equal(calls[0].url,'https://api.museolens.com/visitor/workspace');
  assert.equal(JSON.parse(calls[0].opts.body).email,'visitor@example.org');
  assert.equal((await req('visitor/collection/list')).code,401);
  assert.equal((await req('visitor/collection/list',{cookie:'__Host-museolens-visitor='+token})).code,200);
  assert.equal(calls.at(-1).opts.headers.Authorization,'Bearer '+token);
  assert.equal((await req('visitor/recovery/recover/start',{origin:'https://other.example'})).code,403);
  assert.equal((await req('auth/login')).code,200);
  assert.equal(calls.at(-1).url,'https://api.museolens.com/auth/login');
  const n=calls.length;
  assert.equal((await req('health',{method:'GET',cookie:'__Host-museolens-visitor='+token})).code,401);
  for(const url of ['/api/gateway?route=visitor%2Fworkspace&route=objects','/api/gateway?route=..%2Fhealth','/api/gateway?route=https%3A%2F%2Fevil.example','/api/gateway?route=%ZZ','/api/gateway'])assert.equal((await req('',{url})).code,400);
  assert.equal((await req('unknown')).code,404);
  assert.equal(calls.length,n);
 }finally{global.fetch=old;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env)}
});
test('collection client uses fixed gateway and converts non-JSON errors into actionable messages',async()=>{
 const old=global.fetch;
 try{
  global.fetch=async(url,options)=>{assert.equal(url,'/api/gateway?route=visitor%2Fworkspace');assert.equal(options.credentials,'same-origin');return {status:404,ok:false,json:async()=>{throw new SyntaxError('Unexpected token T')}}};
  await assert.rejects(visitor.request('workspace',{email:'visitor@example.org',consent:true}),e=>e.status===404&&e.message.includes('HTTP 404')&&!e.message.includes('Unexpected token'));
  global.fetch=async()=>({status:200,ok:true,json:async()=>({id:'test'})});
  assert.equal((await visitor.request('workspace')).id,'test');
 }finally{global.fetch=old}
});
