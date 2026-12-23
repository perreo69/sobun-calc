/* Small grayscale frame samples and conservative automatic capture gate. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CameraMotion=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
function statistics(pixels,w,h){
  let sum=0,sq=0,edge=0,n=0;
  for(let i=0;i<pixels.length;i++){const p=pixels[i];sum+=p;sq+=p*p;}
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;edge+=Math.abs(4*pixels[i]-pixels[i-1]-pixels[i+1]-pixels[i-w]-pixels[i+w]);n++}
  const mean=sum/pixels.length,contrast=Math.sqrt(Math.max(0,sq/pixels.length-mean*mean));
  // Block averages suppress barcode aliasing and tiny hand tremors.
  const mw=Math.ceil(w/4),mh=Math.ceil(h/4),motionPixels=new Uint8Array(mw*mh);
  for(let by=0;by<mh;by++)for(let bx=0;bx<mw;bx++){
    let sum=0,count=0;for(let y=by*4;y<Math.min(h,by*4+4);y++)for(let x=bx*4;x<Math.min(w,bx*4+4);x++){sum+=pixels[y*w+x];count++}
    motionPixels[by*mw+bx]=Math.round(sum/count);
  }
  return {pixels,motionPixels,mean,contrast,sharpness:edge/Math.max(n,1)};
}
// Compensate small automatic exposure shifts, but not geometric motion.
function difference(a,b){
  if(!a||!b||a.motionPixels.length!==b.motionPixels.length)return Infinity;
  const exposure=Math.max(-15,Math.min(15,a.mean-b.mean));let sum=0;
  for(let i=0;i<a.motionPixels.length;i++)sum+=Math.abs(a.motionPixels[i]-b.motionPixels[i]-exposure);
  return sum/a.motionPixels.length;
}
class Gate{
  constructor(){this.blocked=null;this.departures=0;this.resetStability();}
  resetStability(){this.anchor=null;this.previous=null;this.stable=0;this.start=0;this.best=0}
  reset(){this.blocked=null;this.departures=0;this.resetStability()}
  block(frame){this.blocked=frame||null;this.departures=0;this.resetStability()}
  observe(frame,now){
    if(this.blocked){
      // Require a sustained scene change, not a single shaky frame or AE pulse.
      this.departures=difference(frame,this.blocked)>=19?this.departures+1:0;
      if(this.departures<2)return {state:'next',take:false,reset:true};
      this.blocked=null;this.departures=0;this.resetStability();
    }
    if(frame.contrast<6||frame.sharpness<1.5){
      this.resetStability();return {state:'focus',take:false,reset:true};
    }
    if(!this.previous||difference(frame,this.previous)>12||difference(frame,this.anchor)>17){
      this.anchor=frame;this.previous=frame;this.stable=1;this.start=now;this.best=0;
      return {state:'steady',take:false,reset:true};
    }
    this.previous=frame;this.stable++;
    const take=this.stable>=2&&frame.sharpness>=this.best;
    if(take)this.best=frame.sharpness;
    const ready=this.stable>=3&&now-this.start>=200;
    return {state:ready?'ready':'steady',take,reset:false};
  }
}
return {statistics,difference,Gate};
});
