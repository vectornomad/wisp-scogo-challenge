import {writeFileSync} from 'node:fs';
import os from 'node:os';
import {setup,sleep,waitFor,ready,canvasVersion} from './node-adapter.mjs';
function percentile(xs,p){return [...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1];}
function median(xs){const a=[...xs].sort((x,y)=>x-y),n=a.length;return n%2?a[(n-1)/2]:(a[n/2-1]+a[n/2])/2;}
function summary(rows){
  const ok=rows.filter(r=>r.status==='committed'&&r.verified);
  const times=ok.map(r=>r.latencyMs),models=ok.map(r=>r.modelMs);
  const round=x=>x==null?null:+x.toFixed(3);
  return {trials:rows.length,verified_commits:ok.length,failed:rows.length-ok.length,p50_ms:times.length?round(median(times)):null,
    p95_ms:times.length?round(percentile(times,.95)):null,p50_classifier_ms:models.length?round(median(models)):null,
    p95_classifier_ms:models.length?round(percentile(models,.95)):null,
    frames_observed:rows.reduce((a,r)=>a+r.metrics.observed,0),frames_overwritten:rows.reduce((a,r)=>a+r.metrics.overwritten,0)};
}
async function trial(warm,i,delay=0){
  const {scene,runtime,events}=setup({period:33,delay,maxAge:Math.max(500,delay+200)});
  for(let j=0;j<i%3;j++)scene.shuffle();
  const color=['red','green','blue'][i%3];
  try{
    runtime.start({warm});await ready(runtime);
    if(warm)await sleep(35);
    runtime.instruct('click '+color);
    if(!warm){await sleep(33);runtime.observe();}
    await waitFor(()=>events.length>0,4000);
    return {...events[0],verified:scene.counts[color]===1,metrics:{...runtime.metrics}};
  }finally{runtime.stop();}
}
const rows={cold:[],warm:[]};
for(let i=0;i<3;i++){await trial(false,i);await trial(true,i);}
for(let i=0;i<30;i++){
  if(i%2){rows.warm.push(await trial(true,i));rows.cold.push(await trial(false,i));}
  else{rows.cold.push(await trial(false,i));rows.warm.push(await trial(true,i));}
}
// Separate 6 deliberately slow trials to quantify backpressure. The delay is
// artificial and must never be reported as real classifier/model latency.
const stress=[];for(let i=0;i<6;i++)stress.push(await trial(true,i,500));
const result={environment:{platform:os.platform(),arch:os.arch(),release:os.release(),node:process.version,canvas:canvasVersion,cpu:os.cpus()[0]?.model,logical_cpus:os.cpus().length},
  fixture:'Real 480x180 RGBA canvas pixels rendered by @napi-rs/canvas in Node; same shared scene, runtime and worker classifier code as browser demo. In-app counter only.',
  semantics:'Final typed instruction accepted to verified commit event; includes worker messaging, gate and verification; excludes speech, native screen/OS, network, and worker initialization.',
  capture_period_ms:33,artificial_model_delay_ms:0,warmup:'3 excluded trials per mode. Worker ready before each command; classifier is fresh per trial. Alternating mode order; identical layout and target.',
  cold:summary(rows.cold),warm:summary(rows.warm),stress_500ms:summary(stress),raw:{...rows,stress}};
writeFileSync(process.argv[2]??'pixel-benchmark.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({...result,raw:undefined},null,2));
if(result.cold.failed||result.warm.failed||result.stress_500ms.failed)process.exitCode=1;
