'use strict';
(()=>{
const $=id=>document.getElementById(id),el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e};
const modelKey=LearnedVision.MODEL+'@'+LearnedVision.REVISION+':'+LearnedVision.VERSION+':q8';
let records=[],busy=false,tagger=null;
const info=(id,text)=>$(id).textContent=text;
function lock(value){busy=value;document.querySelectorAll('button,input,select').forEach(e=>e.disabled=value)}
async function task(id,fn){if(busy)return;lock(true);try{await fn()}catch(e){info(id,e.message)}finally{lock(false)}}
function show(blob,alt){const img=el('img');img.alt=alt;const u=URL.createObjectURL(blob);img.onload=img.onerror=()=>URL.revokeObjectURL(u);img.src=u;return img}
async function sha(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('')}
async function photo(file,index,id){
 if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10000000)throw Error('Select JPEG, PNG or WebP photographs under 10 MB');
 const bitmap=await createImageBitmap(file);try{if(bitmap.width*bitmap.height>24000000)throw Error('Photograph dimensions too large')}finally{bitmap.close()}
 const p={blob:file,sha256:await sha(file),captured_at:new Date().toISOString(),model:null,embedding:null};
 if(index)try{info(id,'Extracting learned visual features…');const e=await LearnedVision.embed(file);p.embedding=Array.from(e.global);p.model=modelKey}catch(e){p.index_error=e.message}
 return p
}
function preview(input,out){$(input).onchange=()=>{$(out).replaceChildren(...Array.from($(input).files).slice(0,5).map(f=>show(f,'Selected photograph')))}}
preview('ref-files','ref-preview');preview('inspection-photo','inspection-preview');
function current(id){const r=records.find(r=>r.id===$(id).value);if(!r)throw Error('Register or select an artifact first');return r}
function options(id){const prior=$(id).value;$(id).replaceChildren(...records.map(r=>{const o=el('option',r.id+' · '+r.title);o.value=r.id;return o}));if(records.some(r=>r.id===prior))$(id).value=prior}
async function refresh(){
 records=await LocalCollection.list();info('local-count',records.length+' locally registered objects');
 for(const id of ['edit-object','inspect-object'])options(id);
 const gallery=$('local-gallery');gallery.replaceChildren(...records.map(r=>{const card=el('article');card.className='demo-card';card.append(show(r.photos[0].blob,r.title),el('h3',r.title),el('p',r.id+' · '+r.material+' · '+r.location),el('p','Tags: '+(r.tags.join(', ')||'None')),el('p',r.photos.filter(p=>p.model===modelKey).length+'/'+r.photos.length+' indexed reference photographs'),el('p',r.inspections.length+' inspections'));return card}));
 const history=$('local-history');history.replaceChildren();
 for(const r of records)for(const i of [...r.inspections].reverse()){const card=el('article');card.className='demo-card';card.append(el('h3',r.title+' · '+i.created_at.slice(0,10)),show(i.photo.blob,'Inspection photograph'),el('p',i.operator+' · '+i.location+' · '+i.condition),el('p',i.notes),el('p','Visual status: '+(i.analysis?.status||'not run')));for(const f of i.findings)card.append(el('p',f.kind.replaceAll('_',' ')));if(i.analysis?.change)card.append(el('p','Mean learned patch difference: '+i.analysis.change.mean.toFixed(3)));for(const a of i.actions)card.append(el('p',a));history.append(card)}
 $('edit-tags').value=records.find(r=>r.id===$('edit-object').value)?.tags.join(', ')||''
}
$('edit-object').onchange=()=>{$('edit-tags').value=current('edit-object').tags.join(', ')};
$('suggest').onclick=()=>task('suggestions',async()=>{
 const file=$('ref-files').files[0];if(!file)throw Error('Choose a reference photograph first');await photo(file,false,'suggestions');
 info('suggestions','Loading CLIP image-language model…');
 if(!tagger)tagger=(async()=>{const lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');lib.env.allowLocalModels=false;lib.env.backends.onnx.wasm.numThreads=1;return lib.pipeline('zero-shot-image-classification','Xenova/clip-vit-base-patch32',{device:'wasm',dtype:'q8'})})().catch(e=>{tagger=null;throw e});
 const labels=['ceramic vessel','glass vessel','painting','textile','sculpture','metal object','wooden object','paper document','photographic print','book','jewelry','coin','other object'];
 const url=URL.createObjectURL(file);try{const classify=await tagger,ranked=await classify(url,labels);const out=$('suggestions');out.replaceChildren(el('p','Suggested descriptive tags. Click to add; staff review is required.'));for(const r of ranked.slice(0,3)){const b=el('button',r.label);b.type='button';b.className='outline';b.onclick=()=>{$('tags').value=LocalCollection.tags($('tags').value+','+r.label).join(', ')};out.append(b)}}finally{URL.revokeObjectURL(url)}
});
$('register-form').onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.currentTarget)),files=Array.from($('ref-files').files);task('registration-status',async()=>{if(files.length<1||files.length>5)throw Error('Choose one to five photographs');if(records.some(r=>r.id===p.id.trim()))throw Error('Accession number already exists');const photos=[];for(const file of files)photos.push(await photo(file,true,'registration-status'));const r=LocalCollection.registration(p,photos);await LocalCollection.save(r);await refresh();$('register-form').reset();$('ref-preview').replaceChildren();$('suggestions').replaceChildren();info('registration-status','Saved '+r.id+' · '+photos.filter(p=>p.embedding).length+'/'+photos.length+' AI-indexed photographs. Missing embeddings can be retried.')})};
$('edit-form').onsubmit=e=>{e.preventDefault();const value=$('edit-tags').value,files=Array.from($('extra-files').files);task('edit-status',async()=>{const r=current('edit-object');if(r.photos.length+files.length>5)throw Error('Maximum five reference photographs per object');const photos=[...r.photos];for(const f of files){const p=await photo(f,true,'edit-status');if(photos.some(x=>x.sha256===p.sha256))throw Error('Reference photo already registered');photos.push(p)}await LocalCollection.save({...r,tags:LocalCollection.tags(value),photos,version:r.version+1},r.version);await refresh();$('extra-files').value='';info('edit-status','Updated tags and reference photographs.')})};
$('reindex').onclick=()=>task('edit-status',async()=>{const r=current('edit-object'),photos=[];for(const p of r.photos)photos.push(p.model===modelKey?p:{...await photo(p.blob,true,'edit-status'),captured_at:p.captured_at});await LocalCollection.save({...r,photos,version:r.version+1},r.version);await refresh();info('edit-status',photos.filter(p=>p.embedding).length+'/'+photos.length+' references indexed.')});
async function search(p){
 const e=await LearnedVision.embed(p.blob);
 const ranked=LocalCollection.rankObjects(Array.from(e.global),records,LearnedVision.cosine,modelKey,p.sha256);
 // Exact source repeats are not independent inspection evidence. No calibrated acceptance threshold for arbitrary local catalogs.
 return {status:ranked.length?'unverified_candidates':'insufficient_reference_evidence',candidate:null,ranked,model:modelKey,query_sha256:p.sha256}
}
function renderSearch(result){const out=$('search-result');out.replaceChildren(el('h3',result.ranked.length?'Possible visual neighbors':'No independent indexed references'));for(const r of result.ranked.slice(0,5)){const record=records.find(x=>x.id===r.id),card=el('article');card.className='demo-match';card.append(show(record.photos.find(p=>p.sha256===r.photo_sha256).blob,record.title),el('p',r.id+' · '+r.title+' · similarity '+r.similarity.toFixed(3)));out.append(card)}out.append(el('p','Local gallery has no validated match-rejection cutoff. Verify the accession independently; no object has been assigned.'))}
$('search-local').onclick=()=>task('search-result',async()=>{const p=await photo($('inspection-photo').files[0],false,'search-result');renderSearch(await search(p))});
$('inspect-form').onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.currentTarget));task('inspection-status',async()=>{const r=current('inspect-object');if(!p.confirmed)throw Error('Independent accession check required');const img=await photo($('inspection-photo').files[0],false,'inspection-status');let analysis;try{info('inspection-status','Comparing learned features…');analysis=await search(img);const previous=r.inspections.at(-1)?.photo||r.photos[0];if(previous.sha256!==img.sha256){const a=await LearnedVision.embed(previous.blob),b=await LearnedVision.embed(img.blob),d=LearnedVision.changes(a,b);analysis.change={mean:d.mean,max:d.max,grid:d.grid,patch_distances:d.values,before_sha256:previous.sha256,after_sha256:img.sha256}}else analysis.change_status='same_image_not_independent';}catch(err){analysis={status:'inference_unavailable',reason:err.message,model:modelKey}}
 const updated=LocalCollection.addInspection(r,{...p,inspection_id:crypto.randomUUID()},img,analysis);await LocalCollection.save(updated,r.version);await refresh();$('inspect-form').reset();$('inspection-photo').value='';$('inspection-preview').replaceChildren();$('search-result').replaceChildren();info('inspection-status','Inspection saved · '+analysis.status.replaceAll('_',' ')+'. Review findings below.')})};
$('backup').onclick=()=>task('local-count',async()=>{
 const data=[];for(const r of records){async function encode(p){const url=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(p.blob)});const {blob,...rest}=p;return {...rest,data_url:url}}const photos=await Promise.all(r.photos.map(encode)),inspections=[];for(const i of r.inspections)inspections.push({...i,photo:await encode(i.photo)});data.push({...r,photos,inspections})}
 const url=URL.createObjectURL(new Blob([JSON.stringify({schema_version:1,exported_at:new Date().toISOString(),records:data},null,2)],{type:'application/json'})),a=el('a');a.href=url;a.download='dircsaf-local-collection.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
});
refresh().catch(e=>info('local-count','Local database unavailable: '+e.message))
})();
