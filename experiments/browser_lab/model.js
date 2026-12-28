// Small supervised nearest-centroid vision classifier for the demo's three
// deliberately distinct color classes. Not a general-purpose vision model.
const training = {
  red: [[220,64,78],[211,57,70],[230,78,90]],
  green: [[36,155,108],[29,147,100],[49,166,116]],
  blue: [[47,112,220],[39,103,210],[58,125,230]],
};
export const palette = {red:'#dc404e',green:'#249b6c',blue:'#2f70dc'};
export const labels = Object.keys(training);
const centroids = Object.fromEntries(labels.map(label => [label,
  [0,1,2].map(i=>training[label].reduce((s,x)=>s+x[i],0)/training[label].length)]));
function squared(r,g,b,c) {return (r-c[0])**2+(g-c[1])**2+(b-c[2])**2;}
export function locate(image, target) {
  if (!labels.includes(target)) return null;
  // Stride 3 reduces CPU work. Classify actual framebuffer pixels rather than
  // using element IDs or the fixture's layout metadata.
  const {data,width,height}=image;
  let n=0,sx=0,sy=0,minX=width,minY=height,maxX=-1,maxY=-1;
  for(let y=0;y<height;y+=3) for(let x=0;x<width;x+=3){
    const p=(y*width+x)*4;
    const distances=labels.map(l=>squared(data[p],data[p+1],data[p+2],centroids[l]));
    const d=distances[labels.indexOf(target)];
    if(d>35**2 || d!==Math.min(...distances)) continue;
    n++; sx+=x; sy+=y; minX=Math.min(minX,x); maxX=Math.max(maxX,x);
    minY=Math.min(minY,y); maxY=Math.max(maxY,y);
  }
  // Reject missing and non-compact detections (e.g. disconnected lookalikes).
  if(n<30 || n/((maxX-minX+3)*(maxY-minY+3)/9)<0.65) return null;
  return {target,x:Math.round(sx/n),y:Math.round(sy/n),samples:n};
}
