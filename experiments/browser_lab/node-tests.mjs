import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,sleep,waitFor,ready} from './node-adapter.mjs';
import {locate} from './model.js';
import {parseIntent} from './runtime.js';
const event=(events,generation,status)=>waitFor(()=>events.some(e=>e.generation===generation&&e.status===status));
async function session(t,options={}){
  const s=setup(options);t.after(()=>s.runtime.stop());
  s.runtime.start();await ready(s.runtime);return s;
}
test('actual pixel classifier locates all targets in rearranged canvas',()=>{
  const {scene}=setup();
  for(let j=0;j<3;j++){scene.shuffle();for(const c of ['red','green','blue']){const d=locate(scene.capture().image,c);assert.equal(scene.hit(d.x,d.y),c);}}
});
test('finite grammar rejects unsupported actions',()=>{
  assert.equal(parseIntent('click the green button'),'green');assert.equal(parseIntent('select red.'),'red');
  for(const phrase of ['open terminal','click red and blue','click red please','click purple',''])assert.equal(parseIntent(phrase),null);
});
test('three verified counter actions commit once each',async t=>{
  const {scene,runtime,events}=await session(t);
  for(const c of ['red','green','blue']){const g=runtime.instruct('click '+c);await event(events,g,'committed');assert.equal(scene.counts[c],1);}
  await sleep(120);assert.equal(runtime.metrics.committed,3);assert.deepEqual(scene.counts,{red:1,green:1,blue:1});
});
test('new visual layout is used after move',async t=>{
  const {scene,runtime,events}=await session(t);scene.shuffle();await sleep(55);
  const g=runtime.instruct('press blue');await event(events,g,'committed');assert.equal(scene.counts.blue,1);
});
test('hidden red is rejected',async t=>{
  const {scene,runtime,events}=await session(t);scene.hide('red');await sleep(55);
  const g=runtime.instruct('click red');await event(events,g,'no_valid_target');assert.equal(scene.counts.red,0);
});
test('invalid phrase has no side effect',async t=>{
  const {scene,runtime,events}=await session(t);assert.equal(runtime.instruct('open a terminal'),null);
  await event(events,1,'invalid_intent');assert.equal(runtime.metrics.committed,0);assert.deepEqual(scene.counts,{red:0,green:0,blue:0});
});
test('revision change cancels old inference',async t=>{
  const {scene,runtime,events}=await session(t,{delay:250,maxAge:800});
  const g=runtime.instruct('click red');scene.shuffle();await event(events,g,'stale_ui');
  await sleep(300);assert.equal(scene.counts.red,0);
  const next=runtime.instruct('click red');await event(events,next,'committed');assert.equal(scene.counts.red,1);
});
test('new intent supersedes older generation',async t=>{
  const {scene,runtime,events}=await session(t,{delay:250,maxAge:800});
  const old=runtime.instruct('click red');await sleep(20);const next=runtime.instruct('click green');
  await event(events,old,'superseded');await event(events,next,'committed');
  assert.equal(scene.counts.red,0);assert.equal(scene.counts.green,1);
});
test('stop cancels in flight and disallows new instructions',async t=>{
  const {scene,runtime,events}=await session(t,{delay:250,maxAge:800});
  const g=runtime.instruct('click red');runtime.stop();await event(events,g,'stopped');
  assert.equal(runtime.instruct('click green'),null);await sleep(300);assert.equal(scene.counts.red,0);assert.equal(runtime.frame,null);
});
test('slow inference overwrites frames, not a frame queue',async t=>{
  const {runtime,events}=await session(t,{delay:350,maxAge:800});
  const g=runtime.instruct('click green');await event(events,g,'committed');assert.ok(runtime.metrics.overwritten>0);
  assert.equal(runtime.metrics.inferences,1);
});
test('forged location rejected at commit',async t=>{
  const {scene,runtime,events}=setup({makeWorker:()=>({postMessage(){},terminate(){}})});t.after(()=>runtime.stop());
  runtime.start({warm:false});runtime.observe();const id=runtime.instruct('click red');
  runtime.receive({id,detection:{target:'red',x:230,y:90},modelMs:0});
  await event(events,id,'invalid_target');assert.equal(scene.counts.red,0);
});
test('final gate rejects moved UI even without observation tick',async t=>{
  const {scene,runtime,events}=setup({makeWorker:()=>({postMessage(){},terminate(){}})});t.after(()=>runtime.stop());
  runtime.start({warm:false});runtime.observe();const id=runtime.instruct('click red');
  const d=locate(scene.capture().image,'red');scene.shuffle();
  runtime.receive({id,detection:d,modelMs:0});
  await event(events,id,'stale_ui');assert.equal(scene.counts.red,0);
});
test('expired response rejected',async t=>{
  const {scene,runtime,events}=setup({delay:100,maxAge:30});t.after(()=>runtime.stop());runtime.start({warm:false});await ready(runtime);runtime.observe();
  const id=runtime.instruct('click red');await event(events,id,'expired');assert.equal(scene.counts.red,0);
});
test('interruption invalidates without dispatching partial speech',async t=>{
  const {scene,runtime,events}=await session(t,{delay:200,maxAge:800});
  const id=runtime.instruct('click blue');runtime.invalidate('interrupted');await event(events,id,'interrupted');
  await sleep(250);assert.equal(scene.counts.blue,0);
});
test('timeout cancels worker and does not retry',async t=>{
  const {scene,runtime,events}=await session(t,{delay:300,timeout:50,maxAge:800});
  const id=runtime.instruct('click blue');await event(events,id,'timeout');await sleep(200);
  assert.equal(scene.counts.blue,0);assert.equal(runtime.metrics.inferences,1);
});
test('duplicate worker reply cannot trigger another action',async t=>{
  const {scene,runtime,events}=await session(t);const id=runtime.instruct('click red');await event(events,id,'committed');
  runtime.receive({id,detection:locate(scene.capture().image,'red'),modelMs:0});assert.equal(scene.counts.red,1);
});
