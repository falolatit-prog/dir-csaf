/* Evidence-driven stewardship loop. Priorities are advisory, not damage diagnoses. */
(function(root){
const levels={good:0,fair:1,poor:2,critical:3};
const norm=x=>String(x||'').trim().toLowerCase();
function req(x,label){if(typeof x!=='string'||!x.trim()||x.trim().length>1000)throw Error(label+' required');return x.trim()}
function number(x,min,max,label){if(x===''||x===null||x===undefined||!Number.isFinite(Number(x))||Number(x)<min||Number(x)>max)throw Error('Invalid '+label);return Number(x)}
function measurement(p){
 const temperature=number(p.temperature,-50,70,'temperature'),humidity=number(p.humidity,0,100,'humidity');
 const minT=number(p.minT,-50,70,'minimum temperature'),maxT=number(p.maxT,-50,70,'maximum temperature'),minH=number(p.minH,0,100,'minimum humidity'),maxH=number(p.maxH,0,100,'maximum humidity');
 if(minT>maxT||minH>maxH)throw Error('Environmental limits are reversed');
 return {temperature,humidity,minT,maxT,minH,maxH,evidence:req(p.evidence,'Measurement and approved limits reference'),outside:temperature<minT||temperature>maxT||humidity<minH||humidity>maxH}
}
function movement(record,p,id,stamp){
 const from=req(p.from,'Origin'),to=req(p.to,'Destination'),actor=req(p.actor,'Staff identifier'),evidence=req(p.evidence,'Movement authorization reference');
 const prior=(record.movements||[]).at(-1),expected=prior?.to||record.location;
 if(norm(from)!==norm(expected))throw Error('Origin conflicts with last documented location');
 if(norm(from)===norm(to))throw Error('Movement must change location');
 return {...record,version:record.version+1,movements:[...(record.movements||[]),{id,from,to,actor,evidence,created_at:stamp}]}
}
function assess(record,inspection){
 const prior=record.inspections.filter(i=>i.id!==inspection.id).at(-1);
 const before=prior?.condition||record.condition;
 const expected=inspection.expected_location||record.location;
 const known=Object.hasOwn(levels,inspection.condition),priorKnown=Object.hasOwn(levels,before);
 const condition=known?levels[inspection.condition]:null;
 const worsening=known&&priorKnown?Math.max(0,levels[inspection.condition]-levels[before]):null;
 const locationConflict=norm(expected)!==norm(inspection.location);
 const visual=inspection.analysis?.change;
 const usableChange=visual&&Number.isFinite(visual.mean)&&visual.mean>=0&&visual.mean<=2&&inspection.matched_capture===true;
 const environment=inspection.environment||null;
 const inputs={condition:condition===null?null:condition/3,worsening:worsening===null?null:worsening/3,location:locationConflict?1:0,environment:environment?Number(environment.outside):null,visual:usableChange?visual.mean/2:null};
 const issues=[];
 if(locationConflict)issues.push({kind:'location',priority:3,text:'Reconcile location with independent movement evidence.'});
 if(condition!==null&&condition>=2)issues.push({kind:'condition',priority:condition===3?4:3,text:'Refer observed condition to a conservator.'});
 if(worsening>0)issues.push({kind:'condition_change',priority:3,text:'Review worsening recorded condition.'});
 if(environment?.outside)issues.push({kind:'environment',priority:3,text:'Investigate environmental excursion against approved limits.'});
 if(usableChange&&visual.mean>0)issues.push({kind:'visual_review',priority:2,text:'Review learned visual differences; feature change is not a damage diagnosis.'});
 if(inspection.analysis?.ranked?.[0]&&inspection.analysis.ranked[0].id!==record.id)issues.push({kind:'identity',priority:2,text:'Review disagreement between staff accession and closest visual neighbor.'});
 const missing=Object.entries(inputs).filter(([,v])=>v===null).map(([k])=>k);
 if(missing.length)issues.push({kind:'evidence',priority:2,text:'Obtain missing evidence: '+missing.join(', ')});
 return {method:'multimodal_evidence_priority_v1',inputs,missing,issues,priority:Math.max(1,...issues.map(i=>i.priority)),forecast_status:'not_estimated',evidence:{inspection_id:inspection.id,photo_sha256:inspection.photo.sha256,prior_photo_sha256:visual?.before_sha256||null,environment_ref:environment?.evidence||null,movement_id:inspection.movement_id||null},limitation:'Policy-based triage uses learned image features; priorities are not calibrated deterioration probabilities.'}
}
function attach(record,inspection,environment,matched){
 const prior=record.inspections.at(-2);
 const move=(record.movements||[]).at(-1);
 const i={...inspection,environment,matched_capture:matched,expected_location:move?.to||record.location,movement_id:move?.id||null};
 i.assessment=assess({...record,inspections:record.inspections.slice(0,-1)},i);
 // Do not treat registration and an inspection as contemporaneous observations.
 i.baseline_inspection_id=prior?.id||null;
 return {...record,inspections:[...record.inspections.slice(0,-1),i]}
}
function createAction(record,p,id,stamp){
 const i=record.inspections.find(x=>x.id===p.inspection_id);
 if(!i?.assessment)throw Error('Choose an assessed inspection');
 const issue=i.assessment.issues.find(x=>x.kind===p.kind);if(!issue)throw Error('Choose a recorded finding');
 if((record.corrections||[]).some(x=>x.inspection_id===i.id&&x.kind===issue.kind&&!['verified','rejected'].includes(x.status)))throw Error('An open action already exists for this finding');
 const actor=req(p.actor,'Reviewer identifier'),owner=req(p.owner,'Assigned staff identifier');
 const a={id,inspection_id:i.id,kind:issue.kind,priority:issue.priority,title:issue.text,assigned_to:owner,created_by:actor,status:'assigned',created_at:stamp,events:[{status:'assigned',actor,created_at:stamp,evidence:req(p.evidence,'Action rationale reference')}]};
 return {...record,version:record.version+1,corrections:[...(record.corrections||[]),a]}
}
function transition(record,p,stamp){
 const a=(record.corrections||[]).find(x=>x.id===p.id);if(!a)throw Error('Action not found');
 const actor=req(p.actor,'Staff identifier'),evidence=req(p.evidence,'Evidence reference');
 if(a.events.some(e=>e.evidence===evidence))throw Error('Provide new evidence for this step');
 let next={...a};
 if(p.status==='implemented'){
  if(!['assigned','reopened'].includes(a.status)||norm(actor)!==norm(a.assigned_to))throw Error('Only the assigned staff identifier can record implementation');
  next.implemented_by=actor;next.implemented_at=stamp;
 }else if(p.status==='verified'||p.status==='reopened'){
  if(a.status!=='implemented'||norm(actor)===norm(a.implemented_by)||norm(actor)===norm(a.assigned_to))throw Error('Follow-up must be recorded by a different reviewer after implementation');
  const before=record.inspections.find(i=>i.id===a.inspection_id),after=record.inspections.find(i=>i.id===p.followup_id);
  if(!after?.assessment||after.created_at<=a.implemented_at||after.id===before.id||after.photo.sha256===before.photo.sha256)throw Error('A later independent inspection with a different photograph is required');
  if(norm(after.operator)!==norm(actor))throw Error('Reviewer must have recorded the follow-up inspection');
  const stillOpen=after.assessment.issues.some(x=>x.kind===a.kind);
  // Visual/identity issues cannot be cleared automatically by a similarity score.
  const automatic=['location','environment','condition'].includes(a.kind);
  let resolved=false;
  if(a.kind==='location')resolved=!stillOpen&&norm(after.location)===norm(after.expected_location)&&Boolean(after.movement_id||after.expected_location);
  if(a.kind==='environment')resolved=!stillOpen&&after.environment?.outside===false;
  if(a.kind==='condition')resolved=!stillOpen&&['good','fair'].includes(after.condition);
  if(p.status==='verified'&&automatic&&!resolved)throw Error('The recorded follow-up does not establish resolution; reopen for review');
  if(p.status==='verified'&&!automatic){if(p.review_confirmed!==true)throw Error('Record an explicit independent professional review of the finding');next.verification_scope='reviewer_attested_not_automatically_verified'}else if(p.status==='verified')next.verification_scope='followup_record_checks_not_physical_authentication';
  next.followup_id=after.id;next.reviewed_by=actor;
 }else throw Error('Unsupported transition');
 next.status=p.status;next.events=[...a.events,{status:p.status,actor,evidence,created_at:stamp,followup_id:p.followup_id||null}];
 return {...record,version:record.version+1,corrections:record.corrections.map(x=>x.id===a.id?next:x)}
}
function queue(records){return records.flatMap(r=>(r.corrections||[]).filter(a=>a.status!=='verified').map(a=>({...a,object_id:r.id}))).sort((a,b)=>b.priority-a.priority||a.created_at.localeCompare(b.created_at))}
const api={measurement,movement,assess,attach,createAction,transition,queue};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.StewardshipLoop=api;
})(typeof window!=='undefined'?window:globalThis);
