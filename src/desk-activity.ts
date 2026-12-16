import {DestroyRef, NgZone, signal} from '@angular/core';

// Use the server's actual expiry. Only visible human activity can trigger a
// renewal. Timers, polling, wallet callbacks and opening a tab do not count.
export class DeskActivity {
  private last=0;
  private attempted=0;
  private window=0;
  private deadline=0;
  private hardStop=0;
  readonly warning=signal(0);
  readonly renewing=signal(false);
  readonly unavailable=signal(false);
  constructor(zone:NgZone,destroy:DestroyRef,private readonly expire:()=>void,private readonly renew:()=>Promise<void>){
    const activity=(event:Event)=>{
      if(event.isTrusted && !document.hidden && this.deadline){
        this.last=this.time();
        // A phone wallet can background this tab before the next five-second tick.
        if(this.deadline-this.last<=this.window)this.tick();
      }
    };
    const tick=()=>this.tick();
    zone.runOutsideAngular(()=>{
      const interval=window.setInterval(tick,5000);
      for(const name of ['pointerdown','keydown','wheel'])window.addEventListener(name,activity,{passive:true,capture:true});
      document.addEventListener('visibilitychange',tick);
      window.addEventListener('pageshow',tick);
      window.addEventListener('focus',tick);
      destroy.onDestroy(()=>{
        window.clearInterval(interval);
        for(const name of ['pointerdown','keydown','wheel'])window.removeEventListener(name,activity,true);
        document.removeEventListener('visibilitychange',tick);
        window.removeEventListener('pageshow',tick);
        window.removeEventListener('focus',tick);
        this.stop();
      });
    });
  }
  private time(){return Math.floor(Date.now()/1000);}
  start(expires:number){
    this.stop();this.hardStop=this.time()+43200;this.updated(expires);
  }
  updated(expires:number){
    this.deadline=Math.min(expires,this.hardStop);
    this.window=Math.min(300,Math.max(1,Math.floor((this.deadline-this.time())/4)));
    this.warning.set(0);this.last=0;this.attempted=0;this.unavailable.set(false);
    return this.deadline;
  }
  stop(){
    this.hardStop=this.deadline=this.window=this.last=this.attempted=0;
    this.warning.set(0);this.renewing.set(false);this.unavailable.set(false);
  }
  canRenew(){return this.deadline<this.hardStop;}
  tick(){
    if(!this.deadline)return;
    const now=this.time();
    if(this.deadline<=now){this.stop();this.expire();return;}
    if(document.hidden || this.deadline-now>this.window)return;
    if(this.deadline-now<=120 || this.unavailable())this.warning.set(this.deadline);
    if(this.canRenew() && this.last>this.attempted && this.last<=now && now-this.last<=120 &&
        now-this.attempted>=30 && !this.renewing())void this.renew();
  }
  begin(){
    const now=this.time();
    if(this.renewing()||!this.deadline||this.deadline<=now||!this.canRenew()||document.hidden)return false;
    this.attempted=now;this.renewing.set(true);this.unavailable.set(false);return true;
  }
}
