const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),S=require('../public/sample-museums.js');
const read=n=>fs.readFileSync(path.join(__dirname,'../public',n),'utf8');
test('institution picker is a labeled native select',()=>{assert.match(read('sample-museums.html'),/<select id="institutions" aria-labelledby="institutions-heading">/);assert.match(read('sample-museums.html'),/<h2 id="institutions-heading">Institutions<\/h2>/)});
test('dropdown filters records, retains search, and follows artifact deep links',async()=>{
 const elements=new Map(),listeners={};
 function node(tag='div'){return {tag,children:[],value:'',textContent:'',hidden:false,append(...args){this.children.push(...args)},prepend(...args){this.children.unshift(...args)},replaceChildren(...args){this.children=args},setAttribute(){}}}
 const document={getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id)},createElement:node,createElementNS:(_,tag)=>node(tag),addEventListener(){}};
 const location={hash:'#artifact=TRAIN-M01-001',pathname:'/sample-museums.html',search:''};
 const context={SampleMuseums:S,document,location,history:{replaceState(_,__,url){location.hash=url.startsWith('#')?url:''}},window:{addEventListener(n,fn){listeners[n]=fn}},fetch:async()=>({status:401,ok:false})};
 vm.runInNewContext(read('sample-museums-ui.js'),context);
 await new Promise(resolve=>setImmediate(resolve));
 const picker=document.getElementById('institutions'),search=document.getElementById('search'),objects=document.getElementById('objects');
 assert.equal(picker.children.length,4);assert.equal(picker.value,'TRAIN-M01');assert.equal(objects.children.length,12);
 assert.match(document.getElementById('priority').children[0].textContent,/Gallery A; inspection Storage A/);
 picker.value='TRAIN-A02';picker.onchange();assert.equal(objects.children.length,12);assert.equal(location.hash,'');
 search.value='ledger';search.oninput();assert.equal(objects.children.length,1);
 picker.value='TRAIN-C03';picker.onchange();assert.equal(search.value,'ledger');assert.equal(objects.children.length,0);
 search.value='';picker.value='';picker.onchange();assert.equal(objects.children.length,36);
 location.hash='#artifact=TRAIN-M01-001';listeners.hashchange();assert.equal(picker.value,'TRAIN-M01');assert.equal(objects.children.length,12);
});

test('sample page uses professional heading and a linked disclosure at the bottom',()=>{const h=read('sample-museums.html');assert.match(h,/<h1>Explore sample collections<sup class="sample-note-marker"><a href="#sample-note"/);assert.doesNotMatch(h.slice(h.indexOf('<section class="hero"'),h.indexOf('<div class="metrics"')),/fictional|training/i);assert.match(h,/<footer><p id="sample-note">\* Sample institutions, accession records, events, measurements and illustrations are fictional/);assert.match(h,/Reset sample records/)});
