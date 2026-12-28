import {createRequire} from 'node:module';
import {Worker} from 'node:worker_threads';
import {Scene} from './scene.js';
import {Runtime} from './runtime.js';
const require=createRequire(import.meta.url);
const {createCanvas}=require('@napi-rs/canvas');
export const canvasVersion=require('@napi-rs/canvas/package.json').version;
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));

export function makeWorker(){
  const worker=new Worker(new URL('./node-worker.mjs',import.meta.url));
  const adapter={postMessage:(m,t)=>worker.postMessage(m,t),terminate:()=>worker.terminate()};
  worker.on('message',data=>adapter.onmessage?.({data}));
  worker.on('error',error=>adapter.onerror?.(error));
  return adapter;
}
export function setup(options={}){
  const scene=new Scene(createCanvas(480,180));
  const events=[];
  const runtime=new Runtime({capture:()=>scene.capture(),hit:(x,y)=>scene.hit(x,y),apply:(x,y,t)=>scene.apply(x,y,t),
    makeWorker,onEvent:e=>events.push(e),...options});
  return {scene,runtime,events};
}
export async function waitFor(predicate,ms=3000){
  const end=performance.now()+ms;
  while(!predicate()){if(performance.now()>end)throw Error('timed out awaiting event');await sleep(5);}
}
export async function ready(rt){await waitFor(()=>rt.worker!==null);let done=false;rt.ready.then(()=>done=true);await waitFor(()=>done);}
