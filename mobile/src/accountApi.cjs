'use strict';
const BASE='https://api.museolens.com';
const VISITOR=/^mlv_[A-Za-z0-9_-]{43}$/;
const STAFF=/^mls_[A-Za-z0-9_-]{43}$/;
const actions=new Set(['me','list','get','save','photo_put','photo_get']);
function createApi(fetcher=globalThis.fetch){
 async function request(path,method='POST',body={},token){
  const headers={'Accept':'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})};
  const response=await fetcher(BASE+path,{method,headers,...(method==='POST'?{body:JSON.stringify(body)}:{}),redirect:'error'});
  let data;try{data=await response.json()}catch{throw Error('MuseoLens API returned an invalid response')}
  if(!response.ok){const e=Error(data.error||'MuseoLens service unavailable');e.status=response.status;throw e}
  return data
 }
 function visitorToken(token){if(typeof token!=='string'||!VISITOR.test(token))throw Error('Visitor registration required')}
 function staffToken(token){if(typeof token!=='string'||!STAFF.test(token))throw Error('Institutional sign in required')}
 async function register(email,consent){
  if(consent!==true)throw Error('Collection storage consent required');
  const account=await request('/visitor/workspace','POST',{email:email.trim(),consent:true});
  visitorToken(account.token);
  if(!/^[a-f0-9]{32}$/.test(account.id)||typeof account.email_verified!=='boolean')throw Error('Invalid workspace response');
  return account
 }
 async function resume(token){visitorToken(token);const account=await request('/visitor/collection/me','POST',{},token);if(!/^[a-f0-9]{32}$/.test(account.id))throw Error('Invalid workspace response');return {...account,token}}
 async function collection(account,action,payload={}){
  visitorToken(account.token);
  if(!actions.has(action)||!/^[a-f0-9]{32}$/.test(account.id))throw Error('Invalid collection operation');
  return request('/visitor/collection/'+action,'POST',{...payload,workspace_id:account.id},account.token)
 }
 async function login(email,password){
  const account=await request('/auth/login','POST',{email:email.trim(),password});
  staffToken(account.token);const who=await request('/me','GET',{},account.token);
  if(!['reader','field','reviewer','admin'].includes(who.role))throw Error('Invalid institutional role');
  return {token:account.token,email:who.id,role:who.role}
 }
 async function visitorLogout(token,all=false){visitorToken(token);return request('/visitor/collection/'+(all?'forget_all':'forget'),'POST',{},token)}
 async function logout(token){staffToken(token);return request('/auth/logout','POST',{},token)}
 async function staffRead(token,path){staffToken(token);if(!['/health','/me','/objects','/dashboard','/visitor/stats'].includes(path))throw Error('Invalid institutional operation');return request(path,'GET',{},token)}
 async function recoveryStart(purpose,email,token){
  if(!['verify','recover'].includes(purpose))throw Error('Invalid recovery operation');
  if(purpose==='verify')visitorToken(token);
  return request('/visitor/recovery/'+purpose+'/start','POST',purpose==='recover'?{email:email.trim()}:{},purpose==='verify'?token:undefined)
 }
 async function recoveryFinish(purpose,challenge,code,token){
  if(!['verify','recover'].includes(purpose))throw Error('Invalid recovery operation');
  if(purpose==='verify')visitorToken(token);
  const result=await request('/visitor/recovery/'+purpose+'/finish','POST',{challenge,code},purpose==='verify'?token:undefined);
  if(result.email_verified!==true||!/^[a-f0-9]{32}$/.test(result.id))throw Error('Invalid recovery response');
  if(purpose==='recover')visitorToken(result.token);
  return result
 }
 return {register,resume,collection,login,logout,visitorLogout,staffRead,recoveryStart,recoveryFinish}
}
module.exports={BASE,createApi};
