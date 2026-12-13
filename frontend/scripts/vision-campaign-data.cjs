/* Public source sampling, deterministic, no model-dependent selection. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const order=(a,b)=>sha('museolens-v1:'+a.id).localeCompare(sha('museolens-v1:'+b.id));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(url,limit=25000000){
 for(let i=0;i<3;i++){try{const r=await fetch(url,{signal:AbortSignal.timeout(40000),headers:{'User-Agent':'Museolens-Validation/1.0 (public collection evaluation)'}});
 if(!r.ok)throw Error('HTTP '+r.status+' '+url);const b=Buffer.from(await r.arrayBuffer());if(b.length>limit)throw Error('Response exceeds bound');return b}catch(e){if(i===2)throw e;await sleep(1200*(i+1))}}
}
const json=async url=>JSON.parse((await get(url)).toString('utf8'));
const aicBase='https://api.artic.edu/api/v1/artworks/search';
async function aic(group,types,count,used){
 const rows=[];
 for(const type of types){
  if(rows.length>=count)break;
  for(let page=1;page<=5&&rows.length<count;page++){
   const q=new URL(aicBase);q.searchParams.set('query',JSON.stringify({bool:{must:[{term:{is_public_domain:true}},{match_phrase:{artwork_type_title:type}},{exists:{field:'image_id'}}]}}));
   q.searchParams.set('fields','id,title,artwork_type_title,medium_display,date_display,main_reference_number,image_id,is_public_domain,artist_display');q.searchParams.set('limit','100');q.searchParams.set('page',String(page));
   const result=await json(q);await sleep(1100);
   if(!Array.isArray(result.data))throw Error('Invalid AIC response');
   for(const r of result.data.map(r=>({...r,id:'AIC-'+r.id})).sort(order)){
    if(rows.length>=count)break;if(used.has(r.id)||r.is_public_domain!==true||!r.image_id||!r.title||!r.artwork_type_title)continue;
    used.add(r.id);const number=r.id.slice(4),url='https://www.artic.edu/iiif/2/'+r.image_id+'/full/843,/0/default.jpg';
    rows.push({id:r.id,group,url,source:'https://www.artic.edu/artworks/'+number,rights:'CC0',labelKind:'institutional_metadata',labels:[r.title,r.artwork_type_title,r.medium_display||''],record:{id:r.id,title:r.title,reference:r.main_reference_number||number,material:r.medium_display||'',date:r.date_display||'',institution:'Art Institute of Chicago',source:'https://www.artic.edu/artworks/'+number,rights:'CC0 public-domain image',api:'https://api.artic.edu/api/v1/artworks/'+number,image_url:url,image_credit:'Art Institute of Chicago',record_scope:'public_catalog_snapshot',conservation_history:[]}});
   }
   if(page>=result.pagination?.total_pages||!result.data.length)break;
  }
 }
 return rows
}
async function coco(count){
 // Public copy of the original COCO validation caption annotations, content hash recorded.
 const url='https://huggingface.co/datasets/merve/coco/resolve/main/annotations/captions_val2017.json';
 const raw=await get(url),d=JSON.parse(raw),caps=new Map();
 for(const r of d.annotations){if(!caps.has(r.image_id))caps.set(r.image_id,[]);caps.get(r.image_id).push(r.caption)}
 const rows=d.images.map(r=>({id:'COCO-'+r.id,group:'everyday',url:'https://images.cocodataset.org/val2017/'+r.file_name,source:r.flickr_url||r.coco_url,rights:'COCO source image license '+r.license,labelKind:'human_captions',labels:caps.get(r.id)||[] })).filter(r=>r.labels.length>=5).sort(order);
 const architecture=rows.filter(r=>r.labels.filter(t=>/\b(building|buildings|church|cathedral|tower|architecture|archway|bridge|building interior|hallway)\b/i.test(t)).length>=2).slice(0,count).map(r=>({...r,group:'architecture'}));
 const excluded=new Set(architecture.map(r=>r.id));
 return {rows:[...architecture,...rows.filter(r=>!excluded.has(r.id)&&!r.labels.some(t=>/\b(building|church|cathedral|tower|architecture|archway|bridge|hallway)\b/i.test(t))).slice(0,count)],annotation_sha256:sha(raw),source:url}
}
async function prepare(out,count=100){
 const used=new Set(),rows=[],failures=[];
 for(const [group,types] of [['paintings',['Painting']],['artifacts',['Ceramics','Sculpture','Vessel','Metalwork','Textile','Glass','Furniture']],['archives',['Manuscript','Book','Print','Document','Photograph','Drawing']]]){
  try{rows.push(...await aic(group,types,count,used))}catch(e){failures.push({group,error:e.message})}
 }
 let annotations;try{annotations=await coco(count);rows.push(...annotations.rows)}catch(e){failures.push({group:'COCO',error:e.message})}
 const manifest={protocol:'museolens-vision-v1',requested_per_group:count,rows,failures,annotation_source:annotations?.source,annotation_sha256:annotations?.annotation_sha256,notes:'Archives is a paper/print/photo proxy cohort, not a validated archival institution dataset. Architecture is a caption-keyword-selected COCO subset. Catalog metadata is not exhaustive visual annotation.'};
 fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));fs.writeFileSync(path.join(out,'catalog-candidates.json'),JSON.stringify({records:rows.filter(r=>r.record).map(r=>r.record)},null,2));return manifest
}
module.exports={prepare,get,sha,order};
if(require.main===module)prepare(process.argv[2]||'vision-results',Number(process.argv[3]||100)).then(x=>console.log('Selected groups:',Object.fromEntries([...new Set(x.rows.map(r=>r.group))].map(g=>[g,x.rows.filter(r=>r.group===g).length])), 'failures',x.failures)).catch(e=>{console.error(e);process.exitCode=1});
