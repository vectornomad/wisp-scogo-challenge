// A controlled canvas computer-use agent, not OS automation. One-frame
// mailbox, one in-flight worker, one pending intent, monotonic generations.
export function parseIntent(text) {
  const m=text.trim().toLowerCase().match(/^(?:click|press|select) (?:the )?(red|green|blue)(?: button)?[.!]?$/);
  return m?.[1]??null;
}

export class Runtime {
  constructor({capture,hit,apply,onEvent=()=>{},delay=0,maxAge=500,period=33,timeout=2000,makeWorker=()=>new Worker('./model-worker.js',{type:'module'})}){
    Object.assign(this,{capture,hit,apply,onEvent,delay,maxAge,period,timeout,makeWorker});
    this.active=false;this.generation=0;this.sequence=0;this.frame=null;this.intent=null;
    this.job=null;this.worker=null;this.lastConsumed=0;this.lastCommit=0;this.events=[];
    this.metrics={observed:0,overwritten:0,inferences:0,committed:0,rejected:0,cancelled:0};
  }
  start({warm=true}={}){
    if(this.active) throw Error('already started');
    this.active=true;
    this.spawnWorker();
    if(warm){this.observe();this.timer=setInterval(()=>this.observe(),this.period);}
  }
  spawnWorker(){
    this.worker=this.makeWorker();
    // Ready lets the benchmark exclude worker startup from both conditions.
    this.ready=new Promise(resolve=>{
      this.worker.onmessage=e=>{if(e.data.ready)resolve();else this.receive(e.data);};
      this.worker.onerror=()=>{if(this.job)this.finish('model_error',this.job);this.stop();};
    });
  }
  observe(){
    if(!this.active)return;
    const data=this.capture();
    if(this.frame&&this.frame.sequence!==this.lastConsumed)this.metrics.overwritten++;
    this.frame={...data,sequence:++this.sequence,at:performance.now()};
    this.metrics.observed++;
    // Revision invalidation is detected at the next scheduled observation.
    // The commit gate also reads the actual current UI synchronously.
    if(this.job && this.frame.revision!==this.job.revision)this.cancelJob('stale_ui');
    this.pump();
  }
  instruct(text){
    if(!this.active)return null;
    this.invalidate('superseded');
    const target=parseIntent(text);
    const generation=++this.generation;
    if(!target){
      this.emit({generation,target:null,status:'invalid_intent',latencyMs:0});
      return null;
    }
    this.intent={target,generation,at:performance.now()};
    this.pump();
    return generation;
  }
  invalidate(reason='interrupted'){
    if(this.job)this.cancelJob(reason);
    else if(this.intent)this.emit({generation:this.intent.generation,target:this.intent.target,status:reason,latencyMs:performance.now()-this.intent.at});
    this.intent=null;
  }
  cancelJob(reason){
    const job=this.job;
    if(!job)return;
    // No queue of obsolete requests: terminate the local worker on cancellation.
    this.worker.terminate();
    this.worker=null;
    this.finish(reason,job,false);
    if(this.active){
      this.spawnWorker();
    }
  }
  pump(){
    if(!this.active||!this.worker||this.job||!this.intent||!this.frame)return;
    if(performance.now()-this.frame.at>this.maxAge)return; // await fresh observation
    const f=this.frame,i=this.intent;
    this.lastConsumed=f.sequence;
    const job={id:i.generation,revision:f.revision,observedAt:f.at,intent:i};
    this.job=job;this.metrics.inferences++;
    this.deadline=setTimeout(()=>this.cancelJob('timeout'),this.timeout);
    const pixels=f.image.data.slice().buffer;
    this.worker.postMessage({id:job.id,pixels,width:f.image.width,height:f.image.height,target:i.target,delay:this.delay},[pixels]);
  }
  receive(result){
    const job=this.job;
    if(!job||result.id!==job.id)return; // replies from obsolete generations
    if(!this.active)return this.finish('stopped',job);
    if(!this.intent||this.intent.generation!==job.id)return this.finish('superseded',job);
    if(performance.now()-job.observedAt>this.maxAge)return this.finish('expired',job);
    if(result.error)return this.finish('model_error',job);
    const d=result.detection;
    if(!d||d.target!==job.intent.target)return this.finish('no_valid_target',job);
    // Validation and side effect are synchronous in one JS turn. The trusted
    // fixture revalidates revision, coordinate and current target at commit.
    const current=this.capture();
    if(current.revision!==job.revision)return this.finish('stale_ui',job);
    if(!Number.isInteger(d.x)||!Number.isInteger(d.y)||this.hit(d.x,d.y)!==job.intent.target)return this.finish('invalid_target',job);
    if(this.lastCommit===job.id)return this.finish('duplicate',job);
    const verified=this.apply(d.x,d.y,job.intent.target);
    if(!verified)return this.finish('verification_failed',job);
    this.lastCommit=job.id;
    return this.finish('committed',job,true,result.modelMs);
  }
  finish(status,job,pump=true,modelMs=null){
    clearTimeout(this.deadline);
    this.job=null;
    if(this.intent?.generation===job.id)this.intent=null;
    this.emit({generation:job.id,target:job.intent.target,revision:job.revision,status,
      latencyMs:performance.now()-job.intent.at,modelMs});
    if(pump)this.pump();
  }
  emit(event){
    if(event.status==='committed')this.metrics.committed++;
    else if(['stale_ui','superseded','interrupted','stopped'].includes(event.status))this.metrics.cancelled++;
    else this.metrics.rejected++;
    this.events.push(event);
    if(this.events.length>32)this.events.shift();
    this.onEvent(event);
  }
  stop(){
    if(!this.active)return;
    this.active=false;
    clearInterval(this.timer);clearTimeout(this.deadline);
    this.invalidate('stopped');
    this.worker?.terminate();this.worker=null;
    this.frame=null;this.intent=null;
  }
}
