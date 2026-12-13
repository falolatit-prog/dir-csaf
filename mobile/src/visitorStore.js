import * as FS from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import {manipulateAsync,SaveFormat} from 'expo-image-manipulator';
import {fileHash} from './nativeVision';
const {createApi}=require('./accountApi.cjs');
const api=createApi();
const limit=450000;
export function createVisitorStore(account,onExpired){
 const dir=FS.cacheDirectory+'museolens-visitor-'+account.id+'/';
 let closed=false;let records=new Map();
 const assertOpen=()=>{if(closed)throw Error('Visitor access ended')};
 async function call(action,payload={}){
  assertOpen();try{const value=await api.collection(account,action,payload);assertOpen();return value}
  catch(e){if(e.status===401&&!closed){closed=true;onExpired?.()}throw e}
 }
 async function cachedPhoto(meta){
  if(!/^[a-f0-9]{64}$/.test(meta.sha256))throw Error('Invalid photo checksum');
  await FS.makeDirectoryAsync(dir,{intermediates:true});assertOpen();
  for(const ext of ['jpg','png','webp']){const uri=dir+meta.sha256+'.'+ext;if((await FS.getInfoAsync(uri)).exists&&await fileHash(uri)===meta.sha256)return {...meta,uri}}
  const result=await call('photo_get',{hash:meta.sha256});
  const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[result.mime];if(!ext)throw Error('Unsupported saved image');
  const uri=dir+meta.sha256+'.'+ext,tmp=dir+Crypto.randomUUID()+'.part';
  try{await FS.writeAsStringAsync(tmp,result.data,{encoding:FS.EncodingType.Base64});if(await fileHash(tmp)!==meta.sha256)throw Error('Photograph checksum mismatch');assertOpen();await FS.deleteAsync(uri,{idempotent:true});await FS.moveAsync({from:tmp,to:uri});assertOpen();return {...meta,uri}}
  finally{await FS.deleteAsync(tmp,{idempotent:true})}
 }
 async function persistPhoto(uri){
  assertOpen();await FS.makeDirectoryAsync(dir,{intermediates:true});
  let processed;
  for(const [width,compress] of [[1200,.82],[900,.68],[640,.5],[420,.4]]){
   processed=await manipulateAsync(uri,[{resize:{width}}],{compress,format:SaveFormat.JPEG});const info=await FS.getInfoAsync(processed.uri);if(info.exists&&info.size<=limit)break;await FS.deleteAsync(processed.uri,{idempotent:true});processed=null
  }
  if(!processed)throw Error('Photograph exceeds visitor storage limit');
  const hash=await fileHash(processed.uri),path=dir+Crypto.randomUUID()+'.jpg';
  try{assertOpen();await FS.copyAsync({from:processed.uri,to:path});return {uri:path,sha256:hash,captured_at:new Date().toISOString(),model:null,embedding:null}}
  finally{await FS.deleteAsync(processed.uri,{idempotent:true})}
 }
 async function encodePhoto(p){
  const {uri,blob,base64,...meta}=p;
  if(!uri||await fileHash(uri)!==p.sha256)throw Error('Photograph checksum mismatch');
  const data=await FS.readAsStringAsync(uri,{encoding:FS.EncodingType.Base64});
  if(data.length>600000)throw Error('Photograph exceeds visitor storage limit');
  const mime=uri.endsWith('.png')?'image/png':uri.endsWith('.webp')?'image/webp':'image/jpeg';
  await call('photo_put',{hash:p.sha256,mime,data});return meta
 }
 async function transform(record,photo){
  const photos=await Promise.all(record.photos.map(photo));const inspections=[];
  for(const i of record.inspections)inspections.push({...i,photo:await photo(i.photo)});
  return {...record,photos,inspections}
 }
 async function list(){
  const result=await call('list'),next=new Map();
  for(const item of result.objects){const old=records.get(item.id);next.set(item.id,old?.version===item.version?old:await transform((await call('get',{id:item.id})).record,cachedPhoto))}
  assertOpen();records=next;return [...records.values()]
 }
 async function save(record,expected=null){
  assertOpen();const encoded=await transform(record,encodePhoto);
  await call('save',{record:encoded,expected_version:expected});records.set(record.id,record)
 }
 async function exportRecords(){
  const data=await list();const encoded=[];
  for(const r of data){encoded.push(await transform(r,async p=>{const {uri,...meta}=p;return {...meta,data_url:'data:'+(uri.endsWith('.png')?'image/png':uri.endsWith('.webp')?'image/webp':'image/jpeg')+';base64,'+await FS.readAsStringAsync(uri,{encoding:FS.EncodingType.Base64})}}))}
  const path=FS.cacheDirectory+'museolens-export-'+Crypto.randomUUID()+'.json';
  await FS.writeAsStringAsync(path,JSON.stringify({schema_version:1,records:encoded,exported_at:new Date().toISOString()}));return path
 }
 async function close(){closed=true;records.clear();await FS.deleteAsync(dir,{idempotent:true})}
 return {list,save,persistPhoto,exportRecords,close,workspaces:async()=>[{id:'personal',institution:'Visitor workspace',collection:'My collection'}],activeWorkspace:async()=>'personal',selectWorkspace:async id=>{if(id!=='personal')throw Error('Unknown collection')}};
}
