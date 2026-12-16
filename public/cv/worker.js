/* Classic worker: OpenCV's UMD build requires importScripts. All Mats are local
 * to a job and disposed before its result is transferred to the caller. */
let cv;
const ready = (async () => {
  importScripts('../opencv/opencv.js');
  cv = self.cv;
  if (typeof cv?.then === 'function' && !cv.Mat) await new Promise((resolve, reject) => cv.then(() => resolve(), reject));
  if (!cv?.Mat) throw new Error('OpenCV failed to initialize');
  self.postMessage({ type: 'ready' });
})().catch(() => { self.postMessage({ type: 'unavailable' }); });

function inputMat(payload) {
  const mat = new cv.Mat(payload.height, payload.width, cv.CV_8UC4);
  mat.data.set(payload.data);
  return mat;
}
function order(points) {
  const center = points.reduce((a,p)=>({x:a.x+p.x/4,y:a.y+p.y/4}),{x:0,y:0});
  points.sort((a,b)=>Math.atan2(a.y-center.y,a.x-center.x)-Math.atan2(b.y-center.y,b.x-center.x));
  let first=0;
  for(let i=1;i<4;i++) if(points[i].x+points[i].y<points[first].x+points[first].y) first=i;
  return [0,1,2,3].map(i=>points[(first+i)%4]);
}
function findQuad(mask, width, height) {
  const contours = new cv.MatVector(), hierarchy = new cv.Mat();
  let best=null, maxArea=width*height*.15;
  try {
    cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for(let i=0;i<contours.size();i++) {
      const contour=contours.get(i), hull=new cv.Mat(), poly=new cv.Mat();
      try {
        cv.convexHull(contour,hull,false,true);
        const area=cv.contourArea(hull);
        if(area<=maxArea || area>=width*height*.98) continue;
        cv.approxPolyDP(hull,poly,.02*cv.arcLength(hull,true),true);
        if(poly.rows!==4) continue;
        const raw=poly.data32S, points=order(Array.from({length:4},(_,j)=>({x:raw[j*2],y:raw[j*2+1]})));
        const valid=points.every((p,j)=>{const a=points[(j+3)%4],b=points[(j+1)%4];const ux=a.x-p.x,uy=a.y-p.y,vx=b.x-p.x,vy=b.y-p.y;const den=Math.hypot(ux,uy)*Math.hypot(vx,vy);return den>0 && Math.abs((ux*vx+uy*vy)/den)<.6;});
        if(valid){maxArea=area;best=points;}
      } finally { contour.delete(); hull.delete(); poly.delete(); }
    }
  } finally { contours.delete(); hierarchy.delete(); }
  return best;
}
function detect(payload) {
  const src=inputMat(payload), scaled=new cv.Mat(), gray=new cv.Mat(), blur=new cv.Mat(), mask=new cv.Mat(), kernel=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(3,3));
  try {
    const scale=Math.min(1,500/Math.max(payload.width,payload.height)), w=Math.max(1,Math.round(payload.width*scale)),h=Math.max(1,Math.round(payload.height*scale));
    cv.resize(src,scaled,new cv.Size(w,h),0,0,cv.INTER_AREA);
    cv.cvtColor(scaled,gray,cv.COLOR_RGBA2GRAY); cv.GaussianBlur(gray,blur,new cv.Size(5,5),0);
    cv.Canny(blur,mask,50,150);cv.dilate(mask,mask,kernel);
    let q=findQuad(mask,w,h);
    if(!q){ cv.threshold(blur,mask,0,255,cv.THRESH_BINARY+cv.THRESH_OTSU);cv.morphologyEx(mask,mask,cv.MORPH_CLOSE,kernel);q=findQuad(mask,w,h); }
    return q?.map(p=>({x:p.x/(scale*payload.width),y:p.y/(scale*payload.height)})) || null;
  } finally {src.delete();scaled.delete();gray.delete();blur.delete();mask.delete();kernel.delete();}
}
function warp(payload) {
  const src=inputMat(payload), out=new cv.Mat();
  const q=payload.corners || [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
  const input=cv.matFromArray(4,1,cv.CV_32FC2,q.flatMap(p=>[p.x*payload.width,p.y*payload.height]));
  const output=cv.matFromArray(4,1,cv.CV_32FC2,[0,0,payload.outWidth,0,payload.outWidth,payload.outHeight,0,payload.outHeight]);
  let transform;
  try {
    transform=cv.getPerspectiveTransform(input,output);
    cv.warpPerspective(src,out,transform,new cv.Size(payload.outWidth,payload.outHeight),cv.INTER_CUBIC,cv.BORDER_REPLICATE);
    return {data:new Uint8ClampedArray(out.data),width:out.cols,height:out.rows};
  } finally {src.delete();out.delete();input.delete();output.delete();transform?.delete();}
}
function flatten(ch) {
  const small=new cv.Mat(), bg=new cv.Mat(), full=new cv.Mat(), out=new cv.Mat();
  const kernel=cv.getStructuringElement(cv.MORPH_ELLIPSE,new cv.Size(15,15));
  try {
    const ratio=Math.min(1,600/Math.max(ch.cols,ch.rows));
    cv.resize(ch,small,new cv.Size(Math.max(1,Math.round(ch.cols*ratio)),Math.max(1,Math.round(ch.rows*ratio))),0,0,cv.INTER_AREA);
    cv.morphologyEx(small,bg,cv.MORPH_CLOSE,kernel);cv.medianBlur(bg,bg,21);
    cv.resize(bg,full,new cv.Size(ch.cols,ch.rows),0,0,cv.INTER_LINEAR);
    cv.divide(ch,full,out,255);
    return out;
  } catch(e) {out.delete();throw e;}
  finally {small.delete();bg.delete();full.delete();kernel.delete();}
}
function enhance(payload) {
  const src=inputMat(payload), up=new cv.Mat(), rgb=new cv.Mat(), channels=new cv.MatVector(), merged=new cv.Mat(), output=new cv.Mat(), blurred=new cv.Mat(), rgba=new cv.Mat();
  const flats=[];
  try {
    const scale=payload.upscale ? Math.min(2,Math.max(1,3000/Math.max(payload.width,payload.height))) : 1;
    const w=Math.max(1,Math.round(payload.width*scale)), h=Math.max(1,Math.round(payload.height*scale));
    cv.cvtColor(src,rgb,cv.COLOR_RGBA2RGB);
    if(scale>1) cv.resize(rgb,rgb,new cv.Size(w,h),0,0,cv.INTER_CUBIC);
    if(payload.filter==='bw') {
      cv.cvtColor(rgb,up,cv.COLOR_RGB2GRAY);
      const flat=flatten(up);
      try { cv.threshold(flat,output,0,255,cv.THRESH_BINARY+cv.THRESH_OTSU); }
      finally { flat.delete(); }
      cv.cvtColor(output,rgba,cv.COLOR_GRAY2RGBA);
    } else {
      cv.split(rgb,channels);
      for(let i=0;i<3;i++) { const ch=channels.get(i);try {flats.push(flatten(ch));} finally {ch.delete();} }
      const vec=new cv.MatVector();try {flats.forEach(ch=>vec.push_back(ch));cv.merge(vec,merged);} finally {vec.delete();}
      const lut=new cv.Mat(1,256,cv.CV_8UC1);
      try {lut.data.set(Uint8ClampedArray.from({length:256},(_,v)=>(v-60)*255/160));cv.LUT(merged,lut,output);}finally{lut.delete();}
      cv.GaussianBlur(output,blurred,new cv.Size(0,0),1.5);cv.addWeighted(output,1.8,blurred,-.8,0,output);cv.cvtColor(output,rgba,cv.COLOR_RGB2RGBA);
    }
    return {data:new Uint8ClampedArray(rgba.data),width:w,height:h};
  } finally {src.delete();up.delete();rgb.delete();channels.delete();merged.delete();output.delete();blurred.delete();rgba.delete();flats.forEach(m=>m.delete());}
}
self.onmessage=async event=>{
  await ready;
  const {id,op,payload}=event.data;
  try {
    if(!cv?.Mat) throw new Error('OpenCV unavailable');
    const result=op==='detect'?{corners:detect(payload)}:op==='enhance'?enhance(payload):op==='warp'?warp(payload):null;
    if(!result) throw new Error('Unknown operation');
    self.postMessage({id,ok:true,result},result.data?[result.data.buffer]:[]);
  } catch(error){self.postMessage({id,ok:false,error:String(error?.message || error)});}
};
