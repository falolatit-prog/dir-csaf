// A fixed Vercel function route for standalone deployments.
// The operation is explicitly selected here, never by overriding a legacy URL.
const dispatch=require('./[...path].js');
module.exports=async function gateway(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 const match=/^\/api\/gateway\/?\?route=([^&]+)$/.exec(typeof req.url==='string'?req.url:'');
 let route='';
 try{if(match)route=decodeURIComponent(match[1])}catch{}
 if(!route||route.length>512||!route.split('/').every(s=>/^[A-Za-z0-9._-]+$/.test(s)&&s!=='.'&&s!=='..'))
   return res.status(400).json({error:'Invalid API operation'});
 // The shared dispatcher enforces its existing exact route allowlists, methods,
 // origin validation, bearer checks and HttpOnly visitor cookies.
 return dispatch({url:'/api/'+route,method:req.method,headers:req.headers||{},body:req.body},res);
};
