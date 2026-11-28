/* Local proof-of-concept viewer; no database or institutional API. */
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
require('./build.cjs');
const publicImage=require('../api/[...path].js');
const root=path.resolve(__dirname,'../dist');
const allowed=new Set(fs.readdirSync(root).filter(name=>fs.statSync(path.join(root,name)).isFile()));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8'};
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','no-referrer');
 if(req.method!=='GET'){res.writeHead(405);return res.end('GET only')}
 const pathname=new URL(req.url,'http://localhost').pathname;
 const m=pathname.match(/^\/api\/public-image\/([A-Za-z0-9-]{1,80})$/);
 if(m){
   req.query={path:['public-image',m[1]]};
   res.status=code=>{res.statusCode=code;return res};
   res.json=value=>{res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(value))};
   res.send=value=>res.end(value);
   try{await publicImage(req,res)}catch{if(!res.headersSent)res.writeHead(502);res.end()}
   return;
 }
 const name=pathname==='/'?'demo.html':pathname.slice(1);
 if(!allowed.has(name)){res.writeHead(404);return res.end('Not found')}
 const file=path.join(root,name);
 res.setHeader('Content-Type',types[path.extname(name)]||'application/octet-stream');
 res.setHeader('Cache-Control','no-store');
 fs.createReadStream(file).pipe(res);
});
server.listen(4173,'127.0.0.1',()=>console.log('DIR-CSAF demonstration: http://localhost:4173'));
