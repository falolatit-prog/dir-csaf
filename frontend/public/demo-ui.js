'use strict';
const $=id=>document.getElementById(id);
const element=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const link=(url,label)=>{const a=element('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a};
const buttons=['unknown-run','identify-run','change-run','reconcile-run','plan-run','benchmark-run'];
let records=[],busy=false,results={},selected=null,refs=null,ready=false,rejector=null;
function syncButtons(){for(const id of buttons)$(id).disabled=busy||!ready||!window.MuseolensVisitor?.active();$('object').disabled=busy;$('query').disabled=busy;$('expected-query').disabled=busy;$('export').disabled=busy||!Object.keys(results).length}
function message(id,text){$(id).replaceChildren(element('p',text,'muted'))}
function addResult(key,value){results[key]={...value,recorded_at:new Date().toISOString()};syncButtons()}
async function task(id,fn){if(busy||!ready||!window.MuseolensVisitor?.active())return;busy=true;syncButtons();const key={'identify-result':'recognition','change-result':'change','reconcile-result':'reconciliation','plan-result':'plan','benchmark-result':'benchmark'}[id];delete results[key];if(key==='recognition'){delete results.reconciliation;$('reconcile-result').replaceChildren()}if(['recognition','change','reconciliation'].includes(key)){delete results.plan;$('plan-result').replaceChildren()}try{await fn()}catch(e){message(id,'Unable to complete: '+e.message)}finally{busy=false;syncButtons()}}
async function hash(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')}
function showBlob(blob,alt){const img=element('img');img.alt=alt;const url=URL.createObjectURL(blob);img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;return img}
function image(r){const img=element('img');img.alt=r.title;img.src=r.image_url;let retried=false;img.onerror=()=>{if(!retried){retried=true;img.src='/api/gateway?route='+encodeURIComponent('public-image/'+r.id)}else img.replaceWith(link(r.source,'View source image'))};return img}
function recordCard(r){const c=element('article',undefined,'demo-card');c.append(image(r),element('h3',r.title),element('p',r.institution+' · '+(r.reference||r.id)),link(r.source,'Institutional record'));return c}
function selection(){selected=records.find(r=>r.id===$('object').value);$('object-preview').replaceChildren(recordCard(selected));results={};for(const id of ['identify-result','change-result','reconcile-result','plan-result','benchmark-result'])$(id).replaceChildren();for(const id of ['query','before','after'])$(id).value='';$('expected-query').value='unlabeled';syncButtons()}
async function getPhoto(r){const res=await fetch('/api/gateway?route='+encodeURIComponent('public-image/'+r.id),{signal:AbortSignal.timeout(12000)});if(!res.ok)throw Error('Reference image unavailable: '+r.id);return res.blob()}
function validate(file){if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10000000)throw Error('Choose a JPEG, PNG or WebP image below 10 MB.');return file}
async function canvasOf(blob,side=224){const b=await createImageBitmap(blob);try{if(b.width*b.height>24000000)throw Error('Image dimensions too large');const c=document.createElement('canvas');c.width=c.height=side;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,side,side);const scale=Math.min(side/b.width,side/b.height);ctx.drawImage(b,(side-b.width*scale)/2,(side-b.height*scale)/2,b.width*scale,b.height*scale);return c}finally{b.close()}}
const toBlob=c=>new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('Image conversion failed')),'image/png'));
async function altered(blob,kind){const c=await canvasOf(blob),out=document.createElement('canvas');out.width=out.height=224;const ctx=out.getContext('2d');if(kind==='retrieval'){ctx.filter='brightness(0.8)';ctx.drawImage(c,12,12,200,200,0,0,224,224)}else{ctx.drawImage(c,0,0);ctx.fillStyle='rgba(135,65,25,0.65)';ctx.fillRect(84,84,42,42)}return toBlob(out)}
async function rgb(blob){const c=await canvasOf(blob,8),d=c.getContext('2d').getImageData(0,0,8,8).data;const x=[];for(let i=0;i<d.length;i+=4)x.push(d[i]/255,d[i+1]/255,d[i+2]/255);return x}
const progress=id=>p=>{if(p.status==='progress'&&Number.isFinite(p.progress))message(id,'Downloading vision model: '+Math.round(p.progress)+'%')};
async function gallery(id){if(refs)return refs;const items=[],failures=[];for(const [i,r] of records.entries()){message(id,'Indexing collection photograph '+(i+1)+' of '+records.length+'…');try{const blob=await getPhoto(r),embedding=await LearnedVision.embed(blob,progress(id));items.push({record:r,blob,sha256:await hash(blob),embedding:{global:embedding.global},rgb:await rgb(blob)})}catch(e){failures.push({id:r.id,reason:e.message})}}if(items.length<2)throw Error('At least two reference images must load. '+failures.map(x=>x.id+': '+x.reason).join('; '));refs={items,failures};return refs}
function rankRows(query,items){return LearnedVision.rank(query,items).map(x=>({id:x.record.id,title:x.record.title,source:x.record.source,similarity:x.similarity}))}
function modelInfo(){return {name:LearnedVision.MODEL,revision:LearnedVision.REVISION,runtime:LearnedVision.VERSION,dtype:'q8'}}
async function calibrate(g,id){
 if(rejector)return rejector;
 const split=LearnedVision.calibrationSplit(g.items.map(x=>x.record.id));
 if(split.calibration.length<3||split.evaluation.length<3)return {status:'insufficient_calibration',split,reason:'At least six indexed objects are required for the controlled split.'};
 const samples=[];
 for(const oid of split.calibration){
  const item=g.items.find(x=>x.record.id===oid);
  message(id,'Learning rejection cutoff from reference '+(samples.length/2+1)+' of '+split.calibration.length+'…');
  const blob=await altered(item.blob,'retrieval'),emb=await LearnedVision.embed(blob,progress(id)),queryHash=await hash(blob);
  for(const kind of ['known','withheld']){
   const ranked=rankRows(emb,kind==='known'?g.items:g.items.filter(x=>x.record.id!==oid));
   const stats=LearnedVision.summaryOf(ranked);
   if(!stats)continue;
   samples.push({id:oid,kind,...stats,correct:kind==='known'&&ranked[0].id===oid,query_sha256:queryHash,reference_sha256:item.sha256});
  }
 }
 rejector={...LearnedVision.fitRejector(samples),split,scope:'controlled_transformed_reference_calibration_not_field_validation'};
 return rejector
}
const decisionLabels={candidate_for_review:'Possible collection match',no_reliable_match:'No reliable collection match',ambiguous_match:'Ambiguous match',insufficient_match_evidence:'Insufficient match evidence',insufficient_reference_evidence:'Insufficient reference evidence'};
function renderRecognition(out,blob,ranked,decision,gate,scope,count){
 const title=decisionLabels[decision.status]||'Review required';
 out.replaceChildren(element('p',scope,'muted'),showBlob(blob,'Query image'),element('h3',title),element('p',decision.reason));
 if(decision.status==='candidate_for_review'){
  const x=ranked[0],rec=records.find(y=>y.id===x.id);
  out.append(recordCard(rec),element('p','Candidate similarity: '+x.similarity.toFixed(3)+' · independent accession and custody evidence required.','muted'));
 }else out.append(element('p','No artifact has been assigned. Obtain an additional photograph or search a broader reference collection.'));
 if(Number.isFinite(decision.top))out.append(element('p','Best similarity '+decision.top.toFixed(3)+' · separation '+decision.margin.toFixed(3)+(Number.isFinite(gate.threshold)?' · exploratory cutoff '+gate.threshold.toFixed(3):''),'muted'));
 const details=element('details');details.append(element('summary','Inspect raw visual neighbors (not accepted matches)'));
 for(const x of ranked.slice(0,5)){const row=element('div',undefined,'demo-match'),rec=records.find(y=>y.id===x.id);row.append(image(rec),element('div',x.title+' · '+x.id+' · similarity '+x.similarity.toFixed(3)),link(x.source,'Source'));details.append(row)}
 out.append(details,element('p',count+' reference photographs compared. Screening is calibrated on controlled transformed references only; not a validated identity decision.','muted'));
}
async function identify(withheld){
 const r=selected,g=await gallery('identify-result'),base=g.items.find(x=>x.record.id===r.id),file=withheld?null:$('query').files[0],label=$('expected-query').value;
 if(!file&&!base)throw Error('Selected reference image unavailable. Choose an uploaded query or another object.');
 const gate=await calibrate(g,'identify-result'),blob=file?validate(file):await altered(base.blob,'retrieval'),items=withheld?g.items.filter(x=>x.record.id!==r.id):g.items;
 message('identify-result','Analyzing photograph against '+items.length+' reference images…');
 const start=performance.now(),emb=await LearnedVision.embed(blob,progress('identify-result')),ranked=rankRows(emb,items),ms=performance.now()-start,decision=LearnedVision.decide(ranked,gate);
 const scope=withheld?'Controlled unknown-object exercise · selected reference excluded':file?'Uploaded photograph · collection search':'Controlled known-object exercise · transformed reference';
 const expected=withheld?null:file?(label==='known'?r.id:null):r.id;
 const expectation=withheld?'unknown':file?label:'known';
 const out=$('identify-result');renderRecognition(out,blob,ranked,decision,gate,scope,items.length);
 if(expectation!=='unlabeled'){const accepted=decision.status==='candidate_for_review',pass=expectation==='known'?accepted&&decision.candidate===expected:!accepted;
  out.append(element('p','Test expectation: '+expectation+' · '+(pass?'met':'not met')+(file?' (user-supplied label)':' (controlled exercise)')))}
 addResult('recognition',{object_id:r.id,scope:withheld?'controlled_withheld_reference':file?'user_upload':'controlled_transformed_reference',expected,expectation,query_sha256:await hash(blob),model:modelInfo(),ranked,decision,calibration:gate,reference_hashes:items.map(x=>({id:x.record.id,sha256:x.sha256,source:x.record.source})),failures:g.failures,query_inference_ms:ms});
}
$('identify-run').onclick=()=>task('identify-result',()=>identify(false));
$('unknown-run').onclick=()=>task('identify-result',()=>identify(true));
$('change-run').onclick=()=>task('change-result',async()=>{const r=selected,a=$('before').files[0],b=$('after').files[0];if(Boolean(a)!==Boolean(b))throw Error('Provide both photographs, or leave both empty for the controlled exercise.');const before=a?validate(a):await getPhoto(r),after=b?validate(b):await altered(before,'change');message('change-result','Analyzing earlier image…');const first=await LearnedVision.embed(before,progress('change-result'));message('change-result','Analyzing later image…');const second=await LearnedVision.embed(after),diff=LearnedVision.changes(first,second),canvas=await canvasOf(second.frame);const ctx=canvas.getContext('2d');diff.values.forEach((v,i)=>{ctx.fillStyle='rgba(224,68,20,'+(0.85*v/2)+')';ctx.fillRect(i%16*14,Math.floor(i/16)*14,14,14)});const grid=element('div',undefined,'demo-images');const left=element('div'),right=element('div');left.append(element('p','Earlier image'),showBlob(first.frame,'Earlier processed image'));right.append(element('p','Later image · feature-change overlay'),canvas);grid.append(left,right);$('change-result').replaceChildren(element('p',a?'User-supplied comparison':'Controlled colored patch added to a real photograph; not physical damage.','muted'),grid,element('p','Mean patch distance: '+diff.mean.toFixed(3)+' · maximum: '+diff.max.toFixed(3)),element('p','Review feature differences under matched lighting and viewpoint.','muted'));addResult('change',{object_id:r.id,scope:a?'user_supplied_pair':'controlled_image_alteration',model:modelInfo(),before_sha256:await hash(before),after_sha256:await hash(after),evidence_ref:'visual-comparison',mean:diff.mean,max:diff.max,grid:diff.grid,patch_distances:diff.values});delete results.plan;$('plan-result').replaceChildren()});
$('reconcile-run').onclick=()=>task('reconcile-result',async()=>{const exercise=FrameworkDemo.controlledRecord(selected,$('scenario').value);const run=results.recognition?.object_id===selected.id?results.recognition:null;const recognition=run?.decision?.status==='candidate_for_review'?run.ranked.filter(x=>x.id===run.decision.candidate):[];const outcome=FrameworkDemo.reconcile(exercise.catalog,exercise.movement,exercise.inspection,recognition,run?.decision);const out=$('reconcile-result');out.replaceChildren(element('p','Controlled scenario, not an institutional incident.','muted'));for(const [label,val] of [['Catalog',exercise.catalog.expected_location],['Movement',exercise.movement.object_id+' · '+exercise.movement.to_location],['Inspection',exercise.inspection.object_id+' · '+exercise.inspection.location]])out.append(element('p',label+': '+val));out.append(element('h3',outcome.status.replaceAll('_',' ')));if(!outcome.findings.length)out.append(element('p','No record conflict in this exercise.'));else for(const f of outcome.findings)out.append(element('p',f.detail+' Evidence: '+f.evidence.join(', ')));addResult('reconciliation',{exercise,...outcome});delete results.plan;$('plan-result').replaceChildren()});
$('plan-run').onclick=()=>task('plan-result',async()=>{const condition=$('observed-condition').value,environment=$('environment').value,notes=$('notes').value.trim();if((condition!=='unknown'||environment!=='unknown')&&!notes)throw Error('Enter an evidence reference or explicitly labeled scenario note.');const result=FrameworkDemo.plan({object:selected,condition,environment,change:results.change,accountability:results.reconciliation,source:notes||selected.source});const out=$('plan-result');out.replaceChildren(element('h3','Prioritized review actions'));for(const a of result.actions)out.append(element('p','Priority '+a.priority+' · '+a.action+' Evidence: '+[].concat(a.evidence).join(', ')));out.append(element('p','Forecast: '+result.forecast.reason,'muted'));addResult('plan',{scope:'exercise_advisory_plan',inputs:{condition,environment,notes},...result})});
$('benchmark-run').onclick=()=>task('benchmark-result',async()=>{
 const g=await gallery('benchmark-result'),gate=await calibrate(g,'benchmark-result'),rows=[],open=[];
 const held=gate.split?.evaluation||[];
 for(const [i,r] of g.items.entries()){
  message('benchmark-result','Running controlled query '+(i+1)+' of '+g.items.length+'…');
  const query=await altered(r.blob,'retrieval'),emb=await LearnedVision.embed(query),baseline=await rgb(query),ranked=rankRows(emb,g.items),simple=g.items.map(x=>({id:x.record.id,score:LearnedVision.cosine(baseline,x.rgb)})).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).map(x=>x.id),sha=await hash(query);
  rows.push({expected:r.record.id,source:r.record.source,reference_sha256:r.sha256,query_sha256:sha,learned:ranked.map(x=>x.id),simple});
  if(held.includes(r.record.id)){
   open.push({kind:'known',expected:r.record.id,query_sha256:sha,decision:LearnedVision.decide(ranked,gate)});
   const excluded=rankRows(emb,g.items.filter(x=>x.record.id!==r.record.id));
   open.push({kind:'withheld',expected:null,withheld_id:r.record.id,query_sha256:sha,decision:LearnedVision.decide(excluded,gate)});
  }
 }
 const ai=FrameworkDemo.metrics(rows.map(r=>({expected:r.expected,ranked:r.learned}))),rgbMetrics=FrameworkDemo.metrics(rows.map(r=>({expected:r.expected,ranked:r.simple}))),metrics=LearnedVision.evaluateOpenSet(open),out=$('benchmark-result');
 out.replaceChildren(element('p','Controlled transformed-source retrieval · '+rows.length+' queries.','muted'));
 for(const [name,m] of [['DINOv2',ai],['RGB baseline',rgbMetrics]])out.append(element('h3',name+' · Top-1 '+(100*m.top1).toFixed(1)+'% · Top-3 '+(100*m.top3).toFixed(1)+'%'));
 out.append(element('h3','Open-set screening evaluation'));
 if(gate.status!=='exploratory')out.append(element('p','No usable rejection cutoff; all queries abstain. This does not demonstrate recognition capability.'));
 if(metrics.known_count&&metrics.unknown_count){
 out.append(element('p','Held-out known: '+metrics.correct_accepted+'/'+metrics.known_count+' correct accepted; '+metrics.wrong_accepted+' wrong accepted; '+metrics.known_rejected+' rejected.'),element('p','Held-out unknown: '+metrics.unknown_rejected+'/'+metrics.unknown_count+' rejected; '+metrics.unknown_accepted+' falsely accepted.'),element('p','Controlled false acceptance rate: '+(100*metrics.unknown_accepted/metrics.unknown_count).toFixed(1)+'% · known rejection rate: '+(100*metrics.known_rejected/metrics.known_count).toFixed(1)+'%.'));
 }else out.append(element('p','Insufficient held-out objects for rejection evaluation.'));
 out.append(element('p','Object IDs used to select the cutoff are excluded from screening evaluation queries. The gallery still contains their references. Transformed photographs and withheld catalog items are proxies, not independent field observations or representative unrelated images.','muted'));
 addResult('benchmark',{scope:'controlled_transformed_source_retrieval_and_withheld_object_screening',model:modelInfo(),transformation:'center crop 200/224; brightness 0.8',metrics:{learned:ai,rgb:rgbMetrics,open_set:metrics},calibration:gate,rows,open_set_rows:open,failures:g.failures});
});
$('export').onclick=()=>{const report={framework:'DIR-CSAF',schema_version:1,exported_at:new Date().toISOString(),selected_record:selected,results};const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'})),a=element('a');a.href=url;a.download='dir-csaf-evidence-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$('object').onchange=selection;window.addEventListener('museolens-visitor',()=>{if(ready&&!busy&&!window.MuseolensVisitor.active())selection();syncButtons()});
(async()=>{try{const res=await fetch('/collections.json');if(!res.ok)throw Error('Catalog unavailable');records=(await res.json()).records.filter(r=>r.image_url&&r.id.startsWith('MET-')&&r.rights==='CC0 public-domain image');if(!records.length)throw Error('No licensed references');$('object').replaceChildren(...records.map(r=>{const o=element('option',r.title+' · '+r.reference);o.value=r.id;return o}));ready=true;selection()}catch(e){message('identify-result',e.message)}})();
