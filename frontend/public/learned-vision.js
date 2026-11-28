/* Learned visual representations. No RGB fallback on inference failure. */
(function(root){
const MODEL='Xenova/dinov2-small', REVISION='c2bb04a51fab207c420665f1946016107bffc701';
const VERSION='3.7.2', SIDE=224, GRID=16, DIM=384;
let pipelinePromise;
function cosine(a,b){
 if(a.length!==b.length||!a.length)throw Error('Incompatible vectors');
 let dot=0,aa=0,bb=0;
 for(let i=0;i<a.length;i++){if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))throw Error('Invalid embedding');dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i]}
 if(!aa||!bb)throw Error('Zero embedding');
 return Math.max(-1,Math.min(1,dot/Math.sqrt(aa*bb)))
}
function tokens(t){
 if(t.dims.length!==3||t.dims[0]!==1||t.dims[1]!==257||t.dims[2]!==DIM||t.data.length!==257*DIM)throw Error('Unexpected DINOv2 token shape');
 return {global:t.data.slice(0,DIM),patches:t.data.slice(DIM),grid:GRID,dim:DIM}
}
function changes(a,b){
 if(a.grid!==GRID||b.grid!==GRID||a.dim!==DIM||b.dim!==DIM||a.patches.length!==GRID*GRID*DIM||b.patches.length!==GRID*GRID*DIM)throw Error('Incompatible patch grids');
 const values=[];
 for(let p=0;p<GRID*GRID;p++)values.push(1-cosine(a.patches.subarray(p*DIM,(p+1)*DIM),b.patches.subarray(p*DIM,(p+1)*DIM)));
 return {values,grid:GRID,mean:values.reduce((s,v)=>s+v,0)/values.length,max:Math.max(...values),globalSimilarity:cosine(a.global,b.global)}
}
function rank(query,refs){return refs.map(r=>({record:r.record,similarity:cosine(query.global,r.embedding.global)})).sort((a,b)=>b.similarity-a.similarity||a.record.id.localeCompare(b.record.id))}
async function getPipeline(onProgress){
 if(!pipelinePromise)pipelinePromise=(async()=>{
  const lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');
  lib.env.allowLocalModels=false;
  lib.env.backends.onnx.wasm.numThreads=1;
  return lib.pipeline('image-feature-extraction',MODEL,{revision:REVISION,device:'wasm',dtype:'q8',progress_callback:onProgress})
 })().catch(e=>{pipelinePromise=null;throw e});
 return pipelinePromise
}
async function embed(blob,onProgress){
 const model=await getPipeline(onProgress),bitmap=await createImageBitmap(blob);
 try{
  if(bitmap.width*bitmap.height>24000000)throw Error('Image dimensions too large');
  // Identical aspect-preserving square frame for model input and heatmap.
  const canvas=document.createElement('canvas');canvas.width=SIDE;canvas.height=SIDE;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,SIDE,SIDE);
  const scale=Math.min(SIDE/bitmap.width,SIDE/bitmap.height);
  ctx.drawImage(bitmap,(SIDE-bitmap.width*scale)/2,(SIDE-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);
  const framed=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Image conversion failed')),'image/png'));
  const url=URL.createObjectURL(framed);
  try{const tensor=await model(url,{pooling:'none',normalize:false});const display=document.createElement('canvas');display.width=SIDE;display.height=SIDE;display.getContext('2d').drawImage(canvas,14,14,196,196,0,0,224,224);const crop=await new Promise((resolve,reject)=>display.toBlob(b=>b?resolve(b):reject(Error('Image conversion failed')),'image/png'));return {...tokens(tensor),frame:crop}}finally{URL.revokeObjectURL(url)}
 }finally{bitmap.close()}
}
const api={MODEL,REVISION,VERSION,cosine,tokens,changes,rank,embed};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.LearnedVision=api;
})(typeof window!=='undefined'?window:globalThis);
