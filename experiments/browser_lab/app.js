import {Scene} from './scene.js';
import {Runtime} from './runtime.js';
const $=id=>document.getElementById(id);
const show=(el,values)=>{el.replaceChildren(...Object.entries(values).map(([k,v])=>{const box=document.createElement('div');box.className='metric';
 const b=document.createElement('b');b.textContent=v;const s=document.createElement('small');s.textContent=k;box.append(b,s);return box;}));};
const scene=new Scene($('surface'),s=>show($('counts'),s.counts));
let runtime=null,recognition=null;
function controls(active){
  $('status').textContent=active?'Observing test window':'Stopped';
  $('status').classList.toggle('active',active);
  $('start').disabled=active;$('stop').disabled=!active;$('send').disabled=!active;$('text').disabled=!active;
  $('voice').disabled=!active||!(window.SpeechRecognition||window.webkitSpeechRecognition);
  $('delay').disabled=active;
}
function report(event){
  const li=document.createElement('li');li.textContent='#'+event.generation+' '+(event.target??'instruction')+' — '+event.status;
  const t=document.createElement('span');t.className='time';t.textContent=event.latencyMs.toFixed(1)+' ms';li.append(t);
  $('events').prepend(li);while($('events').children.length>32)$('events').lastChild.remove();
}
$('start').onclick=()=>{
  $('events').replaceChildren();
  const delay=Number($('delay').value);
  if(!Number.isFinite(delay)||delay<0||delay>1500)return;
  runtime=new Runtime({capture:()=>scene.capture(),hit:(x,y)=>scene.hit(x,y),apply:(x,y,t)=>scene.apply(x,y,t),delay,maxAge:Math.max(500,delay+300),onEvent:report});
  runtime.start();controls(true);
};
function stop(){
  runtime?.stop();const r=recognition;recognition=null;if(r)r.abort();
  $('speechState').textContent='';$('voice').textContent='Enable browser speech';controls(false);
}
$('stop').onclick=stop;
$('intent').onsubmit=e=>{e.preventDefault();runtime?.instruct($('text').value);};
$('shuffle').onclick=()=>scene.shuffle();
$('hide').onclick=()=>scene.hide('red');
$('restore').onclick=()=>scene.hide(null);
$('voice').onclick=()=>{
  if(recognition){const r=recognition;recognition=null;r.abort();$('voice').textContent='Enable browser speech';$('speechState').textContent='Speech disabled';return;}
  const R=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!R||!runtime?.active)return;
  if(!confirm('Enable microphone recognition? Your browser may use an external speech provider.'))return;
  const r=new R();recognition=r;r.lang='en-US';r.continuous=true;r.interimResults=true;
  r.onspeechstart=()=>{if(recognition===r)runtime?.invalidate('interrupted');};
  r.onresult=e=>{if(recognition!==r||!runtime?.active)return;
    for(let i=e.resultIndex;i<e.results.length;i++){const phrase=e.results[i][0].transcript;
      $('speechState').textContent=(e.results[i].isFinal?'Final: ':'Listening: ')+phrase;
      if(e.results[i].isFinal)runtime.instruct(phrase);
    }};
  r.onerror=e=>{$('speechState').textContent='Speech error: '+e.error;};
  r.onend=()=>{if(recognition===r){recognition=null;$('voice').textContent='Enable browser speech';}};
  try{r.start();$('voice').textContent='Disable browser speech';$('speechState').textContent='Requesting microphone access…';}
  catch(e){recognition=null;$('speechState').textContent=String(e);}
};
setInterval(()=>{if(runtime){show($('metrics'),runtime.metrics);if(!runtime.active&&$('start').disabled)stop();}},150);
controls(false);
if(!(window.SpeechRecognition||window.webkitSpeechRecognition))$('speechState').textContent='Speech recognition unavailable in this browser; use typed instructions.';
window.addEventListener('pagehide',stop);
