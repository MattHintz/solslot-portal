import {currentReview} from './sunnymeade-next-review';
import {Component,DestroyRef,computed,inject,input,signal} from '@angular/core';
import {DecimalPipe} from '@angular/common';
import {blankSource,check,expiresAt,inspectEdition,inspectFile,maxReviewBytes} from './mainnet-edition-check';
import {centralTime,remaining,voteClock} from './mainnet-vote-clock';
import {fresh,validIssuanceTime,verifyReadiness} from './sunnymeade-readiness';

const now=()=>Math.floor(Date.now()/1000);
@Component({
  standalone:true, selector:'solslot-sunnymeade-readiness', imports:[DecimalPipe],
  templateUrl:'./sunnymeade-readiness.component.html',styleUrl:'./sunnymeade-readiness.component.css',
})
export class SunnymeadeReadiness {
  readonly read=input.required<()=>Promise<unknown>>();
  readonly sessionEnd=input.required<number>();
  readonly clock=voteClock();
  readonly central=centralTime;
  readonly remaining=remaining;
  readonly expiresAt=expiresAt;
  readonly openBefore=expiresAt-259200;
  readonly busy=signal(false);
  readonly readingFile=signal(false);
  readonly error=signal('');
  readonly fileError=signal('');
  readonly snapshot=signal<ReturnType<typeof verifyReadiness>|null>(null);
  readonly current=computed(()=>{
    const s=this.snapshot(), t=this.clock();
    return s && this.sessionEnd()>t && fresh(s.checkedAt,t) &&
      (!s.nextReview || currentReview(s.nextReview,s.checkedAt,t)) && (!s.issuance || validIssuanceTime(s.checkedAt,t))?s:null;
  });
  private readonly blank=inspectEdition(blankSource());
  readonly local=signal<ReturnType<typeof inspectFile>|null>(null);
  readonly report=computed(()=>this.local() ?? this.current()?.issuance ?? this.blank);
  private live=true;
  private ticket=0;
  constructor(){inject(DestroyRef).onDestroy(()=>{this.live=false;this.ticket++;});}
  async refresh(){
    if(this.busy() || this.sessionEnd()<=now())return;
    this.busy.set(true);this.error.set('');this.snapshot.set(null);
    try{
      const raw=await this.read()();
      if(this.live && this.sessionEnd()>now())this.snapshot.set(verifyReadiness(raw,now()));
    }catch{
      if(this.live)this.error.set('Current Mainnet evidence could not be verified. Check again before relying on a deadline or a route.');
    }finally{if(this.live)this.busy.set(false);}
  }
  clearFile(){
    this.ticket++;this.local.set(null);this.fileError.set('');this.readingFile.set(false);
  }
  async inspect(field:HTMLInputElement){
    const file=field.files?.[0];
    field.value='';this.clearFile();
    if(!file || this.sessionEnd()<=now())return;
    const ticket=this.ticket;
    this.readingFile.set(true);
    try{
      check(file.size<=maxReviewBytes);
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
      if(this.live && ticket===this.ticket && this.sessionEnd()>now())this.local.set(inspectFile(text));
    }catch{
      if(this.live && ticket===this.ticket)this.fileError.set('File rejected. Check the Sunnymeade fields, 100 distinct funding parents, allocations and hashes.');
    }finally{if(this.live && ticket===this.ticket)this.readingFile.set(false);}
  }
  downloadBlank(){
    if(this.sessionEnd()<=now())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(blankSource(),null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;link.download='sunnymeade-issuance-template.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}
