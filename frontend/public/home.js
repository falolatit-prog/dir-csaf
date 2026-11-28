'use strict';
(() => {
 const stages=[
  {label:'CAPTURE',title:'Capture the evidence',body:'Collect a dated photograph, accession record, location and environmental observations.',signals:['Reference photograph','Accession and location','Temperature and humidity'],result:'Evidence snapshot'},
  {label:'ANALYZE',title:'Analyze visual change',body:'Learned image features highlight regions that differ from an earlier photograph.',signals:['DINOv2 visual features','Reference comparison','Potential change region'],result:'Visual finding for review'},
  {label:'RECONCILE',title:'Reconcile inventory',body:'Compare the observed location and accession evidence with the authorized movement record.',signals:['Catalog record','Physical observation','Movement authorization'],result:'Discrepancy or evidence request'},
  {label:'PRIORITIZE',title:'Prioritize preservation',body:'Combine observed condition, environmental limits, inventory findings and comparable visual evidence.',signals:['Condition history','Environmental excursion','Visual evidence'],result:'Evidence-linked review priority'},
  {label:'INTERVENE',title:'Assign corrective work',body:'A staff member reviews the finding, assigns responsibility and records the intervention.',signals:['Review priority','Assigned responsibility','Implementation evidence'],result:'Documented corrective action'},
  {label:'VERIFY',title:'Review the outcome',body:'A later inspection and independent review assess the corrective work. Unresolved issues return to the queue.',signals:['New inspection evidence','Independent review','Resolve or reopen'],result:'Recorded follow-up decision'}
 ];
 const $=id=>document.getElementById(id), panel=$('intelligence'), steps=[...document.querySelectorAll('#stage-timeline button')];
 let current=0,playing=!window.matchMedia('(prefers-reduced-motion: reduce)').matches,timer;
 function render(i){current=(i+stages.length)%stages.length;const s=stages[current];panel.dataset.stage=String(current);$('stage-number').textContent=String(current+1).padStart(2,'0');$('stage-label').textContent=s.label;$('stage-title').textContent=s.title;$('stage-text').textContent=s.body;$('stage-result').textContent=s.result;$('stage-signals').replaceChildren(...s.signals.map(v=>{const li=document.createElement('li');li.textContent=v;return li}));steps.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===current)));$('stage-progress').style.width=((current+1)/stages.length*100)+'%';}
 function schedule(){clearInterval(timer);panel.dataset.paused=String(!playing);$('pause').textContent=playing?'Ⅱ Pause':'▶ Play';$('pause').setAttribute('aria-label',playing?'Pause animation':'Play animation');if(playing&&!document.hidden)timer=setInterval(()=>render(current+1),4200);}
 steps.forEach((b,i)=>b.addEventListener('click',()=>{playing=false;render(i);schedule()}));$('pause').addEventListener('click',()=>{playing=!playing;schedule()});$('next').addEventListener('click',()=>{playing=false;render(current+1);schedule()});document.addEventListener('visibilitychange',schedule);render(0);schedule();
})();
