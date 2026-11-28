/* Local collection records. Images and embeddings remain on this browser origin. */
(function(root){
function required(v,label,max=250){if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw Error(label+' required (maximum '+max+' characters)');return v.trim()}
function tags(s){return [...new Set(String(s||'').split(',').map(t=>t.trim()).filter(Boolean))].slice(0,30).map(t=>t.slice(0,80))}
function registration(p,photos){
 const id=required(p.id,'Accession number',128);
 if(!Array.isArray(photos)||!photos.length||photos.length>5)throw Error('Provide one to five reference photographs');
 if(new Set(photos.map(x=>x.sha256)).size!==photos.length)throw Error('Reference photographs must be distinct');
 return {id,title:required(p.title,'Object name'),material:required(p.material,'Material'),location:required(p.location,'Catalog location'),condition:required(p.condition,'Condition'),tags:tags(p.tags),operator:required(p.operator,'Staff identifier'),photos,inspections:[],created_at:new Date().toISOString(),version:1}
}
function addInspection(record,p,photo,analysis){
 const location=required(p.location,'Observed location'),operator=required(p.operator,'Staff identifier'),condition=required(p.condition,'Observed condition');
 if(!photo?.sha256)throw Error('Inspection photograph required');
 const findings=[];
 const expected=(record.movements||[]).at(-1)?.to||record.location;
 if(expected.trim().toLowerCase()!==location.toLowerCase())findings.push({kind:'location_discrepancy',catalog:expected,observed:location});
 const prior=record.inspections.at(-1)?.condition||record.condition;
 if(condition!=='unknown'&&prior!=='unknown'&&condition!==prior)findings.push({kind:'condition_record_changed',registered:prior,observed:condition});
 if(analysis?.status==='candidate_for_review'&&analysis.candidate!==record.id)findings.push({kind:'visual_candidate_disagreement',candidate:analysis.candidate});
 if(!analysis||analysis.status!=='candidate_for_review')findings.push({kind:'visual_identity_review_required'});
 const actions=[];
 if(condition==='critical'||condition==='poor')actions.push('Request conservator review of the recorded condition.');
 if(findings.some(f=>f.kind==='location_discrepancy'))actions.push('Reconcile observed location with authorized movement evidence.');
 if(findings.some(f=>f.kind==='condition_record_changed'))actions.push('Review condition changes and photographic evidence.');
 if(analysis?.change)actions.push('Review learned visual differences under matched capture conditions.');
 if(findings.some(f=>f.kind.startsWith('visual_')))actions.push('Verify the accession label and supporting records.');
 if(!actions.length)actions.push('Continue scheduled inspections.');
 const inspection={id:p.inspection_id,location,operator,condition,notes:String(p.notes||'').slice(0,2000),photo,analysis:analysis||null,findings,actions,created_at:new Date().toISOString()};
 return {...record,version:record.version+1,inspections:[...record.inspections,inspection]}
}
function rankObjects(query,records,cosine,modelKey,excludeHash){
 const rows=[];
 for(const r of records){let best=null;for(const p of r.photos){if(p.model!==modelKey||!p.embedding||p.sha256===excludeHash)continue;const similarity=cosine(query,p.embedding);if(!best||similarity>best.similarity)best={id:r.id,title:r.title,similarity,photo_sha256:p.sha256}}if(best)rows.push(best)}
 return rows.sort((a,b)=>b.similarity-a.similarity||a.id.localeCompare(b.id))
}
function open(){return new Promise((resolve,reject)=>{const q=indexedDB.open('dircsaf-local-collection',1);q.onupgradeneeded=()=>q.result.createObjectStore('objects',{keyPath:'id'});q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);q.onblocked=()=>reject(Error('Close other collection tabs and reload'))})}
async function list(){const db=await open();try{return await new Promise((resolve,reject)=>{const q=db.transaction('objects').objectStore('objects').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}finally{db.close()}}
async function save(record,expectedVersion=null){const db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('objects','readwrite'),store=tx.objectStore('objects');let problem;tx.oncomplete=resolve;tx.onabort=()=>reject(problem||tx.error||Error('Write aborted'));tx.onerror=()=>{};const q=store.get(record.id);q.onsuccess=()=>{const old=q.result;if(expectedVersion===null?Boolean(old):!old||old.version!==expectedVersion){problem=Error('Accession already exists or record changed; reload before editing');tx.abort();return}store.put(record)}})}finally{db.close()}}
const api={registration,addInspection,rankObjects,tags,list,save};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.LocalCollection=api
})(typeof window!=='undefined'?window:globalThis);
