const test=require('node:test');
const assert=require('node:assert/strict');
const handler=require('../api/[...path].js');
const token='A'.repeat(43);
const cookie='__Host-museolens_session='+token;
function response(){return {headers:{},code:0,setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(v){this.body=v;return this},send(v){this.body=JSON.parse(v);return this}}}
test('password login, secure cookie, authenticated proxy, origin checks and logout',async()=>{
 const oldFetch=global.fetch, oldMode=process.env.DIRCSAF_AUTH_MODE, oldURL=process.env.DIRCSAF_BACKEND_URL;
 process.env.DIRCSAF_AUTH_MODE='individual';process.env.DIRCSAF_BACKEND_URL='https://api.example.test';
 const calls=[];
 global.fetch=async(url,opts)=>{calls.push({url,opts});return {ok:true,status:200,text:async()=>JSON.stringify(url.endsWith('/auth/login')?{token,expires_in:28800,id:'staff',role:'reader'}:{status:'ok'})}};
 try{
  const make=(url,method,headers={},body)=>({url,method,headers:{host:'museolens.com',...headers},body});
  const origin={origin:'https://museolens.com','content-type':'application/json'};
  let res=response();await handler(make('/api/auth/login','POST',origin,{username:'staff',password:'test-password'}),res);
  assert.equal(res.code,200);assert.equal(res.body.token,undefined);assert.match(res.headers['Set-Cookie'],/HttpOnly; Secure; SameSite=Strict/);assert.equal(calls[0].opts.headers.Authorization,undefined);
  res=response();await handler(make('/api/health','GET',{cookie}),res);assert.equal(res.code,200);assert.equal(calls.at(-1).opts.headers.Authorization,'Bearer '+token);
  res=response();await handler(make('/api/health','GET',{authorization:'Bearer '+token}),res);assert.equal(res.code,200);
  res=response();await handler(make('/api/objects','POST',{cookie,origin:'https://evil.example'},{}),res);assert.equal(res.code,403);
  res=response();await handler(make('/api/auth/logout','POST',{...origin,cookie},{}),res);assert.equal(res.code,200);assert.match(res.headers['Set-Cookie'],/Max-Age=0/);
  res=response();await handler(make('/api/health','GET'),res);assert.equal(res.code,401);
  res=response();await handler(make('/api/health?path=access-status','GET'),res);assert.equal(res.code,401);
 }finally{global.fetch=oldFetch;if(oldMode===undefined)delete process.env.DIRCSAF_AUTH_MODE;else process.env.DIRCSAF_AUTH_MODE=oldMode;if(oldURL===undefined)delete process.env.DIRCSAF_BACKEND_URL;else process.env.DIRCSAF_BACKEND_URL=oldURL}
});
