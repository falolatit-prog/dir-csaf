const {allowed,authorize,backendUrl}=require('./proxy.cjs');
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 // Vercel standalone Node functions may omit catch-all parameters from req.query.
 // Use the request target; query parameters must never select a different route.
 const pathname=typeof req.url==='string'?req.url.split('?')[0]:'';
 const path=pathname.startsWith('/api/')?pathname.slice(5).replace(/\/+$/,''):'';
 if(req.method==='GET'&&path.startsWith('public-image/')){
   const id=path.slice('public-image/'.length);
   const record=require('../public/collections.json').records.find(r=>r.id===id&&r.image_url);
   if(!record)return res.status(404).json({error:'No licensed reference image'});
   const hosts=new Set(['images.metmuseum.org','collectionapi.metmuseum.org','www.archives.gov','cdn.loc.gov']);
   try{
     let url=new URL(record.image_url),response;
     const signal=AbortSignal.timeout(7000);
     for(let hop=0;hop<4;hop++){
       if(url.protocol!=='https:'||!hosts.has(url.hostname)||url.username||url.password||url.port)throw Error('invalid image source');
       response=await fetch(url,{signal,redirect:'manual'});
       if(response.status>=300&&response.status<400){url=new URL(response.headers.get('location'),url);continue}
       break;
     }
     const type=(response.headers.get('content-type')||'').split(';')[0];
     if(!response.ok||!['image/jpeg','image/png','image/webp'].includes(type))throw Error('image unavailable');
     const reader=response.body.getReader();let length=0;const chunks=[];
     while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>3500000){await reader.cancel();throw Error('image too large')}chunks.push(Buffer.from(value))}
     res.setHeader('Content-Type',type);res.setHeader('Cache-Control','public, max-age=86400, s-maxage=604800');
     return res.status(200).send(Buffer.concat(chunks));
   }catch{return res.status(502).json({error:'Source image temporarily unavailable'})}
 }
 if(path==='pilot/enquiry'){
   if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
   const origins=new Set(['https://museolens.com','https://www.museolens.com']);if(process.env.VERCEL_URL)origins.add('https://'+process.env.VERCEL_URL);
   if(!origins.has(req.headers.origin))return res.status(403).json({error:'Invalid request origin'});
   if(!process.env.DIRCSAF_BACKEND_URL||process.env.DIRCSAF_AUTH_MODE!=='individual')return res.status(503).json({error:'Pilot enquiries unavailable'});
   try{const target=new URL(process.env.DIRCSAF_BACKEND_URL);if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash)throw Error('Invalid backend');
   const body=JSON.stringify(req.body||{});if(Buffer.byteLength(body)>12000)return res.status(413).json({error:'Request too large'});
   const r=await fetch(new URL('/pilot/enquiry',target),{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(8000),redirect:'error'});
   const data=await r.json();return res.status(r.status).json(data)
   }catch{return res.status(502).json({error:'Pilot enquiry service unavailable'})}
 }
 // Device-bound visitor credential: never forward it to institutional routes.
 const visitorRoutes=new Set(['visitor/workspace','visitor/collection/me','visitor/collection/list','visitor/collection/get','visitor/collection/save','visitor/collection/photo_put','visitor/collection/photo_get','visitor/collection/forget','visitor/collection/forget_all','visitor/recovery/verify/start','visitor/recovery/verify/finish','visitor/recovery/recover/start','visitor/recovery/recover/finish']);
 if(visitorRoutes.has(path)){
   if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
   const origins=new Set(['https://museolens.com','https://www.museolens.com']);if(process.env.VERCEL_URL)origins.add('https://'+process.env.VERCEL_URL);if(process.env.DIRCSAF_VISITOR_TEST_ORIGIN==='http://127.0.0.1:3000')origins.add(process.env.DIRCSAF_VISITOR_TEST_ORIGIN);if(!origins.has(req.headers.origin))return res.status(403).json({error:'Invalid request origin'});
   const match=(req.headers.cookie||'').match(/(?:^|;\s*)__Host-museolens-visitor=(mlv_[A-Za-z0-9_-]{43})(?:;|$)/);
   const cookie=(token,age)=>'__Host-museolens-visitor='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
   const signout=path==='visitor/collection/forget'||path==='visitor/collection/forget_all';
   if(signout&&!match){res.setHeader('Set-Cookie',cookie('',0));return res.status(200).json({signed_out:true})}
   if(path!=='visitor/workspace'&&!path.startsWith('visitor/recovery/recover/')&&!match)return res.status(401).json({error:'Visitor registration required'});
   if(!process.env.DIRCSAF_BACKEND_URL||process.env.DIRCSAF_AUTH_MODE!=='individual')return res.status(503).json({error:'Collection service not configured'});
   try{
     const target=new URL(process.env.DIRCSAF_BACKEND_URL);
     if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash)throw Error('Invalid backend');
     const body=JSON.stringify(req.body||{});
     if(Buffer.byteLength(body)>800000)return res.status(413).json({error:'Request too large'});
     const headers={'Content-Type':'application/json',...(match?{Authorization:'Bearer '+match[1]}:{})};
     const response=await fetch(new URL('/'+path,target),{method:'POST',headers,body,signal:AbortSignal.timeout(8000),redirect:'error'});
     const data=await response.json();
     if(response.ok){
       if(signout){res.setHeader('Set-Cookie',cookie('',0));}
       else if(path==='visitor/workspace'||path==='visitor/recovery/recover/finish'){
         if(!/^mlv_[A-Za-z0-9_-]{43}$/.test(data.token||''))throw Error('Invalid visitor credential');
         res.setHeader('Set-Cookie',cookie(data.token,Math.min(86400,Number.isFinite(data.session_remaining_seconds)?Math.max(0,Math.floor(data.session_remaining_seconds)):86400)));delete data.token;
       }else if(match&&!path.startsWith('visitor/recovery/recover/'))res.setHeader('Set-Cookie',cookie(match[1],Math.min(86400,Number.isFinite(data.session_remaining_seconds)?Math.max(0,Math.floor(data.session_remaining_seconds)):86400)));
     }else if(response.status===401)res.setHeader('Set-Cookie',cookie('',0));
     return res.status(response.status).json(data);
   }catch{return res.status(502).json({error:'Collection service unavailable'})}
 }
 // Only these named public account operations bypass the data-route bearer gate.
 if(['visitor/register','auth/login','auth/logout'].includes(path)){
   if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
   if(!process.env.DIRCSAF_BACKEND_URL||process.env.DIRCSAF_AUTH_MODE!=='individual')return res.status(503).json({error:'Account service not configured'});
   try{
     const target=new URL(process.env.DIRCSAF_BACKEND_URL);
     if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash)throw Error('Invalid backend');
     const body=JSON.stringify(req.body||{});
     if(Buffer.byteLength(body)>4096)return res.status(413).json({error:'Request too large'});
     const headers={'Content-Type':'application/json'};
     if(path==='auth/logout'&&/^Bearer mls_[A-Za-z0-9_-]{43}$/.test(req.headers.authorization||''))headers.Authorization=req.headers.authorization;
     const response=await fetch(new URL('/'+path,target),{method:'POST',headers,body,signal:AbortSignal.timeout(8000),redirect:'error'});
     const result=await response.json();
     return res.status(response.status).json(result);
   }catch{return res.status(502).json({error:'Account service unavailable'})}
 }
 const individual=process.env.DIRCSAF_AUTH_MODE==='individual';
 if(req.method==='GET'&&path==='access-status')return res.status(200).json({institutionalAccessConfigured:Boolean(individual&&process.env.DIRCSAF_BACKEND_URL)});
 if(!allowed(req.method,path))return res.status(404).json({error:'Route unavailable'});
 if(individual ? !/^Bearer [A-Za-z0-9_-]{24,512}$/.test(req.headers.authorization||'') : !authorize(req.headers.authorization,process.env.DIRCSAF_DASHBOARD_TOKEN))
   return res.status(401).json({error:'Dashboard authorization required'});
 if(!process.env.DIRCSAF_BACKEND_URL||(!individual&&!process.env.DIRCSAF_BACKEND_TOKEN))
   return res.status(503).json({error:'Backend not configured'});
 try{
   const url=backendUrl(process.env.DIRCSAF_BACKEND_URL,path);
   const controller=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),8000);
   try{
     const body=req.method==='POST'?JSON.stringify(req.body||{}):undefined;
     if(body&&Buffer.byteLength(body)>950000)return res.status(413).json({error:'Request too large'});
     const response=await fetch(url,{method:req.method,headers:{Authorization:individual?req.headers.authorization:'Bearer '+process.env.DIRCSAF_BACKEND_TOKEN,...(body?{'Content-Type':'application/json'}:{})},body,signal:controller.signal,redirect:'error'});
     const text=await response.text();
     if(text.length>1000000)return res.status(502).json({error:'Backend response too large'});
     res.status(response.status).setHeader('Content-Type','application/json');
     try{return res.send(JSON.stringify(JSON.parse(text)))}catch{return res.send(JSON.stringify({error:'Invalid backend response'}))}
   }finally{clearTimeout(timeout)}
 }catch(e){return res.status(502).json({error:'Backend unavailable or misconfigured'})}
};
