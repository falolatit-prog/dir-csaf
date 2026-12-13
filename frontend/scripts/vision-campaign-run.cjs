/* Actual browser inference; results persisted incrementally. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{chromium}=require('playwright');
const {get,sha,order}=require('./vision-campaign-data.cjs'),metrics=require('./vision-campaign-metrics.cjs');
const root=path.resolve(__dirname,'../public'),out=process.argv[2]||'vision-results',mode=process.argv[3]||'vit-gpt2';
const manifest=JSON.parse(fs.readFileSync(path.join(out,'manifest.json')));
const file=path.join(out,mode+'-rows.jsonl'),append=r=>fs.appendFileSync(file,JSON.stringify(r)+'\n');
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><script src="/learned-vision.js"></script><script src="/photo-description.js"></script>');return}const f=path.join(root,req.url.split('?')[0]);if(!['/learned-vision.js','/photo-description.js'].includes(req.url)){res.statusCode=404;res.end();return}res.setHeader('Content-Type','text/javascript');res.end(fs.readFileSync(f))});
async function image(url){const b=await get(url,10000000);const type=b[0]===255&&b[1]===216?'image/jpeg':b[0]===137&&b[1]===80?'image/png':null;if(!type)throw Error('Unexpected image encoding');return {base64:b.toString('base64'),type,sha256:sha(b)}}
async function init(page,model){
 const id=model==='florence'?'onnx-community/Florence-2-base-ft':'Xenova/vit-gpt2-image-captioning';
 const meta=JSON.parse(await get('https://huggingface.co/api/models/'+id));if(!/^[a-f0-9]{40}$/.test(meta.sha))throw Error('Missing model revision');
 await page.evaluate(async({id,revision,model})=>{const lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');lib.env.allowLocalModels=false;lib.env.backends.onnx.wasm.numThreads=2;
 if(model==='florence'){const encoder=await lib.Florence2ForConditionalGeneration.from_pretrained(id,{revision,device:'wasm',dtype:'q8'}),processor=await lib.AutoProcessor.from_pretrained(id,{revision});
 window.caption=async url=>{const im=await lib.load_image(url),task='<CAPTION>',inputs=await processor(im,processor.construct_prompts(task));const generated=await encoder.generate({...inputs,max_new_tokens:40,num_beams:3});const decoded=processor.batch_decode(generated,{skip_special_tokens:false})[0];return processor.post_process_generation(decoded,task,im.size)[task]};}
 else{const pipeline=await lib.pipeline('image-to-text',id,{revision,device:'wasm',dtype:'q8'});window.caption=async url=>(await pipeline(url,{max_new_tokens:40,num_beams:3}))[0].generated_text}
 },{id,revision:meta.sha,model});return {id,revision:meta.sha}
}
async function browserImage(page,data,kind){return page.evaluate(async({data,kind})=>{const b=new Blob([Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0))],{type:data.type});if(kind==='caption'){const url=URL.createObjectURL(b);try{const description=await window.caption(url);if(typeof description!=='string'||!description.trim())throw Error('Empty caption');return {description,tags:PhotoDescription.tags(description)}}finally{URL.revokeObjectURL(url)}}const e=await LearnedVision.embed(b),bitmap=await createImageBitmap(b);try{const c=document.createElement('canvas');c.width=c.height=8;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,8,8);const s=Math.min(8/bitmap.width,8/bitmap.height);ctx.drawImage(bitmap,(8-bitmap.width*s)/2,(8-bitmap.height*s)/2,bitmap.width*s,bitmap.height*s);const rgb=Array.from(ctx.getImageData(0,0,8,8).data).filter((_,i)=>i%4!==3).map(v=>v/255);return {dino:Array.from(e.global),rgb}}finally{bitmap.close()}},{data,kind})}
async function captions(page){const model=await init(page,mode);const totals={};const seen=new Set();for(const row of manifest.rows){const t=Date.now();try{const data=await image(row.url);if(seen.has(data.sha256))throw Error('Duplicate image bytes');seen.add(data.sha256);const result=await browserImage(page,data,'caption');const lexical=metrics.lexical(result.tags,row.labels);append({id:row.id,group:row.group,labelKind:row.labelKind,sha256:data.sha256,source:row.source,labels:row.labels,model,...result,lexical,ms:Date.now()-t});console.log(mode,row.id,result.description)}catch(e){append({id:row.id,group:row.group,error:e.message,ms:Date.now()-t});console.log('FAILED',row.id,e.message)}}
 const rows=fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
 for(const g of [...new Set(manifest.rows.map(r=>r.group))]){const all=rows.filter(r=>r.group===g),ok=all.filter(r=>!r.error),generated=ok.reduce((n,r)=>n+r.lexical.generated,0),supported=ok.reduce((n,r)=>n+r.lexical.supported,0);totals[g]={attempted:all.length,processed:ok.length,generated,supported,lexical_agreement:generated?supported/generated:null,mean_ms:ok.length?ok.reduce((n,r)=>n+r.ms,0)/ok.length:null}}
 fs.writeFileSync(path.join(out,mode+'-summary.json'),JSON.stringify({model,totals,limitations:'Lexical agreement only; human captions and catalog metadata are incomplete. No unsupported-claim or tag precision target is certified without independent review.'},null,2));console.log(JSON.stringify(totals))
}
async function retrieve(page){
 const existing=require('../public/collections.json').records, refs=[],queries=[],seen=new Set(),failures=[];
 const model=await page.evaluate(()=>({id:LearnedVision.MODEL,revision:LearnedVision.REVISION,library:LearnedVision.VERSION}));
 async function vec(id,url){const data=await image(url);if(seen.has(data.sha256))throw Error('Duplicate image bytes');const v=await browserImage(page,data,'embed');seen.add(data.sha256);return {id,url,sha256:data.sha256,...v}}
 // Independent published views from Met object records. Separate objects for calibration and evaluation.
 let ids=[];try{const q=new URL('https://collectionapi.metmuseum.org/public/collection/v1.1/search');q.searchParams.set('q','vase');q.searchParams.set('hasImages','true');q.searchParams.set('limit','200');const r=JSON.parse(await get(q));ids=(r.objectIDs||r.data?.map(x=>x.objectID)||[]).map(Number).filter(Number.isFinite)}catch(e){failures.push({stage:'met_search',error:e.message})}
 ids=[...new Set([...existing.filter(r=>r.id.startsWith('MET-')).map(r=>Number(r.id.slice(4))),...ids])].sort((a,b)=>order({id:a},{id:b})).slice(0,180);
 let pairs=0;
 for(const n of ids){if(pairs>=100)break;const id='MET-'+n;try{const meta=JSON.parse(await get('https://collectionapi.metmuseum.org/public/collection/v1/objects/'+n));if(meta.isPublicDomain!==true||!meta.primaryImageSmall||!meta.additionalImages?.length)continue;
 const primary=await vec(id,meta.primaryImageSmall);let alt;for(const url of meta.additionalImages.slice(0,2)){try{alt=await vec(id,url);break}catch(e){failures.push({id,stage:'alternate',error:e.message})}}
 if(!alt)continue;
 const bucket=pairs%4;const known=bucket<2,split=bucket%2===0?'calibration':'evaluation';if(known)refs.push(primary);queries.push({...alt,known,split});pairs++;console.log('Met pair',id,known,split)
 }catch(e){failures.push({id,stage:'met_pair',error:e.message})}}
 // Expand gallery with independent institution metadata, never with COCO unknown queries.
 const candidates=manifest.rows.filter(r=>r.record);for(const r of candidates){try{refs.push(await vec(r.id,r.url))}catch(e){failures.push({id:r.id,stage:'index',error:e.message})}}
 const indexed=refs.map(r=>({id:r.id,url:r.url,sha256:r.sha256,embedding:r.dino}));
 fs.writeFileSync(path.join(out,'candidate-index.json'),JSON.stringify({model,records:indexed}));
 // Also test unrelated photographs absent from the gallery; fixed split by sorted order.
 const negative=manifest.rows.filter(r=>r.labelKind==='human_captions');for(const [i,r] of negative.entries()){try{queries.push({...await vec(r.id,r.url),known:false,split:i%2?'evaluation':'calibration'})}catch(e){failures.push({id:r.id,stage:'unknown',error:e.message})}}
 const result={model,reference_count:refs.length,met_pairs:pairs,failures,methods:{}};
 for(const key of ['dino','rgb']){const gallery=refs.map(r=>({id:r.id,vector:r[key]}));const scored=queries.map(q=>{const rank=metrics.rank(q[key],gallery);return {id:q.id,source:q.url,sha256:q.sha256,known:q.known,split:q.split,top:rank[0]?.score,correct:rank[0]?.id===q.id,top5:rank.slice(0,5).some(x=>x.id===q.id),rank:rank.slice(0,5)}}).filter(r=>Number.isFinite(r.top));
 const calibration=scored.filter(r=>r.split==='calibration'),evaluation=scored.filter(r=>r.split==='evaluation'),gate=metrics.fit(calibration);result.methods[key]={gate,calibration:metrics.report(calibration,gate?.threshold),evaluation:metrics.report(evaluation,gate?.threshold),rows:scored}}
 result.status=pairs>=100&&refs.length>=300?'coverage_target_met':'insufficient_coverage';result.scope='Alternate published image retrieval, not physical object identity. Unknown rejection thresholds fit only on calibration identities. Report Met alternate-view and COCO negatives separately in per-query rows.';
 fs.writeFileSync(path.join(out,'retrieval-summary.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,refs:refs.length,pairs,metrics:Object.fromEntries(Object.entries(result.methods).map(([k,v])=>[k,v.evaluation]))}))
}
(async()=>{let browser;try{fs.mkdirSync(out,{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true});const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.LearnedVision&&window.PhotoDescription);if(mode==='retrieval')await retrieve(page);else await captions(page)}finally{await browser?.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1});
