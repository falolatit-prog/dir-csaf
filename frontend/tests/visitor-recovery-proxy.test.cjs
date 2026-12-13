const test=require('node:test'),assert=require('node:assert/strict');
const handler=require('../api/[...path].js');
test('recovery endpoints isolate credentials and keep restored tokens HttpOnly',async()=>{
 const env={...process.env},old=global.fetch,calls=[],token='mlv_'+'x'.repeat(43);
 process.env.DIRCSAF_AUTH_MODE='individual';process.env.DIRCSAF_BACKEND_URL='https://api.museolens.com';
 global.fetch=async(url,options)=>{calls.push({url:String(url),options});return {ok:true,status:200,json:async()=>String(url).endsWith('/finish')?{id:'a'.repeat(32),email_verified:true,token}:{challenge:'b'.repeat(32)}}};
 async function req(path,{origin='https://museolens.com',cookie='',method='POST'}={}){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;return this},status(v){this.code=v;return this},json(v){this.body=v;return this}};
  await handler({url:'/api/'+path,method,headers:{origin,cookie},body:{}},res);return res;
 }
 try{
  assert.equal((await req('visitor/recovery/verify/start')).code,401);
  assert.equal((await req('visitor/recovery/recover/start',{origin:'https://example.net'})).code,403);
  assert.equal(calls.length,0);
  const start=await req('visitor/recovery/recover/start');assert.equal(start.code,200);assert.equal(calls[0].options.headers.Authorization,undefined);
  const finish=await req('visitor/recovery/recover/finish');assert.equal(finish.code,200);assert.equal(finish.body.token,undefined);assert.match(finish.headers['Set-Cookie'],/HttpOnly/);assert.match(finish.headers['Set-Cookie'],/SameSite=Strict/);
  assert.equal((await req('visitor/recovery/verify/start',{cookie:'__Host-museolens-visitor='+token})).code,200);assert.equal(calls.at(-1).options.headers.Authorization,'Bearer '+token);
  assert.equal((await req('visitor/recovery/recover/start',{method:'GET'})).code,405);
 }finally{global.fetch=old;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env)}
});
