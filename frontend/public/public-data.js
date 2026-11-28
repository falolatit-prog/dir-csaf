/* Public reference records are not institution-authorized operational inventory. */
(function(root){
function analyze(records){
 const objects=records.map(r=>({...r,expected_location:r.expected_location||'Not independently verified',condition:r.condition||'Not assessed'}));
 const gaps=records.map(r=>({id:'REVIEW-'+r.id,object_id:r.id,reason:'Field reconciliation requires institutional location and observation records',status:'evidence_required',source:r.source}));
 const actions=records.map(r=>({object_id:r.id,title:r.conservation_history?.length?'Review historical treatment against current condition evidence':'Obtain current condition and preservation evidence',priority:r.conservation_history?.length?'documented_history_review':'evidence_collection',status:'recommended_review',source:r.conservation_history?.[0]?.source||r.source}));
 const audit=records.map(r=>({event_type:'Public catalog source recorded',entity_id:r.id,actor:r.institution,created_at:r.source_reviewed,source:r.source}));
 return {objects,cases:[],actions:[],audit,gaps,recommendations:actions.sort((a,b)=>Number(b.priority==='documented_history_review')-Number(a.priority==='documented_history_review')),history:records.flatMap(r=>(r.conservation_history||[]).map(h=>({...h,object_id:r.id,title:r.title}))),institutions:new Set(records.map(r=>r.institution)).size};
}
function compare(a,b){
 if(!a||!b)return {status:'insufficient_evidence',reason:'Select two source records.'};
 if(a.id===b.id)return {status:'same_reference',reason:'Same catalog identifier; physical identity has not been verified.'};
 const sameTitle=a.title.toLowerCase().trim()===b.title.toLowerCase().trim();
 return {status:'distinct_catalog_records',reason:sameTitle?'Titles match but source record identifiers differ. Do not merge without evidence.':'Different catalog identifiers. Similar subject matter does not establish identity.',source_a:a.source,source_b:b.source};
}
const api={analyze,compare};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PublicCollections=api;
})(typeof window!=='undefined'?window:globalThis);
