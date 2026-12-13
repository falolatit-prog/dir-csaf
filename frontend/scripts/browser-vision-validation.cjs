/* External model execution smoke test; no mocked model outputs. */
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../dist'),catalog=require('../public/collections.json').records;
const account={id:'1234567890abcdef1234567890abcdef',email:'test@example.org',email_verified:true};
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname==='/api/gateway'){res.setHeader('Content-Type','application/json');if(url.searchParams.get('route')==='visitor/collection/me'){res.end(JSON.stringify(account));return}res.statusCode=404;res.end('{}');return}
 const f=path.resolve(root,'.'+url.pathname);if(!f.startsWith(root+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){res.statusCode=404;res.end();return}
 res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');fs.createReadStream(f).pipe(res)
});
async function download(url){const r=await fetch(url,{signal:AbortSignal.timeout(40000)});assert.ok(r.ok,'Download failed: '+r.status+' '+url);const type=r.headers.get('content-type')?.split(';')[0];assert.ok(['image/jpeg','image/png','image/webp'].includes(type),'Not an image: '+url);return {type,base64:Buffer.from(await r.arrayBuffer()).toString('base64')}}
(async()=>{
 let browser;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true});const page=await browser.newPage();
 page.on('pageerror',e=>console.log('Browser error:',e.message));
 await page.goto(origin+'/sample-museums.html');await page.waitForFunction(()=>document.getElementById('access-status').textContent==='');
 assert.equal(await page.locator('#register').isVisible(),false,'Authenticated visitor asked to register');
 assert.equal(await page.locator('#artifact-sections').isVisible(),false,'Artifact auto-selected');
 for(const idx of [1,2,3]){await page.locator('#institutions button').nth(idx).click();assert.equal(await page.locator('#objects button').count(),12);const names=await page.locator('#objects button').allTextContents();console.log('Sample institution',idx,names)}
 await page.locator('#objects button').first().click();assert.equal(await page.locator('#action-form').isVisible(),true,'Authenticated edits unavailable');
 await page.goto(origin+'/demo.html#identify');await page.waitForFunction(()=>window.PhotoDescription&&window.LearnedVision);
 const dogOrCat=await download('https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/cats.jpg');
 const bedroom=await download(catalog.find(r=>r.id==='AIC-28560').image_url);
 const outputs=await page.evaluate(async({dogOrCat,bedroom})=>{
  const blob=x=>new Blob([Uint8Array.from(atob(x.base64),c=>c.charCodeAt(0))],{type:x.type});
  const a=blob(dogOrCat),b=blob(bedroom);
  const first=await PhotoDescription.describe(a),second=await PhotoDescription.describe(b);
  const ea=await LearnedVision.embed(a),eb=await LearnedVision.embed(b);
  return {first,second,embeddingDimensions:ea.global.length,identical:LearnedVision.cosine(ea.global,ea.global),different:LearnedVision.cosine(ea.global,eb.global)};
 },{dogOrCat,bedroom});
 console.log(JSON.stringify(outputs,null,2));
 assert.match(outputs.first.description,/\b(cat|cats|kitten|kittens)\b/i,'Unrelated photo semantic check failed');
 assert.match(outputs.second.description,/\b(bed|bedroom|room|chair|chairs|furniture)\b/i,'Artwork semantic check failed');
 assert.notEqual(outputs.first.description,outputs.second.description);
 assert.equal(outputs.embeddingDimensions,384);
 assert.ok(outputs.identical>.999&&outputs.different<.99,'Embedding comparison failed');
 console.log('REAL BROWSER VISION SMOKE TEST PASSED; two image cases only, not an accuracy evaluation');
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
