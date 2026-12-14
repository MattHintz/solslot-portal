import {currentReview} from './sunnymeade-next-review';
import {Component,DestroyRef,computed,inject,input,signal} from '@angular/core';
import {DecimalPipe} from '@angular/common';
import {blankSource,check,expiresAt,inspectEdition,inspectFile,maxReviewBytes,prepareParCopy} from './mainnet-edition-check';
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
  private raw?:{file:File;text:string;session:number};
  readonly par=signal<ReturnType<typeof prepareParCopy>|null>(null);
  readonly parError=signal('');
  readonly saving=signal(false);
  private live=true;
  private ticket=0;
  constructor(){inject(DestroyRef).onDestroy(()=>{this.live=false;this.clearFile();});}
  ngOnChanges(){this.clearFile();}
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
    this.ticket++;this.raw=undefined;this.resetPar();this.local.set(null);this.fileError.set('');this.readingFile.set(false);
  }
  async inspect(field:HTMLInputElement){
    const file=field.files?.[0];
    field.value='';this.clearFile();
    const session=this.sessionEnd();
    if(!this.live || !file || session<=now())return;
    const ticket=this.ticket;
    this.readingFile.set(true);
    try{
      const text=await this.readLocal(file);
      if(!this.live || ticket!==this.ticket || session!==this.sessionEnd() || session<=now())return;
      const report=inspectFile(text);
      if(!report.wrapped)this.raw={file,text,session};
      this.local.set(report);
    }catch{
      if(this.live && ticket===this.ticket)this.fileError.set('File rejected. Check the Sunnymeade fields, 100 distinct funding parents, allocations and hashes.');
    }finally{if(this.live && ticket===this.ticket)this.readingFile.set(false);}
  }
  private async readLocal(file:File){
    check(file.size<=maxReviewBytes);
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
  }
  resetPar(){
    this.par.set(null);this.parError.set('');this.saving.set(false);
  }
  private selected(){
    const raw=this.raw;
    return this.live && raw && raw.session===this.sessionEnd() && raw.session>now() ? raw : undefined;
  }
  calculatePar(round:string,cents:string){
    this.resetPar();
    const raw=this.selected();
    if(!raw)return;
    try{
      const copy=prepareParCopy(raw.text,round,cents);
      if(this.selected()===raw)this.par.set(copy);
    }catch{
      this.parError.set('Check the complete round ID, positive whole cents and any amounts already in the file. Existing values must match.');
    }
  }
  async downloadPar(round:HTMLInputElement,cents:HTMLInputElement){
    const raw=this.selected(),copy=this.par();
    if(!raw || !copy || this.saving())return;
    const unchanged=()=>this.selected()===raw && this.par()===copy &&
      round.value===copy.pricingRound && cents.value===copy.xchPriceMinor;
    this.saving.set(true);
    try{
      check(unchanged());
      const current=await this.readLocal(raw.file);
      check(unchanged() && current===raw.text);
      // A browser download creates a separate file. No write handle to the selected file is used.
      const filename='sunnymeade-unsigned-par-'+copy.sourceSha256.slice(2,14)+'.json';
      const link=document.createElement('a');
      link.download=raw.file.name.toLowerCase()===filename?'copy-'+filename:filename;
      const url=URL.createObjectURL(new Blob([copy.json],{type:'application/json'}));
      try{link.href=url;link.click();}
      finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }catch{
      if(this.live && this.par()===copy){
        this.resetPar();
        this.parError.set('Could not verify the same inputs. Select the original file again and recalculate.');
      }
    }finally{if(this.par()===copy)this.saving.set(false);}
  }
  downloadBlank(){
    if(this.sessionEnd()<=now())return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(blankSource(),null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;link.download='sunnymeade-issuance-template.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}
