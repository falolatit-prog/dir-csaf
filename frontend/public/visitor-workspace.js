/* Public catalog + reproducible, explicitly simulated operational evidence. */
(function(root){
'use strict';
function seed(value){let n=2166136261;for(const c of String(value)){n=Math.imul(n^c.charCodeAt(0),16777619)>>>0}return n}
function random(n){let state=n>>>0;return ()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296}}
function scenario(record){
 const rand=random(seed(record.id)),severity=Math.floor(rand()*3),excursion=rand()>.5,mismatch=rand()>.7,change=rand()>.55;
 const levels=['good','fair','poor'],location='Training storage '+(1+Math.floor(rand()*3)),gallery='Training gallery '+(1+Math.floor(rand()*4));
 const rh=excursion?65+Math.floor(rand()*10):45+Math.floor(rand()*10);
 const temp=excursion?25+Math.floor(rand()*4):19+Math.floor(rand()*4);
 const history=[
  {date:'2022-03-15',kind:'Collection intake',detail:'Example accession checked; assigned '+location+'.'},
  {date:'2023-06-10',kind:'Movement record',detail:'Authorized example transfer to '+gallery+'.'},
  {date:'2024-02-12',kind:'Condition inspection',detail:'Example condition: '+levels[Math.max(0,severity-1)]+'. Reference photographs requested.'},
  {date:'2025-09-18',kind:'Environment reading',detail:'Example '+temp+' °C, '+rh+'% RH; '+(excursion?'outside exercise limits':'within exercise limits')+'.'},
  {date:'2026-10-05',kind:'Inventory inspection',detail:'Example observed location: '+(mismatch?location:gallery)+'. Condition: '+levels[severity]+'. '+(mismatch?'Location conflict requires review.':'No location conflict in the exercise.')},
  {date:'2026-11-05',kind:'Preservation review',detail:change?'Simulated visual-feature change warrants review; no physical damage diagnosis.':'Schedule repeat photographic documentation.'}
 ].map(e=>({...e,scope:'simulated_operational_history'}));
 return {history,features:[severity/3,severity>0?1:0,mismatch?1:0,excursion?1:0,change?1:0]};
}
function trainingRows(){
 const rand=random(763105),rows=[];
 for(let i=0;i<60;i++){
  const x=Array.from({length:5},()=>Math.round(rand()*10)/10);
  const p=1/(1+Math.exp(-(-4+1.3*x[0]+1.2*x[1]+2*x[2]+3*x[3]+2.2*x[4])));
  const at=i<40?'2024-01-01':'2025-01-01',outcome_at=i<40?'2024-04-01':'2025-04-01';
  rows.push({object_id:'SIM-COHORT-'+i,snapshot_id:'S-'+i,outcome_id:'O-'+i,at,outcome_at,x,y:Number(rand()<p)});
 }
 return rows;
}
function forecast(record,learning){
 const result=learning.evaluate(trainingRows(),'2024-12-31');
 if(result.status!=='exploratory_evaluation')return {result,prediction:{status:'abstained',reason:'Insufficient simulated training data'}};
 result.fitted_at='2025-05-01';
 const inputs=Object.fromEntries(result.features.map((k,i)=>[k,scenario(record).features[i]]));
 return {result,prediction:learning.predict(result,{object_id:'SIM-VISITOR-'+record.id,created_at:'2026-10-05',assessment:{inputs}})};
}
const core={scenario,trainingRows,forecast};
if(typeof module!=='undefined'&&module.exports){module.exports=core;return}
root.PublicHistory=core;
if(!document.getElementById('visitor-form'))return;
const $=id=>document.getElementById(id);
const el=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n};
const key='museolens-visitor-active-v1';
let session=false;try{session=sessionStorage.getItem(key)==='yes'}catch{}
root.MuseolensVisitor={active:()=>session};
let records=[],selected=null;
function activate(value){session=value;try{if(value)sessionStorage.setItem(key,'yes');else {sessionStorage.removeItem(key);sessionStorage.removeItem('museolens-sample-v1')}}catch{}renderSession();window.dispatchEvent(new Event('museolens-visitor'))}
function renderSession(){$('visitor-form').hidden=session;$('visitor-exit').hidden=!session;$('visitor-risk').disabled=!session||!selected;$('visitor-status').textContent=session?'Visitor access active. Try the visual exercises below.':'';if(!session)$('visitor-risk-result').replaceChildren()}
function link(url,label){const a=el('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a}
function renderDetail(){
 selected=records.find(r=>r.id===$('visitor-object').value)||null;
 const detail=$('visitor-detail'),history=$('visitor-history');detail.replaceChildren();history.replaceChildren();$('visitor-risk-result').replaceChildren();$('visitor-risk').disabled=!session||!selected;
 if(!selected){detail.append(el('p','No matching catalog records.'));return}
 const r=selected,profile=el('div',undefined,'visitor-profile'),meta=el('div');
 if(r.image_url){const img=el('img');img.alt=r.title;img.loading='lazy';img.src=r.image_url;let retry=false;img.onerror=()=>{if(!retry){retry=true;img.src='/api/gateway?route='+encodeURIComponent('public-image/'+r.id)}else img.replaceWith(link(r.source,'Source photograph'))};profile.append(img)}
 meta.append(el('h3',r.title),el('p',r.institution+' · '+(r.reference||r.id)),el('p',[r.material,r.date].filter(Boolean).join(' · ')),link(r.source,'Published institutional record'));
 if(r.image_credit)meta.append(el('p',r.image_credit,'visitor-source'));
 profile.append(meta);detail.append(profile);
 const documented=el('div');documented.append(el('h3','Documented history'));
 if(!r.conservation_history?.length)documented.append(el('p','No documented conservation history in the imported record.'));
 else for(const h of r.conservation_history){const line=el('p',String(h.year)+' · '+h.event+' ');if(h.source)line.append(link(h.source,'Source'));documented.append(line)}
 detail.append(documented);
 history.append(el('h3','Simulated stewardship history'),el('p','Illustrative operational records for testing only; not events at the named institution.','visitor-source'));
 const timeline=el('ol',undefined,'visitor-history');
 for(const event of scenario(r).history){const li=el('li');li.append(el('strong',event.date+' · '+event.kind),el('span',event.detail));timeline.append(li)}
 history.append(timeline);
 if(r.image_url&&r.id.startsWith('MET-')&&r.rights==='CC0 public-domain image'){const a=el('a','Use this reference in computer vision →');a.href='#identify';a.onclick=()=>{const select=$('object');if([...select.options].some(x=>x.value===r.id)){select.value=r.id;select.dispatchEvent(new Event('change'))}};history.append(a)}
}
function filter(){const q=$('visitor-search').value.trim().toLowerCase(),prior=$('visitor-object').value;const rows=records.filter(r=>[r.title,r.id,r.reference,r.institution,r.material].some(v=>String(v||'').toLowerCase().includes(q)));$('visitor-object').replaceChildren(...rows.map(r=>{const o=el('option',r.title+' · '+r.institution);o.value=r.id;return o}));if(rows.some(r=>r.id===prior))$('visitor-object').value=prior;renderDetail()}
$('visitor-search').oninput=filter;$('visitor-object').onchange=renderDetail;
$('visitor-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type=submit]');button.disabled=true;try{const response=await fetch('/api/gateway?route=visitor%2Fworkspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:form.elements.email.value,consent:form.elements.consent.checked})});const data=await response.json().catch(()=>{throw Error('Registration service returned an unexpected response (HTTP '+response.status+'). Please try again.')});if(!response.ok||!data?.id||typeof data.email_verified!=='boolean')throw Error(data.error||'Registration unavailable');form.reset();activate(true)}catch(error){$('visitor-status').textContent=error.message+' Public collections remain available.'}finally{button.disabled=false}};
$('visitor-exit').onclick=()=>{activate(false);window.location.reload()};
$('visitor-risk').onclick=()=>{if(!session||!selected)return;const out=$('visitor-risk-result');out.replaceChildren(el('h3','Simulated 90-day condition-worsening forecast'));try{const {result,prediction}=forecast(selected,root.PreservationLearning);out.append(el('p','Model fitted on '+result.train_count+' generated objects; later test set '+result.heldout_count+' distinct generated objects. This is a controlled exercise, not real collection risk.'));if(result.metrics)out.append(el('p','Held-out Brier loss: model '+result.metrics.multimodal.toFixed(3)+'; condition-only '+result.metrics.condition_only.toFixed(3)+'; prevalence '+result.metrics.prevalence.toFixed(3)+'.'));out.append(el('p',prediction.status==='exploratory_score'?'Computed exercise score: '+prediction.score.toFixed(3)+' (not a calibrated real-world probability).':'Model abstained: '+prediction.reason))}catch(error){out.append(el('p','Forecast unavailable: '+error.message))}};
renderSession();if(!session)fetch('/api/gateway?route=visitor%2Fcollection%2Fme',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.ok?r.json():null).then(a=>{if(a?.id&&!session)activate(true)}).catch(()=>{});fetch('/collections.json').then(r=>{if(!r.ok)throw Error('Collection source unavailable');return r.json()}).then(data=>{if(!Array.isArray(data.records))throw Error('Invalid catalog');records=data.records;filter()}).catch(e=>$('visitor-detail').textContent=e.message);
})(typeof window!=='undefined'?window:globalThis);
