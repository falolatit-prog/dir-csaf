const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
function fixture(source,html,existing,initialHash=''){
 const nodes=new Map(),calls=[],account={id:'workspace-1',email:'visitor@example.org',email_verified:false};let boot,changed,starts=0,focus=[],reloads=0;
 for(const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)){
  const btn={disabled:false};
  nodes.set(m[1],{hidden:/\bhidden\b/.test(m[0]),textContent:'',attributes:{},setAttribute(k,v){this.attributes[k]=v},removeAttribute(k){delete this.attributes[k]},querySelector:()=>btn,elements:{email:{value:account.email},consent:{checked:true},code:{value:'ABC234DEF567'}},reset(){},focus(){focus.push(m[1])}})
 }
 const document={getElementById:id=>{if(!nodes.has(id))throw Error('Missing element '+id);return nodes.get(id)},addEventListener:(name,fn)=>{if(name==='DOMContentLoaded')boot=fn}};
 const location={hash:initialHash,reload(){reloads++}};
 const window={startVisitorCollectionUI(){starts++},addEventListener(name,fn){if(name==='hashchange')changed=fn},scrollTo(){}};
 const fetch=async(url,opt)=>{const route=decodeURIComponent(url.split('route=')[1]);calls.push({route,body:JSON.parse(opt.body)});let status=200,data={};
  if(route==='visitor/collection/me'){if(existing)data=existing;else{status=401;data={error:'Registration required'}}}
  else if(route==='visitor/workspace')data=account;
  else if(route.endsWith('/start'))data={challenge:'challenge-1'};
  else if(route.endsWith('/verify/finish'))data={...account,email_verified:true};
  else if(route.endsWith('/recover/finish'))data={...account,email_verified:true};
  return {status,ok:status===200,json:async()=>data}
 };
 new Function('window','document','fetch','sessionStorage','location',source)(window,document,fetch,{setItem(){},removeItem(){}},location);
 const submit=async id=>{const node=nodes.get(id);await node.onsubmit({preventDefault(){},currentTarget:node})};
 const visible=()=>['saved-artifacts','register-artifact','identify-artifact','collection-account'].filter(id=>!nodes.get(id).hidden);
 return {nodes,calls,boot:()=>boot(),submit,visible,route(name){location.hash='#'+name;changed()},stats:()=>({starts,focus,reloads})};
}
async function verifyScenarios(source,html,check){
 const f=fixture(source,html,null);await f.boot();
 check(f.nodes.get('collection-private').hidden,'signed-out page hides workspace');
 await f.submit('collection-email-form');
 check(!f.nodes.get('collection-private').hidden,'registration opens collection');
 check(f.nodes.get('collection-intro').hidden,'intro hidden');
 check(f.visible().join()==='saved-artifacts','registration opens gallery only');
 f.route('add');check(f.visible().join()==='register-artifact','add view only');
 f.route('compare');check(f.visible().join()==='identify-artifact','compare view only');
 f.route('account');check(f.visible().join()==='collection-account','account view only');
 check(!f.nodes.get('account-verification').hidden,'unverified account can request code');
 await f.submit('verify-start');await f.submit('verify-finish');
 check(f.visible().join()==='saved-artifacts','verification returns to gallery');
 check(f.nodes.get('account-verification').hidden,'verified account hides verification controls');
 check(f.stats().starts===1&&f.stats().reloads===0,'no reinitialization or reload');
 check(f.calls.filter(c=>c.route==='visitor/workspace').length===1,'no duplicate workspace');
 f.route('account');check(f.visible().join()==='collection-account'&&f.nodes.get('verify-start').hidden,'verified account has no verification form');
 f.route('unknown');check(f.visible().join()==='saved-artifacts','unknown route defaults to gallery');
 const returning=fixture(source,html,{id:'workspace-1',email:'visitor@example.org',email_verified:true});await returning.boot();
 check(returning.visible().join()==='saved-artifacts','returning visitor sees gallery only');
 check(returning.stats().starts===1,'returning workspace initialized once');
 const deep=fixture(source,html,{id:'workspace-1',email:'visitor@example.org',email_verified:true},'#account');await deep.boot();check(deep.visible().join()==='collection-account','account direct link works');
 const recover=fixture(source,html,null);await recover.boot();await recover.submit('recover-start');await recover.submit('recover-finish');
 check(recover.visible().join()==='saved-artifacts'&&recover.stats().reloads===0,'recovery opens gallery on same device');
 check(recover.calls.every(c=>c.route!=='visitor/workspace'),'recovery does not create workspace');
}
test('collection navigation isolates gallery, add, compare and account screens',async()=>{await verifyScenarios(read('visitor-collection-client.js'),read('collection.html'),(ok,message)=>assert.ok(ok,message))});
test('collection page has no duplicate explore or account panels',()=>{const html=read('collection.html');assert.doesNotMatch(html,/<h2>Explore more|Account settings &amp; email verification|View my artifacts|id="refresh-collection"/);assert.match(html,/id="nav-account"/);assert.match(html,/id="account-verification"/);assert.match(html,/href="#add"/);assert.match(html,/href="#compare"/)});
