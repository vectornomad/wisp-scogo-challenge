import {palette,labels} from './model.js';
export class Scene{
  constructor(canvas,onChanged=()=>{}){
    this.canvas=canvas;this.ctx=canvas.getContext('2d',{willReadFrequently:true});this.onChanged=onChanged;
    this.order=[...labels];this.revision=0;this.counts={red:0,green:0,blue:0};this.hidden=null;this.draw();
  }
  draw(){
    this.revision++;
    const c=this.ctx; c.fillStyle='#131b2a';c.fillRect(0,0,480,180);
    c.font='bold 17px system-ui';c.textAlign='center';c.textBaseline='middle';
    this.rects=this.order.map((target,i)=>({target,x:18+i*155,y:38,w:134,h:103}));
    for(const r of this.rects){
      if(r.target===this.hidden)continue;
      c.fillStyle=palette[r.target];c.fillRect(r.x,r.y,r.w,r.h);
      c.fillStyle='#fff';c.fillText(r.target.toUpperCase(),r.x+r.w/2,r.y+r.h/2);
    }
    this.onChanged(this);
  }
  shuffle(){this.order.push(this.order.shift());this.draw();}
  hide(target){this.hidden=target;this.draw();}
  capture(){return {image:this.ctx.getImageData(0,0,480,180),revision:this.revision};}
  hit(x,y){return this.rects.find(r=>r.target!==this.hidden&&x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h)?.target??null;}
  apply(x,y,target){
    if(this.hit(x,y)!==target)return false;
    const before=this.counts[target];
    this.counts[target]++;
    this.onChanged(this);
    return this.counts[target]===before+1;
  }
}
