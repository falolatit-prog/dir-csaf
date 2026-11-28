/* Time-separated exploratory preservation forecasting; no outcome fabrication. */
(function(root){
const KEYS=['condition','worsening','location','environment','visual'],DAY=86400000;
function samples(records){
 const rows=[];
 for(const r of records){
  const inspections=[...r.inspections].sort((a,b)=>a.created_at.localeCompare(b.created_at));
  for(const i of inspections){
   const x=KEYS.map(k=>i.assessment?.inputs?.[k]);
   if(x.some(v=>!Number.isFinite(v)||v<0||v>1))continue;
   const follow=inspections.find(j=>{const days=(Date.parse(j.created_at)-Date.parse(i.created_at))/DAY;return days>=75&&days<=105&&j.operator.trim().toLowerCase()!==i.operator.trim().toLowerCase()&&j.photo.sha256!==i.photo.sha256&&['good','fair','poor','critical'].includes(j.condition)});
   if(!follow)continue;
   const levels=['good','fair','poor','critical'];
   if(!levels.includes(i.condition))continue;
   rows.push({object_id:r.id,snapshot_id:i.id,outcome_id:follow.id,at:i.created_at,outcome_at:follow.created_at,x,y:Number(levels.indexOf(follow.condition)>levels.indexOf(i.condition))});break
  }
 }
 return rows
}
const sigmoid=z=>1/(1+Math.exp(-z));
function score(m,x){return sigmoid(m.b+m.w.reduce((s,w,j)=>s+w*x[j],0))}
function fit(rows,keys){
 let m={b:0,w:keys.map(()=>0)};
 for(let t=0;t<600;t++){let db=0,dw=keys.map(()=>0);for(const r of rows){const x=keys.map(k=>r.x[k]),e=score(m,x)-r.y;db+=e;x.forEach((v,j)=>dw[j]+=e*v)}m={b:m.b-.2*db/rows.length,w:m.w.map((w,j)=>w-.2*(dw[j]/rows.length+.01*w))}}
 return m
}
function evaluate(rows,cutoff){
 if(!Number.isFinite(Date.parse(cutoff)))throw Error('Valid time cutoff required');
 for(const r of rows)if(!Array.isArray(r.x)||r.x.length!==KEYS.length||r.x.some(v=>!Number.isFinite(v)||v<0||v>1)||![0,1].includes(r.y)||!Number.isFinite(Date.parse(r.at))||!Number.isFinite(Date.parse(r.outcome_at))||Date.parse(r.outcome_at)<Date.parse(r.at))throw Error('Invalid evidence row');
 const unique=new Map();for(const r of [...rows].sort((a,b)=>a.at.localeCompare(b.at)))if(!unique.has(r.object_id))unique.set(r.object_id,r);
 const all=[...unique.values()],train=all.filter(r=>Date.parse(r.outcome_at)<=Date.parse(cutoff)),held=all.filter(r=>Date.parse(r.at)>Date.parse(cutoff));
 if(train.length<20||held.length<10||[train,held].some(g=>new Set(g.map(r=>r.y)).size!==2))return {status:'insufficient_longitudinal_evidence',train_count:train.length,heldout_count:held.length,requirement:'20 training and 10 later held-out distinct objects, both outcomes in each split'};
 const model=fit(train,[0,1,2,3,4]),severity=fit(train,[0]),prevalence=train.reduce((s,r)=>s+r.y,0)/train.length;
 const predictions=held.map(r=>({object_id:r.object_id,snapshot_id:r.snapshot_id,outcome_id:r.outcome_id,actual:r.y,multimodal:score(model,r.x),condition_only:score(severity,[r.x[0]]),prevalence}));
 const brier=key=>predictions.reduce((s,r)=>s+(r[key]-r.actual)**2,0)/predictions.length;
 const metrics={multimodal:brier('multimodal'),condition_only:brier('condition_only'),prevalence:brier('prevalence')};
 return {status:'exploratory_evaluation',horizon:'90 days ±15',cutoff,features:KEYS,model,metrics,beats_baselines:metrics.multimodal<Math.min(metrics.condition_only,metrics.prevalence),train_count:train.length,heldout_count:held.length,train_ids:train.map(r=>r.object_id),predictions,limitation:'Outcome is later staff-recorded condition worsening, not authenticated physical deterioration. No causal benefit or calibrated probability established.'}
}
function predict(result,inspection){
 if(result?.status!=='exploratory_evaluation'||!result.beats_baselines)return {status:'abstained',reason:'No model outperforming both held-out baselines'};
 if(!result.fitted_at||Date.parse(inspection.created_at)<=Date.parse(result.fitted_at)||result.train_ids.includes(inspection.object_id)||result.predictions.some(r=>r.object_id===inspection.object_id))return {status:'abstained',reason:'A new object and post-fit inspection are required'};
 const x=KEYS.map(k=>inspection.assessment?.inputs?.[k]);if(x.some(v=>!Number.isFinite(v)||v<0||v>1))return {status:'abstained',reason:'Incomplete multimodal evidence'};
 return {status:'exploratory_score',score:score(result.model,x),contributions:Object.fromEntries(KEYS.map((k,i)=>[k,result.model.w[i]*x[i]])),horizon:result.horizon}
}
const api={samples,evaluate,predict};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PreservationLearning=api
})(typeof window!=='undefined'?window:globalThis);
