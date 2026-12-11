const {allowed,authorize,backendUrl}=require('./proxy.cjs');
const COOKIE='__Host-museolens_session';
const bearer=/^Bearer [A-Za-z0-9_-]{24,512}$/;
function sessionCookie(req){
 const value=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||'';
 return /^[A-Za-z0-9_-]{24,512}$/.test(value)?'Bearer '+value:'';
}
function clearCookie(res){res.setHeader('Set-Cookie',COOKIE+'=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0')}
function sameOrigin(req){return typeof req.headers.host==='string'&&req.headers.origin==='https://'+req.headers.host}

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
 const individual=process.env.DIRCSAF_AUTH_MODE==='individual';
 if(req.method==='GET'&&path==='access-status')return res.status(200).json({institutionalAccessConfigured:Boolean(individual&&process.env.DIRCSAF_BACKEND_URL)});
 if(!allowed(req.method,path))return res.status(404).json({error:'Route unavailable'});
 const login=path==='auth/login'&&req.method==='POST', logout=path==='auth/logout'&&req.method==='POST';
 const explicit=req.headers.authorization||'', cookie=sessionCookie(req);
 const credential=explicit||cookie;
 if((login||logout)&&!individual)return res.status(503).json({error:'Individual sign-in not configured'});
 if((login||logout||(!explicit&&cookie&&req.method!=='GET'))&&!sameOrigin(req))return res.status(403).json({error:'Invalid request origin'});
 if(!login&&!logout&&(individual ? !bearer.test(credential) : !authorize(explicit,process.env.DIRCSAF_DASHBOARD_TOKEN)))
   return res.status(401).json({error:'Dashboard authorization required'});
 if(!process.env.DIRCSAF_BACKEND_URL||(!individual&&!process.env.DIRCSAF_BACKEND_TOKEN))
   return res.status(503).json({error:'Backend not configured'});
 if(login&&!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))return res.status(415).json({error:'JSON required'});
 if(logout)clearCookie(res);
 try{
   const url=backendUrl(process.env.DIRCSAF_BACKEND_URL,path);
   const controller=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),8000);
   try{
     const body=req.method==='POST'?JSON.stringify(req.body||{}):undefined;
     if(body&&Buffer.byteLength(body)>950000)return res.status(413).json({error:'Request too large'});
     if(login&&(!body||Buffer.byteLength(body)>4096))return res.status(400).json({error:'Invalid sign-in request'});
     const response=await fetch(url,{method:req.method,headers:{...(!login?{Authorization:individual?credential:'Bearer '+process.env.DIRCSAF_BACKEND_TOKEN}:{}),...(body?{'Content-Type':'application/json'}:{})},body,signal:controller.signal,redirect:'error'});
     const text=await response.text();
     if(text.length>1000000)return res.status(502).json({error:'Backend response too large'});
     let result;
     try{result=JSON.parse(text)}catch{return res.status(502).json({error:'Invalid backend response'})}
     if(login&&response.ok){
       if(!/^[A-Za-z0-9_-]{24,512}$/.test(result.token||'')||!Number.isInteger(result.expires_in)||result.expires_in<1||result.expires_in>28800)return res.status(502).json({error:'Invalid sign-in response'});
       res.setHeader('Set-Cookie',COOKIE+'='+result.token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+result.expires_in);
       return res.status(200).json({id:result.id,role:result.role});
     }
     if(response.status===401&&!explicit&&!login)clearCookie(res);
     res.status(response.status).setHeader('Content-Type','application/json');
     return res.send(JSON.stringify(result));
   }finally{clearTimeout(timeout)}
 }catch(e){return res.status(502).json({error:'Backend unavailable or misconfigured'})}
};
