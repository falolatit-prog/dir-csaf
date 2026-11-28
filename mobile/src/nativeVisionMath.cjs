const SIDE=224,GRID=16,DIM=384;
function tensorFromRGBA(image){
 const {width:w,height:h,data}=image;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>24000000||data.length!==w*h*4)throw Error('Invalid JPEG pixels');
 const out=new Float32Array(3*SIDE*SIDE),mean=[.485,.456,.406],std=[.229,.224,.225],s=Math.min(256/w,256/h),ox=(256-w*s)/2,oy=(256-h*s)/2;
 for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++){
  const sx=(x+16+.5-ox)/s-.5,sy=(y+16+.5-oy)/s-.5;
  for(let c=0;c<3;c++){
   let v=255;
   if(sx>=-.5&&sy>=-.5&&sx<w-.5&&sy<h-.5){const a=Math.max(0,Math.min(w-1,sx)),b=Math.max(0,Math.min(h-1,sy)),x0=Math.floor(a),y0=Math.floor(b),x1=Math.min(w-1,x0+1),y1=Math.min(h-1,y0+1),dx=a-x0,dy=b-y0;v=(1-dy)*((1-dx)*data[(y0*w+x0)*4+c]+dx*data[(y0*w+x1)*4+c])+dy*((1-dx)*data[(y1*w+x0)*4+c]+dx*data[(y1*w+x1)*4+c]);}
   out[c*SIDE*SIDE+y*SIDE+x]=(v/255-mean[c])/std[c]
  }
 }
 return out
}
function validatedTokens(output){
 if(output?.dims?.join(',')!=='1,257,384'||output.data?.length!==257*DIM||!Array.from(output.data).every(Number.isFinite))throw Error('Unexpected DINOv2 output');
 return {global:Array.from(output.data.slice(0,DIM)),patches:output.data.slice(DIM),grid:GRID,dim:DIM}
}
module.exports={tensorFromRGBA,validatedTokens};
