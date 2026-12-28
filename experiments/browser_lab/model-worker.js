import {locate} from './model.js';
self.onmessage=async ({data:m})=>{
  try {
    // Stress-only knob, deliberately separate from actual model computation.
    if(m.delay) await new Promise(r=>setTimeout(r,m.delay));
    const start=performance.now();
    const detection=locate({data:new Uint8ClampedArray(m.pixels),width:m.width,height:m.height},m.target);
    self.postMessage({id:m.id,detection,modelMs:performance.now()-start});
  } catch(e) {self.postMessage({id:m.id,error:String(e)});}
};
self.postMessage({ready:true});
