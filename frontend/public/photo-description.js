/* Browser-only open vocabulary image captioning. Never fabricates fallback tags. */
(function(root){
'use strict';
const MODEL='Xenova/vit-gpt2-image-captioning';
const stop=new Set('a an the and or in on of with to at is are was were be being by for from this that it its there some two three one very next near over under has have as into out up down photo photograph image picture showing shows sitting standing laying lying resting placed looking seen close view'.split(' '));
function tags(text){return [...new Set(String(text||'').toLowerCase().match(/[a-z][a-z-]{2,}/g)||[])].filter(w=>!stop.has(w)).slice(0,8)}
let pending;
async function describe(blob,onProgress){
 if(!blob||!['image/jpeg','image/png','image/webp'].includes(blob.type)||blob.size>10000000)throw Error('Choose a JPEG, PNG or WebP under 10 MB.');
 if(!pending)pending=(async()=>{const lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');lib.env.allowLocalModels=false;lib.env.backends.onnx.wasm.numThreads=1;return lib.pipeline('image-to-text',MODEL,{device:'wasm',dtype:'q8',progress_callback:onProgress})})().catch(e=>{pending=null;throw e});
 const model=await pending,bitmap=await createImageBitmap(blob);try{
 if(bitmap.width*bitmap.height>24000000)throw Error('Image dimensions too large.');
 const c=document.createElement('canvas');const scale=Math.min(1,768/Math.max(bitmap.width,bitmap.height));c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height);
 const framed=await new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('Image conversion failed')),'image/jpeg',.9));const url=URL.createObjectURL(framed);
 try{const output=await model(url,{max_new_tokens:40,num_beams:3});const text=String(output?.[0]?.generated_text||'').trim();if(!text)throw Error('The model did not produce a description.');return {description:text,tags:tags(text),model:MODEL}}finally{URL.revokeObjectURL(url)}
 }finally{bitmap.close()}
}
const api={MODEL,tags,describe};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PhotoDescription=api;
})(typeof window!=='undefined'?window:globalThis);
