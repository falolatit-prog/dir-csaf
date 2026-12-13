const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

function fixture(source,html,existing){
 const nodes=new Map(),calls=[],account={id:'workspace-1',email:'visitor@example.org',email_verified:false};let boot,starts=0,focus=0,scroll=0,reloads=0;
 for(const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)){
  const btn={disabled:false};
  nodes.set(m[1],{hidden:/\bhidden\b/.test(m[0]),open:false,textContent:'',querySelector:()=>btn,elements:{email:{value:account.email},consent:{checked:true},code:{value:'ABC234DEF567'}},reset(){},focus(){if(m[1]==='register-artifact')focus++},scrollIntoView(){if(m[1]==='register-artifact')scroll++}})
 }
 const document={getElementById:id=>{if(!nodes.has(id))throw Error('Missing element '+id);return nodes.get(id)},addEventListener:(name,fn)=>{if(name==='DOMContentLoaded')boot=fn}};
 const window={startVisitorCollectionUI(){starts++}};
 const fetch=async(url,opt)=>{const route=decodeURIComponent(url.split('route=')[1]);calls.push({route,body:JSON.parse(opt.body)});let status=200,data={};
  if(route==='visitor/collection/me'){if(existing)data=existing;else{status=401;data={error:'Registration required'}}}
  else if(route==='visitor/workspace')data=account;
  else if(route.endsWith('/start'))data={challenge:'challenge-1'};
  else if(route.endsWith('/verify/finish'))data={...account,email_verified:true};
  else if(route.endsWith('/recover/finish'))data={...account,email_verified:true};
  return {status,ok:status===200,json:async()=>data}
 };
 new Function('window','document','fetch','sessionStorage','location',source)(window,document,fetch,{setItem(){},removeItem(){}},{reload(){reloads++}});
 const submit=async id=>{const node=nodes.get(id);await node.onsubmit({preventDefault(){},currentTarget:node})};
 return {nodes,calls,boot:()=>boot(),submit,stats:()=>({starts,focus,scroll,reloads})};
}
async function verifyScenarios(source,html,check){
 const f=fixture(source,html,null);await f.boot();await f.submit('collection-email-form');
 check(!f.nodes.get('collection-private').hidden,'registration opens collection');
 check(f.nodes.get('collection-intro').hidden,'intro hidden');
 check(f.stats().starts===1&&f.stats().focus===1,'registration focuses artifact form');
 f.nodes.get('collection-account-settings').open=true;
 await f.submit('verify-start');await f.submit('verify-finish');
 check(!f.nodes.get('collection-private').hidden,'verification keeps current workspace');
 check(!f.nodes.get('collection-account-settings').open,'verification settings close');
 check(f.nodes.get('verify-start').hidden,'verified status disables repeat verification');
 check(f.stats().starts===1&&f.stats().focus===2&&f.stats().reloads===0,'verification focuses form without reinit or reload');
 check(f.calls.filter(c=>c.route==='visitor/workspace').length===1,'no duplicate workspace');
 const returning=fixture(source,html,{id:'workspace-1',email:'visitor@example.org',email_verified:true});await returning.boot();
 check(!returning.nodes.get('collection-private').hidden&&returning.nodes.get('collection-intro').hidden,'returning verified visitor sees workspace');
 check(returning.stats().starts===1,'returning workspace initialized once');
 const recover=fixture(source,html,null);await recover.boot();await recover.submit('recover-start');await recover.submit('recover-finish');
 check(!recover.nodes.get('collection-private').hidden&&recover.stats().focus===1&&recover.stats().reloads===0,'recovery opens collection on same device');
 check(recover.calls.every(c=>c.route!=='visitor/workspace'),'recovery does not create workspace');
}

test('registration, verification, return and recovery keep visitors in their collection',async()=>{const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');await verifyScenarios(read('visitor-collection-client.js'),read('collection.html'),(ok,message)=>assert.ok(ok,message))});
