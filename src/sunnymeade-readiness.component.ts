import {PublicationSeat,Receipt,sameSource} from './sunnymeade-publication';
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
  readonly publication=input<()=>PublicationSeat|null>(()=>null);
  readonly saved=signal<Receipt|null>(null);
  readonly pending=signal(false);
  readonly warning=signal('');
  readonly unavailable=signal(false);
  readonly nextAction=computed(()=>{
    const s=this.current(),at=this.clock();
    if(!s)return '';
    if(s.issuedCount===100)return 'Reconcile the 100 original deed coins with custody. Confirm checkout separately before inviting buyers.';
    if(s.issuedCount>0)return 'Stop and reconcile the partial inventory. Do not submit another edition.';
    const vote=s.vote;
    if(vote?.kind==='ISSUANCE'){
      if(vote.closesAt===null)return 'Verify the opening block and confirm the issuance clock on Chia.';
      if(vote.closesAt>=expiresAt)return 'The issuance vote ends outside the first valuation window. Review pricing before proceeding.';
      if(at>=vote.closesAt)return 'Check the confirmed result before closing this vote. Only a ratified edition can proceed to mint review.';
      return 'Collect fresh SGT support for this issuance. The earlier valuation votes do not carry over.';
    }
    if(at>=this.openBefore)return 'Check the issuance history first. A new vote needs another valuation window.';
    if(vote?.kind==='VALUATION')return vote.closesAt!==null && at>=vote.closesAt?
      'Check for a closing receipt. If the vote passed, verify finalization and application before starting issuance.':
      'Prepare the approved documents and 100 funding inputs while voting continues.';
    if(vote)return 'Verify the current ballot and its outcome before another proposal.';
    if(!s.valuationApplied)return 'Check the prior result and confirm the applied valuation on Mainnet.';
    return 'Review the approved edition, collect both seat approvals and confirm SGT sponsorship before the deadline.';
  });
  eligible(){
    const seat=this.publication()(),report=this.local(),status=this.current();
    return seat && report?.hashes && !report.simulation && report.ready===100 &&
      sameSource(report.hashes,seat.source) && status?.valuationApplied && status.issuedCount===0 &&
      !status.vote && status.statutesRevision===1 && status.routes.every(r=>!r.active) &&
      status.checkedAt>=1797288057 && this.clock()<this.openBefore?seat:null;
  }
  async reviewPublication(action:'read'|'prepare'|'sign'){
    const seat=this.eligible(),report=this.local(),session=this.sessionEnd(),ticket=this.ticket,prior=this.saved();
    if(!seat || !report?.hashes || this.pending() || this.busy() || (action==='sign' &&
      (!prior || this.unavailable() || prior.seats.includes(seat.slot))))return;
    const current=()=>this.live && ticket===this.ticket && !!this.eligible() && this.local()===report &&
      this.eligible()?.slot===seat.slot && this.sessionEnd()===session && now()<session &&
      now()<this.openBefore && fresh(this.current()!.checkedAt,now());
    if(!current())return;
    this.pending.set(true);this.warning.set('');
    try{
      const saved=await seat.invoke({action,source:report.hashes,prior:prior??undefined,current});
      if(current()){this.saved.set(saved);this.unavailable.set(false);}
    }catch{
      if(this.live && ticket===this.ticket){
        this.unavailable.set(true);
        this.warning.set('Receipt unavailable. Check Mainnet and reload saved approvals before another wallet request.');
      }
    }finally{if(this.live)this.pending.set(false);}
  }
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
    this.ticket++;this.saved.set(null);this.warning.set('');this.unavailable.set(false);this.raw=undefined;this.resetPar();this.local.set(null);this.fileError.set('');this.readingFile.set(false);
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
