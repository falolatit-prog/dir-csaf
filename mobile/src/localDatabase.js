import * as SQLite from 'expo-sqlite';
let pending;
async function database(){
 if(!pending)pending=(async()=>{const db=await SQLite.openDatabaseAsync('dircsaf-local.db');await db.execAsync('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS local_objects (id TEXT PRIMARY KEY, title TEXT NOT NULL, material TEXT NOT NULL, location TEXT NOT NULL, condition TEXT NOT NULL, tags TEXT NOT NULL, operator TEXT NOT NULL, photo_uri TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS local_inspections (id TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES local_objects(id), location TEXT NOT NULL, condition TEXT NOT NULL, operator TEXT NOT NULL, notes TEXT NOT NULL, photo_uri TEXT NOT NULL, findings TEXT NOT NULL, created_at TEXT NOT NULL);');await db.execAsync('PRAGMA foreign_keys=ON');return db})().catch(e=>{pending=null;throw e});
 return pending
}
function required(v){if(typeof v!=='string'||!v.trim())throw Error('Complete the required fields');return v.trim()}
export async function register(p){const db=await database();await db.runAsync('INSERT INTO local_objects VALUES (?,?,?,?,?,?,?,?,?)',required(p.id),required(p.title),required(p.material),required(p.location),required(p.condition),p.tags||'',required(p.operator),required(p.photo_uri),new Date().toISOString())}
export async function inspect(p){const db=await database();const id=required(p.object_id);const r=await db.getFirstAsync('SELECT * FROM local_objects WHERE id=?',id);if(!r)throw Error('Register this accession first');const previous=await db.getFirstAsync('SELECT condition FROM local_inspections WHERE object_id=? ORDER BY created_at DESC,id DESC LIMIT 1',id);
 const location=required(p.location),condition=required(p.condition),findings=[];
 if(location.toLowerCase()!==r.location.toLowerCase())findings.push('Location differs from catalog; review movement evidence.');
 const prior=previous?.condition||r.condition;if(prior!=='unknown'&&condition!=='unknown'&&prior!==condition)findings.push('Recorded condition changed; review inspection evidence.');
 if(['poor','critical'].includes(condition))findings.push('Conservator review recommended.');
 findings.push('On-device vision not available in this native build.');
 await db.runAsync('INSERT INTO local_inspections VALUES (?,?,?,?,?,?,?,?,?)',required(p.id),id,location,condition,required(p.operator),p.notes||'',required(p.photo_uri),JSON.stringify(findings),new Date().toISOString());return findings
}
export async function records(){const db=await database();return {objects:await db.getAllAsync('SELECT * FROM local_objects ORDER BY id'),inspections:await db.getAllAsync('SELECT * FROM local_inspections ORDER BY created_at DESC,id DESC')}}
