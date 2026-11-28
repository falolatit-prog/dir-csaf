/* Framework demonstration: explicit controlled evidence, learned results, reproducible export. */
(function(root){
const normalize=s=>String(s??'').trim().toLowerCase();
function reconcile(catalog,movement,inspection,recognition,visualDecision){
 if(!catalog?.id)throw Error('Catalog identifier required');
 for(const e of [movement,inspection])if(e&&(!e.object_id||!e.evidence_ref))throw Error('Each observation needs an identifier and evidence reference');
 const findings=[];
 const add=(kind,refs,detail)=>findings.push({kind,evidence:refs,detail});
 if(movement&&movement.object_id!==catalog.id)add('movement_identifier_conflict',[catalog.id,movement.evidence_ref],'Movement identifier differs from catalog.');
 if(inspection&&inspection.object_id!==catalog.id)add('inspection_identifier_conflict',[catalog.id,inspection.evidence_ref],'Inspection identifier differs from catalog.');
 if(movement&&movement.object_id===catalog.id&&catalog.expected_location&&movement.to_location&&normalize(movement.to_location)!==normalize(catalog.expected_location))add('catalog_movement_conflict',[catalog.id,movement.evidence_ref],'Recorded destinations disagree.');
 if(inspection&&inspection.object_id===catalog.id&&catalog.expected_location&&inspection.location&&normalize(inspection.location)!==normalize(catalog.expected_location))add('catalog_inspection_conflict',[catalog.id,inspection.evidence_ref],'Observed location differs from catalog.');
 if(movement&&inspection&&movement.object_id===catalog.id&&inspection.object_id===catalog.id&&movement.to_location&&inspection.location&&normalize(movement.to_location)!==normalize(inspection.location))add('movement_inspection_conflict',[movement.evidence_ref,inspection.evidence_ref],'Movement destination differs from inspection.');
 if(visualDecision&&visualDecision.status!=='candidate_for_review')add('visual_evidence_insufficient',[catalog.id],'Image search did not establish a candidate; acquire independent identity evidence.');
 if(visualDecision&&visualDecision.status!=='candidate_for_review')recognition=[];
 if(recognition?.length&&recognition[0].id!==catalog.id)add('visual_candidate_disagreement',[catalog.id,recognition[0].id],'Top learned visual candidate differs from recorded identifier; review, not proof of misidentification.');
 const complete=Boolean(catalog.expected_location&&movement?.to_location&&inspection?.location);
 return {object_id:catalog.id,status:findings.length?'review_required':complete?'records_consistent_unverified':'insufficient_evidence',findings,recognition:recognition||[],visual_screening:visualDecision||null,decision:'human_review'};
}
function plan({object,condition,environment,change,accountability,source}){
 const actions=[];
 const add=(priority,action,evidence)=>actions.push({priority,action,evidence});
 if(condition==='active deterioration')add(1,'Refer to a conservator for immediate condition review.',source);
 else if(condition==='visible damage')add(2,'Request a documented conservation assessment.',source);
 else if(condition==='unknown')add(3,'Obtain a dated condition report and inspection photographs.',source);
 if(environment==='outside limits')add(2,'Investigate exposure against the institution-approved limits.',source);
 else if(environment==='unknown')add(3,'Obtain environmental measurements and approved material-specific limits.',source);
 if(change&&Number.isFinite(change.mean)&&change.mean>=0&&change.mean<=2)add(2,'Review highlighted visual-feature differences under matched capture conditions.',change.evidence_ref);
 if(accountability?.findings?.length)add(2,'Resolve identity and location discrepancies using independent evidence.',accountability.findings.flatMap(f=>f.evidence));
 if(object.conservation_history?.length)add(3,'Compare the documented treatment history with current observations.',object.conservation_history.map(h=>h.source));
 if(!actions.length)add(4,'Continue scheduled monitoring.',source);
 return {object_id:object.id,method:'evidence_ordered_review_rules',actions:actions.sort((a,b)=>a.priority-b.priority),forecast:{status:'not_estimated',reason:'No time-separated labeled deterioration outcomes were supplied.'}};
}
function metrics(rows){
 if(!rows.length)return {n:0,top1:null,top3:null};
 return {n:rows.length,top1:rows.filter(r=>r.ranked[0]===r.expected).length/rows.length,top3:rows.filter(r=>r.ranked.slice(0,3).includes(r.expected)).length/rows.length};
}
function controlledRecord(record,variant){
 if(!['consistent','misplaced','wrong_identifier'].includes(variant))throw Error('Unknown controlled scenario');
 const catalog={id:record.id,expected_location:'Training location A'};
 const movement={object_id:record.id,to_location:'Training location A',evidence_ref:'CONTROLLED-MOVEMENT'};
 const inspection={object_id:variant==='wrong_identifier'?'CONTROLLED-OTHER-ID':record.id,location:variant==='misplaced'?'Training location B':'Training location A',evidence_ref:'CONTROLLED-INSPECTION'};
 return {scope:'controlled_scenario_not_institutional_records',source:record.source,catalog,movement,inspection};
}
const api={reconcile,plan,metrics,controlledRecord};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.FrameworkDemo=api;
})(typeof window!=='undefined'?window:globalThis);
