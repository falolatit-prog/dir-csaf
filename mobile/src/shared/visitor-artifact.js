/* Personal collection records, compatible with the existing storage schema. */
(function(root){
function clean(v,max){return String(v??'').trim().slice(0,max)}
function fields(p){const title=clean(p.title,250);if(!title)throw Error('Enter an object name');return {title,description:clean(p.description,2000),material:clean(p.material,250)||'Not specified',location:clean(p.location,250)||'Not specified',tags:[...new Set(clean(p.tags,2400).split(',').map(x=>x.trim().slice(0,80)).filter(Boolean))].slice(0,30)}}
function photosCheck(photos){if(!Array.isArray(photos)||photos.length<1||photos.length>5||photos.some(p=>!p.sha256)||new Set(photos.map(p=>p.sha256)).size!==photos.length)throw Error('Choose one to five different photographs')}
function create(p,photos,id,now=new Date().toISOString()){photosCheck(photos);if(!id||typeof id!=='string'||id.length>128)throw Error('Invalid object identifier');return {id,...fields(p),photos,condition:'unknown',operator:'visitor',inspections:[],created_at:now,version:1}}
function edit(record,p,photos=record.photos){photosCheck(photos);return {...record,...fields(p),photos,version:record.version+1}}
const api={create,edit};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.VisitorArtifact=api
})(typeof window!=='undefined'?window:globalThis);
