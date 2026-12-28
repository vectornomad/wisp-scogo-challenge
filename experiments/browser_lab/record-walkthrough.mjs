import {setup,sleep,waitFor,ready} from './node-adapter.mjs';
import {writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const out=process.argv[2]??'walkthrough-output';mkdirSync(out,{recursive:true});
const snapshots=[];
function snap(s, title, detail, command=null, event=null){
  const num=String(snapshots.length+1).padStart(2,'0');const filename=num+'.png';
  writeFileSync(join(out,filename),s.scene.canvas.toBuffer('image/png'));
  snapshots.push({image:filename,title,detail,command,event,counts:{...s.scene.counts},revision:s.scene.revision,metrics:{...s.runtime.metrics}});
}
async function expect(s,gen,status){
  await waitFor(()=>s.events.some(e=>e.generation===gen&&e.status===status),5000);
  return s.events.find(e=>e.generation===gen&&e.status===status);
}
const s=setup();
try{
 s.runtime.start(); await ready(s.runtime); await sleep(40);
 snap(s,'01 / Start session','Actual 480 × 180 canvas pixels; green, blue and red are local fixture targets.');
 const g=s.runtime.instruct('click green');const ev=await expect(s,g,'committed');
 assert.equal(s.scene.counts.green,1);
 snap(s,'02 / Verify a typed action','A worker classified the target from the canvas; the gate checked it and incremented exactly one test counter.','click green',ev);
 s.scene.shuffle();await sleep(55);
 const b=s.runtime.instruct('press blue');const ev2=await expect(s,b,'committed');
 assert.deepEqual(s.scene.counts,{red:0,green:1,blue:1});
 snap(s,'03 / Move the controls','The layout changed, then a new instruction found the blue target at its new pixel location.','press blue',ev2);
 s.scene.hide('red');await sleep(55);
 const r=s.runtime.instruct('click red');const ev3=await expect(s,r,'no_valid_target');assert.equal(s.scene.counts.red,0);
 snap(s,'04 / Target absent','A missing fixture target produces a rejection; the red counter remains zero.','click red',ev3);
 s.runtime.stop();
}finally{s.runtime.stop()}
const t=setup({delay:500,maxAge:1000});
try{
 t.runtime.start();await ready(t.runtime);await sleep(40);
 const g=t.runtime.instruct('click red');await sleep(80);t.scene.shuffle();
 const ev=await expect(t,g,'stale_ui');await sleep(550);assert.equal(t.scene.counts.red,0);
 snap(t,'05 / Cancel a stale action','A deliberately injected 500 ms delay makes the race visible. Moving the fixture invalidates the older job.','click red',ev);
 const h=t.runtime.instruct('click green');await sleep(60);t.runtime.stop();
 const ev2=await expect(t,h,'stopped');await sleep(550);assert.deepEqual(t.scene.counts,{red:0,green:0,blue:0});
 snap(t,'06 / Stop before commit','A stopped session cannot commit its in-flight intent. All test counters are unchanged.','click green',ev2);
}finally{t.runtime.stop()}
writeFileSync(join(out,'walkthrough.json'),JSON.stringify({runtime:'Node.js / @napi-rs/canvas / worker_threads',recording:'Actual fixture snapshots and event records from this execution; no browser or OS capture',snapshots},null,2)+'\n');
console.log(JSON.stringify(snapshots.map(s=>({title:s.title,command:s.command,status:s.event?.status,counts:s.counts,latencyMs:s.event?.latencyMs})),null,2));
