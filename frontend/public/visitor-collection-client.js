/* A server-backed visitor collection, scoped by an HttpOnly browser credential. */
(function(root){'use strict';
const MAX_PHOTO=450000;
let owner=null,verified=false;
async function request(action,body={}){
 const route=action==='workspace'?'visitor/workspace':action.startsWith('recovery/')?'visitor/'+action:'visitor/collection/'+action;
 const response=await fetch('/api/gateway?route='+encodeURIComponent(route),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,...(owner?{workspace_id:owner}:{})})});
 let result;
 try{result=await response.json()}catch{const error=Error('Collection service returned an unexpected response (HTTP '+response.status+'). Please try again.');error.status=response.status;throw error}
 if(!result||typeof result!=='object'){const error=Error('Invalid collection service response');error.status=response.status;throw error}
 if(!response.ok){const error=Error(result.error||'Collection service unavailable');error.status=response.status;if(owner&&(response.status===401||(response.status===409&&String(result.error).includes('workspace changed')))){if(typeof window!=='undefined')location.reload()}throw error}return result
}
async function preparePhoto(file){
 if(file.size<=MAX_PHOTO)return file;
 const bitmap=await createImageBitmap(file);try{
  const canvas=document.createElement('canvas');
  for(const side of [1600,1200,900,640]){
   const scale=Math.min(1,side/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
   for(const quality of [.82,.65,.45]){const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.size<=MAX_PHOTO)return blob}
  }
  throw Error('Photograph exceeds visitor storage limit')
 }finally{bitmap.close()}
}
const cached=new Map(),uploaded=new Set();
async function encodePhoto(photo){
 const {blob,...meta}=photo;
 if(!(blob instanceof Blob)||blob.size>MAX_PHOTO)throw Error('Photo is not ready for storage');
 if(!uploaded.has(photo.sha256)){
  const bytes=new Uint8Array(await blob.arrayBuffer());let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
  await request('photo_put',{hash:photo.sha256,mime:blob.type,data:btoa(text)});uploaded.add(photo.sha256);cached.set(photo.sha256,blob)
 }
 return meta
}
async function decodePhoto(meta){
 if(!cached.has(meta.sha256)){
  const result=await request('photo_get',{hash:meta.sha256});const bytes=Uint8Array.from(atob(result.data),c=>c.charCodeAt(0));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(digest!==meta.sha256)throw Error('Saved photograph checksum mismatch');
  cached.set(meta.sha256,new Blob([bytes],{type:result.mime}));uploaded.add(meta.sha256)
 }
 return {...meta,blob:cached.get(meta.sha256)}
}
async function encode(record){const photos=await Promise.all(record.photos.map(encodePhoto)),inspections=[];for(const i of record.inspections)inspections.push({...i,photo:await encodePhoto(i.photo)});return {...record,photos,inspections}}
async function decode(record){const photos=await Promise.all(record.photos.map(decodePhoto)),inspections=[];for(const i of record.inspections)inspections.push({...i,photo:await decodePhoto(i.photo)});return {...record,photos,inspections}}
let records=new Map();
async function list(){const result=await request('list'),next=new Map();for(const item of result.objects){const current=records.get(item.id);next.set(item.id,current?.version===item.version?current:await decode((await request('get',{id:item.id})).record))}records=next;return [...records.values()]}
async function save(record,expectedVersion=null){const encoded=await encode(record);await request('save',{record:encoded,expected_version:expectedVersion});records.set(record.id,record)}
const api={request,preparePhoto,list,save};if(typeof module!=='undefined'&&module.exports){module.exports=api;return}root.VisitorCollectionClient=api;
const $=id=>document.getElementById(id);
let started=false,currentView=null;
const views={gallery:'saved-artifacts',add:'register-artifact',compare:'identify-artifact',account:'collection-account'};
function renderVerification(){
 $('verify-summary').textContent=verified?'Email verified':'Email not yet verified';
 $('account-verification').hidden=verified;$('collection-forget-all').hidden=!verified;
 $('verify-start').hidden=verified;if(verified)$('verify-finish').hidden=true;
}
function showView(view,focus=true){
 if(!owner)return;
 if(!Object.prototype.hasOwnProperty.call(views,view))view='gallery';
 const changed=currentView!==view;currentView=view;
 for(const [name,id] of Object.entries(views))$(id).hidden=name!==view;
 if(view==='account'){$('nav-account').setAttribute('aria-current','page');$('nav-collection').removeAttribute('aria-current')}
 else{$('nav-collection').setAttribute('aria-current','page');$('nav-account').removeAttribute('aria-current')}
 if(changed){notice('');if(focus){$(views[view]).focus({preventScroll:true});root.scrollTo({top:0,behavior:'auto'})}}
}
function navigate(view){
 if(!Object.prototype.hasOwnProperty.call(views,view))view='gallery';
 if(location.hash!=='#'+view)location.hash=view;
 showView(view);
}
function syncView(){const route=location.hash.slice(1);showView(route)}
root.CollectionNavigation={navigate,showView};
root.addEventListener('hashchange',syncView);
function notice(text){$('workspace-notice').textContent=text;$('workspace-notice').hidden=!text}
root.CollectionNavigation.notice=notice;
function open(account,goToCollection=false){
 owner=account.id;verified=account.email_verified===true;
 renderVerification();
 $('collection-intro').hidden=true;$('collection-entry').hidden=true;$('collection-private').hidden=false;$('nav-account').hidden=false;
 $('collection-owner').textContent=account.email;
 try{sessionStorage.setItem('museolens-visitor-active-v1','yes')}catch{}
 if(!started){started=true;root.startVisitorCollectionUI()}
 if(goToCollection)navigate('gallery');else syncView();
}
document.addEventListener('DOMContentLoaded',async()=>{
 try{open(await request('me'))}catch(e){$('collection-entry-status').textContent=e.status===401?'Sign in with your verified email to recover your collection, or create a new one.':'Saved collection could not be checked: '+e.message}
 $('collection-email-form').onsubmit=async event=>{
  event.preventDefault();const form=event.currentTarget,btn=form.querySelector('button[type=submit]');btn.disabled=true;
  try{const account=await request('workspace',{email:form.elements.email.value,consent:form.elements.consent.checked});form.reset();open(account,true);notice('Your collection is ready. Add your first artifact.')}catch(e){$('collection-entry-status').textContent=e.message}finally{btn.disabled=false}
 };
 for(const purpose of ['verify','recover']){
  let challenge=null;
  const start=$(purpose+'-start'),finish=$(purpose+'-finish'),status=$(purpose+'-status');
  start.onsubmit=async e=>{e.preventDefault();const btn=start.querySelector('button');btn.disabled=true;try{const body=purpose==='recover'?{email:start.elements.email.value}:{};const result=await request('recovery/'+purpose+'/start',body);challenge=result.challenge;finish.hidden=false;status.textContent='If eligible, check your email for the code. It expires in 10 minutes.'}catch(err){status.textContent=err.message}finally{btn.disabled=false}};
  finish.onsubmit=async e=>{e.preventDefault();const btn=finish.querySelector('button');btn.disabled=true;try{const result=await request('recovery/'+purpose+'/finish',{challenge,code:finish.elements.code.value});finish.reset();challenge=null;finish.hidden=true;if(purpose==='recover'){open(result,true);notice('Signed in. Your collection is ready.')}else{if(result.email_verified!==true)throw Error('Email verification could not be confirmed');verified=true;renderVerification();status.textContent='';navigate('gallery');notice('Email verified successfully.')}}catch(err){status.textContent=err.message}finally{btn.disabled=false}};
 }
 async function signOut(all=false){
  if(!confirm(all?'Sign out of every device? Your verified collection will remain saved.':verified?'Sign out? You can sign in again with an email code.':'Sign out? Verify your email or export first. An unverified collection cannot be recovered.'))return;
  try{await request(all?'forget_all':'forget');sessionStorage.removeItem('museolens-visitor-active-v1');for(let i=sessionStorage.length-1;i>=0;i--){const k=sessionStorage.key(i);if(k?.startsWith('museolens-sample-'))sessionStorage.removeItem(k)}location.hash='gallery';location.reload()}catch(e){$('collection-account-status').textContent=e.message}
 }
 $('collection-forget').onclick=()=>signOut();
 $('collection-forget-all').onclick=()=>signOut(true);
});
})(typeof window!=='undefined'?window:globalThis);
