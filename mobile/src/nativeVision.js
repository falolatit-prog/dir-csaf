import * as FS from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import {File} from 'expo-file-system';
import jpeg from 'jpeg-js';
import {manipulateAsync,SaveFormat} from 'expo-image-manipulator';
const {tensorFromRGBA,validatedTokens}=require('./nativeVisionMath.cjs');
export const MODEL_KEY='Xenova/dinov2-small@c2bb04a51fab207c420665f1946016107bffc701:q8:native-bilinear-v1';
const SHA='3afdc8bc63b50558d6e5770f5b799bb82455c2311183a2de43803f343a29d917';
const URL='https://huggingface.co/Xenova/dinov2-small/resolve/c2bb04a51fab207c420665f1946016107bffc701/onnx/model_quantized.onnx';
const modelPath=()=>FS.documentDirectory+'dircsaf-dinov2-q8.onnx';
let sessionPromise=null,preparePromise=null,inferenceQueue=Promise.resolve();
export async function fileHash(uri){const data=await new File(uri).bytes();return Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,data)),x=>x.toString(16).padStart(2,'0')).join('')}
async function downloadModel(){
 const path=modelPath(),tmp=path+'.part';
 if((await FS.getInfoAsync(path)).exists&&await fileHash(path)===SHA)return path;
 await FS.deleteAsync(path,{idempotent:true});await FS.deleteAsync(tmp,{idempotent:true});
 try{const result=await FS.downloadAsync(URL,tmp);if(result.status!==200||await fileHash(tmp)!==SHA)throw Error('Model integrity verification failed');await FS.moveAsync({from:tmp,to:path});return path}finally{await FS.deleteAsync(tmp,{idempotent:true})}
}
export function prepareModel(){if(!preparePromise)preparePromise=downloadModel().catch(e=>{preparePromise=null;throw e});return preparePromise}
async function session(){
 if(!sessionPromise)sessionPromise=(async()=>{const path=await prepareModel();const ort=require('onnxruntime-react-native');const model=await ort.InferenceSession.create(path,{executionProviders:['cpu']});if(!model.inputNames.includes('pixel_values')||!model.outputNames.includes('last_hidden_state'))throw Error('Unexpected ONNX input/output');return {ort,model}})().catch(e=>{sessionPromise=null;throw e});
 return sessionPromise
}
async function runEmbedding(uri){
 const {ort,model}=await session();
 let input=uri,converted=null;
 try{if(/\.(png|webp)$/i.test(uri)){converted=await manipulateAsync(uri,[],{compress:.95,format:SaveFormat.JPEG});input=converted.uri}
 const pixels=jpeg.decode(await new File(input).bytes(),{useTArray:true,maxResolutionInMP:24,maxMemoryUsageInMB:200});
 const output=await model.run({pixel_values:new ort.Tensor('float32',tensorFromRGBA(pixels),[1,3,224,224])});
 return validatedTokens(output.last_hidden_state)
 }finally{if(converted)await FS.deleteAsync(converted.uri,{idempotent:true})}
}

export function embed(uri){const job=inferenceQueue.then(()=>runEmbedding(uri));inferenceQueue=job.catch(()=>{});return job}
