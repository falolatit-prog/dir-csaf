/* Process saved photographs; failed inference stays retryable. */
(function(root){
const pending=i=>['pending_visual_analysis','inference_unavailable'].includes(i.analysis?.status);
function hasPending(r,key){return r.photos.some(p=>p.model!==key||!p.embedding)||r.inspections.some(i=>pending(i)&&i.assessment&&i.expected_location)}
async function process(record,records,{embed,vision,local,loop,modelKey,source,now=()=>new Date().toISOString()}){
 let changed=false,failed=0;
 const photos=[];
 for(const p of record.photos){
  if(p.model===modelKey&&p.embedding){photos.push(p);continue}
  try{const e=await embed(source(p));photos.push({...p,model:modelKey,embedding:Array.from(e.global),index_error:null,indexed_at:now()});changed=true}catch{photos.push(p);failed++;if(!changed)return {record,changed:false,failed}}
 }
 const updated={...record,photos,inspections:[...record.inspections]};
 const gallery=records.map(r=>r.id===record.id?updated:r);
 for(let j=0;j<updated.inspections.length;j++){
  const i=updated.inspections[j];if(!pending(i)||!i.assessment||!i.expected_location)continue;
  try{
   const e=await embed(source(i.photo));
   const ranked=local.rankObjects(Array.from(e.global),gallery,vision.cosine,modelKey,i.photo.sha256);
   const analysis={status:ranked.length?'unverified_candidates':'insufficient_reference_evidence',candidate:null,ranked,model:modelKey,query_sha256:i.photo.sha256,analyzed_at:now(),gallery_scope:'available_at_analysis_time'};
   const previous=j?updated.inspections[j-1].photo:photos[0];
   if(previous&&previous.sha256!==i.photo.sha256){const d=vision.changes(await embed(source(previous)),e);analysis.change={mean:d.mean,max:d.max,grid:d.grid,patch_distances:d.values,before_sha256:previous.sha256,after_sha256:i.photo.sha256}}
   else analysis.change_status='same_image_not_independent';
   const next={...i,analysis,assessment_before_visual:i.assessment_before_visual||i.assessment,visual_analyzed_at:analysis.analyzed_at};
   next.assessment=loop.assess({...updated,inspections:updated.inspections.slice(0,j)},next);
   if(i.forecast){next.forecast_before_visual=i.forecast;delete next.forecast}
   updated.inspections[j]=next;changed=true
  }catch{failed++;break}
 }
 return {record:changed?{...updated,version:record.version+1}:record,changed,failed}
}
const api={process,hasPending};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AutomaticVision=api;
})(typeof window!=='undefined'?window:globalThis);
