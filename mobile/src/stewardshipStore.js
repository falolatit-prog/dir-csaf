import * as SQLite from 'expo-sqlite';
import * as FS from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import {fileHash} from './nativeVision';
let promise;
async function db(){if(!promise)promise=(async()=>{const d=await SQLite.openDatabaseAsync('dircsaf-local.db');await d.execAsync('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS stewardship_objects (id TEXT PRIMARY KEY,version INTEGER NOT NULL,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS stewardship_meta (key TEXT PRIMARY KEY,value TEXT NOT NULL);');return d})().catch(e=>{promise=null;throw e});return promise}
export async function list(){const d=await db();return (await d.getAllAsync('SELECT body FROM stewardship_objects ORDER BY id')).map(r=>JSON.parse(r.body))}
export async function save(record,expected=null){const d=await db(),body=JSON.stringify(record);if(expected===null){await d.runAsync('INSERT INTO stewardship_objects VALUES(?,?,?)',record.id,record.version,body);return}
 const r=await d.runAsync('UPDATE stewardship_objects SET version=?,body=? WHERE id=? AND version=?',record.version,body,record.id,expected);if(r.changes!==1)throw Error('Record changed; reload before saving')}
export async function persistPhoto(uri){const dir=FS.documentDirectory+'stewardship-photos/';await FS.makeDirectoryAsync(dir,{intermediates:true});const path=dir+Crypto.randomUUID()+'.jpg';await FS.copyAsync({from:uri,to:path});try{return {uri:path,sha256:await fileHash(path),captured_at:new Date().toISOString(),model:null,embedding:null}}catch(e){await FS.deleteAsync(path,{idempotent:true});throw e}}
export async function exportRecords(){const records=await list();for(const r of records){for(const p of [...r.photos,...r.inspections.map(i=>i.photo)])p.base64=await FS.readAsStringAsync(p.uri,{encoding:FS.EncodingType.Base64})}const path=FS.cacheDirectory+'dircsaf-'+Crypto.randomUUID()+'.json';await FS.writeAsStringAsync(path,JSON.stringify({schema_version:2,records,exported_at:new Date().toISOString()}));return path}
export async function importLegacy(){
 const d=await db(),table=await d.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='local_objects'");
 if(!table)return 0;
 const old=await d.getAllAsync('SELECT * FROM local_objects'),observations=await d.getAllAsync('SELECT * FROM local_inspections ORDER BY created_at,id');let count=0;
 for(const o of old){
  if(await d.getFirstAsync('SELECT id FROM stewardship_objects WHERE id=?',o.id))continue;
  const photo=async(uri,stamp)=>({uri,sha256:await fileHash(uri),captured_at:stamp,embedding:null,model:null});
  const photos=[await photo(o.photo_uri,o.created_at)],inspections=[];
  for(const i of observations.filter(x=>x.object_id===o.id))inspections.push({id:i.id,location:i.location,condition:i.condition,operator:i.operator,notes:i.notes,photo:await photo(i.photo_uri,i.created_at),created_at:i.created_at,analysis:{status:'legacy_not_analyzed'},findings:[],actions:[],legacy_findings:JSON.parse(i.findings)});
  await save({id:o.id,title:o.title,material:o.material,location:o.location,condition:o.condition,operator:o.operator,tags:String(o.tags||'').split(',').map(x=>x.trim()).filter(Boolean),photos,inspections,version:1,created_at:o.created_at,legacy_import:true});count++
 }return count
}
