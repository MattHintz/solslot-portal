import { committeeDecision } from './app/utils/committee-agenda';
import {installation} from './committee-installation';
import {CommitteeSigning,CommitteeError} from './committee-signing';
import {FeePlan,checkedFee,xch} from './committee-fee';
import {MainnetOpeningStatus} from './mainnet-holder-opening';
import {HolderVoteTally} from './app/pages/admin/committee/holder-ballot-controls';
type CommitteeSummary={status:MainnetOpeningStatus;counted:null|{packageId:string;requestDigest:string;weight:number;block:number}};
type FeeQuote={state:'FREE'|'SAVED'|'WAITING'|'REVIEW';packageId:string;requestDigest:string;checkedAt:number;
  digest?:string;accountDigest?:string;plan?:FeePlan};
import {Component, DestroyRef, inject, input, OnInit, output, signal} from '@angular/core';
import {centralTime,voteClock} from './mainnet-vote-clock';
import {DatePipe,DecimalPipe} from '@angular/common';
import {HttpClient, HttpHeaders} from '@angular/common/http';
import {firstValueFrom, timeout} from 'rxjs';
import {sha256,toUtf8Bytes} from 'ethers';
import {environment} from './environments/environment';
import {EvmWalletService} from './app/services/evm-wallet.service';
import {NativeFounderWallet,mainnetDigest} from './app/services/native-founder-wallet.service';
import {HolderBallotRequest,HolderSelection,GenerationBallotReview} from './app/services/generation-ballot.service';
import {canonicalConsent} from './app/utils/generation-consent-review';
import {snapshotGenerationReview} from './app/utils/generation-sgt-review';
import {MainnetBallotScope,validateGenerationBallot} from './app/utils/generation-ballot-review';
import {HolderHoldingsPicker,HolderAuthorizationRow} from './app/pages/admin/committee/holder-ballot-controls';
import {GenerationAssetIntentComponent} from './app/components/admin-workspace/generation-asset-intent.component';
import {CommitteeReviewLinkComponent} from './app/components/admin-workspace/committee-review-link.component';
import {MainnetBaseWalletConnect,DeskError} from './app/services/mainnet-base-walletconnect.service';
import {BrowserWallet} from './app/services/browser-wallets';

export type HolderSession={slot?:number;wallet:string;key:string;token:string;expires:number;remote:boolean};
type Catalog={
  generationId:string; network:'mainnet'; checkedAt:number; kind:HolderBallotRequest['kind'];
  expectedInputs:HolderBallotRequest['expectedInputs']; scope:'FROZEN_GENESIS_ROSTER'; truncated:boolean;
  proposalId:string; consentPackageId:string|null; snapshotRoot:string; eligibleSupply:number;
  votingClosesAt:number|null; feeCapMojos:number;
  holdings:Array<HolderSelection & {name:string; amount:number; ownerPuzzleHash:string}>;
};
const now=()=>Math.floor(Date.now()/1000);
const uint=(value:unknown):value is number=>typeof value==='number' && Number.isSafeInteger(value) && value>=0;
function verify(value:unknown):asserts value{
  if(!value)throw new Error('The holder session, proposal or confirmed holdings changed. Reload the review.');
}
import {ballotFee,openingSponsor} from "./app/utils/sunnymeade-opening-sponsor";

export function validateSunnymeadeHoldings(raw:Catalog,scope:MainnetBallotScope,at:number):Catalog{
  const c=snapshotGenerationReview(raw);
  verify(c.network==='mainnet' && c.generationId===scope.generation && c.proposalId===scope.proposal &&
    c.scope==='FROZEN_GENESIS_ROSTER' && uint(c.checkedAt) && Math.abs(c.checkedAt-at)<=90 &&
    uint(c.feeCapMojos) && c.feeCapMojos===ballotFee(scope,c.kind) &&
    (c.kind==='OPEN_PROPOSAL'?c.consentPackageId===scope.publication && c.votingClosesAt===null:
      c.kind==='CAST_VOTE' && c.consentPackageId===null && uint(c.votingClosesAt) && c.votingClosesAt>at) &&
    uint(c.eligibleSupply) && c.eligibleSupply>0 && c.eligibleSupply<=1_000_000 && mainnetDigest(c.snapshotRoot) &&
    c.expectedInputs && [c.expectedInputs.registry,c.expectedInputs.governance,c.expectedInputs.holdings].every(mainnetDigest) &&
    canonicalConsent(c.expectedInputs.components)==='{}' && typeof c.truncated==='boolean' &&
    Array.isArray(c.holdings) && c.holdings.length<=96 && new Set(c.holdings.map(h=>h.coinId)).size===c.holdings.length &&
    c.holdings.every(h=>mainnetDigest(h.coinId) && mainnetDigest(h.vaultLauncherId) && mainnetDigest(h.ownerPuzzleHash) &&
      uint(h.amount) && h.amount>0 && h.amount<=c.eligibleSupply && typeof h.name==='string' && h.name.length<=100));
  return c;
}

@Component({selector:'solslot-mainnet-holder-desk',standalone:true,providers:[CommitteeSigning],imports:[HolderVoteTally,DatePipe,DecimalPipe,HolderHoldingsPicker,HolderAuthorizationRow,GenerationAssetIntentComponent,
  CommitteeReviewLinkComponent],styleUrl:'./app/pages/admin/committee/generation-ballots.component.scss',templateUrl:'./mainnet-holder-desk.html'})
export class MainnetHolderDesk implements OnInit {
  readonly installation=installation;
  readonly localResult=signal(false);
  private signedFile?:Blob;
  private signedFor='';
  private readonly localBlock=new Set<string>();
  private async existingStatus(s:HolderSession):Promise<CommitteeSummary>{
    const scope=this.scope(), p=installation.receipt;
    // The original approval endpoint is limited to the two publishing seats.
    // The remaining holder retains their existing eligible-holdings route.
    if(s.slot===2){
      const c=validateSunnymeadeHoldings(await this.call<Catalog>(s,'GET','/holdings'),scope,now());
      verify(c.kind==='CAST_VOTE' && c.votingClosesAt!==null);
      return {counted:null,status:{stage:'VOTING',votingSeconds:259200,network:'mainnet',generationId:c.generationId,
        packageId:scope.publication,requestDigest:scope.publicationDigest!,proposalId:c.proposalId,checkedAt:c.checkedAt,
        openedAt:c.votingClosesAt-259200,votingClosesAt:c.votingClosesAt,yesWeight:null,requiredVotes:null,
        eligibleSupply:c.eligibleSupply,approvalStage:'READY',approved:null,sponsorHandoff:null}};
    }
    const path=environment.faucetApi+'/valuation/admin/generation/consents/'+scope.publication+'/opening-status';
    const status=await firstValueFrom(this.http.get<MainnetOpeningStatus>(path,{headers:new HttpHeaders({Authorization:'Bearer '+s.token})}).pipe(timeout(70000)));
    this.current(s);
    if(!p || p.proposalId!==scope.proposal || p.generationId!==scope.generation || p.publicationDigest!==scope.publicationDigest)
      return {status,counted:null};
    verify(status.openedAt===p.openedAt && status.votingClosesAt===p.votingClosesAt &&
      status.requiredVotes===p.requiredVotes && status.eligibleSupply===p.eligibleSupply && (status.yesWeight??0)>=p.observedYes);
    const ownerBinding=sha256(toUtf8Bytes([s.key,p.proposalId,p.packageId,p.requestDigest,p.block].join('|')));
    return {status,counted:ownerBinding===p.ownerBinding?
      {packageId:p.packageId,requestDigest:p.requestDigest,weight:p.weight,block:p.block}:null};
  }
  private async fileCheck(s:HolderSession,r:GenerationBallotReview,q:FeeQuote){
    verify(installation.mode==='file' && q.plan && q.accountDigest && mainnetDigest(q.accountDigest) && this.review()===r &&
      !this.localBlock.has(r.packageId) && this.canPrice(r) && q.packageId===r.packageId && q.requestDigest===r.requestDigest &&
      uint(q.checkedAt) && now()>=q.checkedAt && now()-q.checkedAt<=300);
    checkedFee(q.plan,r,now());
    const result=await this.call<{packageId:string;generationId:string;unchanged:boolean}>(s,'POST','/'+r.packageId+'/check-inputs',{});
    verify(result.unchanged===true && result.packageId===r.packageId && result.generationId===r.generationId &&
      this.review()===r && this.canPrice(r) && now()-q.checkedAt<=300);
  }
  async importOffer(r:GenerationBallotReview,field:HTMLInputElement,pin:HTMLInputElement){
    const file=field.files?.[0], expected=pin.value.trim().toLowerCase();
    field.value='';pin.value='';
    await this.run(async s=>{
      this.fee.set(null);
      if(!file || !/^(0x)?[a-f0-9]{64}$/.test(expected) || !file.size || file.size>16384)
        throw new CommitteeError('Enter the operator’s separate SHA-256 code and choose the approved review file.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(sha256(bytes).slice(2)!==expected.replace(/^0x/,''))
        throw new CommitteeError('The file does not match the operator’s code. Nothing was signed.');
      const q=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as FeeQuote;
      verify(q.state==='REVIEW' && mainnetDigest(q.digest));
      await this.observe(s);
      await this.fileCheck(s,r,q);
      this.fee.set(q);
    });
  }
  hasLocalResult(r:GenerationBallotReview){return this.localResult() && r.packageId===this.signedFor;}
  saveFee(r:GenerationBallotReview){
    if(!this.hasLocalResult(r)||!this.signedFile||this.session().expires<=now()||this.review()!==r)return;
    const link=document.createElement('a'), url=URL.createObjectURL(this.signedFile);
    link.download='private-vote-fee-'+r.packageId.slice(2,14)+'.json';link.href=url;
    link.click();window.setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  readonly committee=input(false);
  readonly summary=signal<CommitteeSummary|null>(null);
  readonly sponsor=inject(CommitteeSigning);
  readonly fee=signal<FeeQuote|null>(null);
  readonly xch=xch;
  currentSummary(){
    const report=this.summary();
    return report && this.clock() < this.session().expires && Math.abs(this.clock()-report.status.checkedAt)<=90 ? report:null;
  }
  async refresh(){await this.run(s=>this.observe(s));}
  private async observe(s:HolderSession){
    if(!this.committee())return;
    this.summary.set(null);this.fee.set(null);
    const scope=this.scope();
    const report=installation.mode==='file'?await this.existingStatus(s):await this.call<CommitteeSummary>(s,'GET','/committee');
    const {status:t,counted}=report;
    verify(t.network==='mainnet' && t.proposalId===scope.proposal && t.generationId===scope.generation &&
      t.packageId===scope.publication && t.requestDigest===scope.publicationDigest && uint(t.checkedAt) &&
      Math.abs(t.checkedAt-now())<=90 && t.votingSeconds===259200);
    if(installation.mode==='file' && s.slot===2){
      verify(!counted && t.stage==='VOTING' && t.yesWeight===null && (t.votingClosesAt??0)>now());
    }else if(['VOTING','AWAITING_FINALIZATION','CLOSED','CONFIRMING_OPENING'].includes(t.stage)){
      verify(uint(t.yesWeight)&&uint(t.requiredVotes)&&uint(t.eligibleSupply)&&t.yesWeight<=t.eligibleSupply &&
        t.eligibleSupply<=1000000&&t.requiredVotes>0&&t.requiredVotes<=t.eligibleSupply);
      if(t.stage!=='CONFIRMING_OPENING'){
        verify(uint(t.openedAt)&&t.openedAt>0&&t.openedAt<=t.checkedAt&&t.votingClosesAt===t.openedAt+t.votingSeconds &&
          (t.stage==='VOTING'?t.votingClosesAt>t.checkedAt:t.votingClosesAt<=t.checkedAt));
      }else verify(!t.openedAt&&!t.votingClosesAt);
    }else verify(t.yesWeight===null && t.requiredVotes===null && t.eligibleSupply===null && !counted);
    if(counted)verify(mainnetDigest(counted.packageId)&&mainnetDigest(counted.requestDigest)&&uint(counted.block)&&
      counted.block>0&&uint(counted.weight)&&counted.weight>0&&counted.weight<=(t.yesWeight??0)&&t.stage!=='CONFIRMING_OPENING');
    if(counted){
      this.catalog.set(null);this.review.set(null);this.coins.set([]);
      this.signedFile=undefined;this.localResult.set(false);
    }
    this.summary.set(report);
  }
  private castOpen(){
    if(!this.committee())return true;
    const report=this.currentSummary();
    return !!report && !report.counted && report.status.stage==='VOTING' && (report.status.votingClosesAt??0)>now();
  }
  canPrice(r:GenerationBallotReview){
    return this.committee() && this.castOpen() && r.kind==='CAST_VOTE' && r.stage==='READY' && r.feeCapMojos==='0' &&
      !this.expired(r) && r.holders.length===1 && r.holders[0].context.owner.publicKey===this.session().key;
  }
  private async quote(s:HolderSession,r:GenerationBallotReview){
    verify(this.review()===r && this.canPrice(r));
    const result=await this.call<FeeQuote>(s,'GET','/'+r.packageId+'/fee-review');
    verify(result.packageId===r.packageId && result.requestDigest===r.requestDigest && uint(result.checkedAt) &&
      Math.abs(result.checkedAt-now())<=60 && ['SAVED','FREE','WAITING','REVIEW'].includes(result.state));
    if(result.state==='REVIEW'){
      verify(mainnetDigest(result.accountDigest)&&mainnetDigest(result.digest)&&result.plan);
      checkedFee(result.plan,r,now());
    }
    return result;
  }
  async price(r:GenerationBallotReview){await this.run(async s=>{
    if(this.committee())await this.observe(s);
    if(this.summary()?.counted)return;
    this.fee.set(await this.quote(s,r));
  });}
  async pay(r:GenerationBallotReview){await this.run(async s=>{
    const q=this.fee(), plan=q?.plan;
    verify(q?.state==='REVIEW' && plan && q.accountDigest && q.digest);
    this.fee.set(null);
    const check=async()=>{
      this.current(s);
      await this.observe(s);
      if(installation.mode==='file')return this.fileCheck(s,r,q);
      const fresh=await this.quote(s,r);
      verify(fresh.state==='REVIEW' && fresh.digest===q.digest && fresh.accountDigest===q.accountDigest &&
        canonicalConsent(fresh.plan)===canonicalConsent(plan));
    };
    const signature=await this.sponsor.sage(checkedFee(plan,r,now()),plan.publicKey,q.accountDigest,check);
    this.current(s);verify(this.canPrice(r) && this.review()===r);
    if(installation.mode==='file'){
      this.localBlock.add(r.packageId);
      this.signedFor=r.packageId;
      this.signedFile=new Blob([JSON.stringify({plan,digest:q.digest,signature,holderPackage:r.packageId,requestDigest:r.requestDigest})],{type:'application/json'});
      this.localResult.set(true);
      return;
    }
    const saved=await this.call<FeeQuote>(s,'POST','/'+r.packageId+'/fee-sign',{digest:q.digest,signature});
    verify(saved.state==='SAVED' && saved.digest===q.digest && saved.packageId===r.packageId && saved.requestDigest===r.requestDigest);
    this.fee.set(saved);
  });}
  readonly scope=input.required<MainnetBallotScope>();
  readonly decisionFor=committeeDecision;
  readonly session=input.required<HolderSession>();
  readonly wallets=input.required<BrowserWallet[]>();
  readonly clock=voteClock();
  readonly central=centralTime;
  readonly inline=input(false);
  readonly linkedBallot=input<string|null>(null);
  readonly catalog=signal<Catalog|null>(null);
  readonly coins=signal<string[]>([]);
  readonly review=signal<GenerationBallotReview|null>(null);
  readonly busy=signal(false);readonly message=signal('');readonly error=signal('');
  private readonly http=inject(HttpClient);private readonly native=inject(NativeFounderWallet);
  private readonly evm=inject(EvmWalletService);
  readonly remote=inject(MainnetBaseWalletConnect);
  readonly retryAccess=signal(false);
  readonly expiredLogin=output<void>();
  private active=true;
  constructor(){inject(DestroyRef).onDestroy(()=>{this.active=false;this.signedFile=undefined;this.remote.cancelAccess?.();});}
  ngOnInit(){
    if(this.linkedBallot())void this.restore(this.linkedBallot()!);
    else if(this.inline())void this.load();
    else if(this.committee())void this.refresh();
  }
  private current(s:HolderSession){
    verify(this.active && this.session()===s && s.expires>now() && mainnetDigest(this.scope().publication));
  }
  private async call<T>(s:HolderSession,method:'GET'|'POST',suffix:string,body?:unknown){
    this.current(s);
    const path=environment.faucetApi+'/valuation/admin/generation/consents/'+this.scope().publication+'/holder-ballots'+suffix;
    const result=await firstValueFrom(this.http.request<T>(method,path,{headers:new HttpHeaders({Authorization:'Bearer '+s.token}),body}).pipe(timeout(70000)));
    this.current(s);return result;
  }
  private async run(action:(s:HolderSession)=>Promise<void>){
    if(this.busy())return;
    this.busy.set(true);this.message.set('');this.error.set('');
    const s=this.session(),credential=s.token;
    try{this.current(s);await action(s);}
    catch(e:any){
      if(this.active && e?.status===401 && this.session()===s && credential===s.token)this.expiredLogin.emit();
      if(this.active)this.error.set(e instanceof DeskError || e instanceof CommitteeError?e.message:e?.status===401?'Your holder session expired. Sign in again to resume this review.':
      e?.status===403?'This wallet is not authorized for these holdings.':
      e?.status===503?'Current Mainnet evidence is unavailable. Check the saved review again.':
      e?.error?.detail?.code==='HOLDER_BALLOT_CLOCK_PENDING'?'The clock is awaiting confirmation. Check again shortly.':
      e?.status===409?'The proposal stage or selected holdings changed. Reload the holdings or saved review.':
      [4001,'ACTION_REJECTED'].includes(e?.code)?'You declined the wallet request. The saved holder review can be reopened.':
      'The holder action could not be verified. Reopen the saved review before trying again.');}
    finally{if(this.active)this.busy.set(false);}
  }
  async load(){await this.run(async s=>{
    this.catalog.set(null);this.coins.set([]);
    if(this.committee())await this.observe(s);
    if(this.summary()?.counted || this.summary()?.status.stage==='CONFIRMING_OPENING')return;
    const fresh=validateSunnymeadeHoldings(await this.call<Catalog>(s,'GET','/holdings'),this.scope(),now());
    this.review.set(null);this.catalog.set(fresh);
    if(!this.inline() && new URLSearchParams(location.search).has('ballot')){
      history.replaceState(history.state,'',location.pathname+'?review='+this.scope().publication+'#committee');
    }
  });}
  currentCatalog(){
    const c=this.catalog();this.clock();
    return !!c && c.generationId===this.scope().generation && c.proposalId===this.scope().proposal &&
      this.session().expires>now() && Math.abs(c.checkedAt-now())<=90 && (c.votingClosesAt===null || c.votingClosesAt>now());}
  expired(r:GenerationBallotReview){this.clock();return r.stage==='EXPIRED' || r.expiresAt<=now();}
  sponsored(c:Catalog){return c.kind==='OPEN_PROPOSAL' && this.scope().publicationDigest===openingSponsor.publicationDigest;}
  groupAvailable(){
    const c=this.catalog();
    if(!c || c.kind!=='OPEN_PROPOSAL' || c.truncated || this.sponsored(c) || !this.currentCatalog())return false;
    const rows=c.holdings;
    return rows.length>1 && rows.length<=32 && new Set(rows.map(h=>h.vaultLauncherId)).size===rows.length &&
      rows.reduce((n,h)=>n+h.amount,0)<=c.eligibleSupply;
  }
  selectGroup(){
    if(this.busy() || !this.groupAvailable())return;
    this.coins.set(this.catalog()!.holdings.map(row=>row.coinId));
  }
  pending(r:GenerationBallotReview){
    return r.holders.filter(row=>row.context.owner.publicKey===this.session().key && !this.signed(r,row.request.sgtCoinId)).length;
  }
  next(r:GenerationBallotReview){
    const index=r.holders.findIndex((_,i)=>this.canSign(r,i));
    if(index>=0 && this.review()===r && !this.busy())document.getElementById('holding-'+r.packageId+'-'+index)?.focus();
  }
  toggle(id:string,checked:boolean){
    const h=this.catalog()?.holdings.find(row=>row.coinId===id);
    if(this.busy() || !this.currentCatalog() || !h || checked && (this.coins().length>=32 || this.selected().some(row=>row.vaultLauncherId===h.vaultLauncherId)))return;
    this.coins.update(coins=>checked?[...new Set([...coins,id])]:coins.filter(v=>v!==id));
  }
  selected(){return this.catalog()?.holdings.filter(h=>this.coins().includes(h.coinId))??[];}
  weight(){return this.selected().reduce((weight,h)=>weight+h.amount,0);}
  canPrepare(){
    const c=this.catalog(),rows=this.selected();
    return !!c && (c.kind!=='CAST_VOTE' || this.castOpen()) && this.currentCatalog() &&
      rows.length>0 && rows.length<=32 && new Set(rows.map(h=>h.vaultLauncherId)).size===rows.length &&
      this.weight()<=c.eligibleSupply &&
      (!this.sponsored(c) || (rows.length===1 && rows[0].coinId===openingSponsor.holding && (openingSponsor.terms?.expiresAt??0)>now())) &&
      (c.kind==='CAST_VOTE' || this.weight()>=10000);
  }
  async prepare(){await this.run(async s=>{
    const c=this.catalog();verify(c && this.canPrepare());
    const selected=this.selected().map(({coinId,vaultLauncherId})=>({coinId,vaultLauncherId})).sort((a,b)=>a.coinId.localeCompare(b.coinId));
    const fields={kind:c.kind,generationId:c.generationId,expectedInputs:c.expectedInputs,proposalId:c.proposalId,
      consentPackageId:c.consentPackageId,feeCapMojos:c.feeCapMojos,selected};
    const save=async(key:string)=>{
      const request={...fields,requestKey:'sunnymeade:'+key};
      const saved=validateGenerationBallot(await this.call<GenerationBallotReview>(s,'POST','/prepare',request),this.scope());
      verify(canonicalConsent(saved.request)===canonicalConsent(request) && saved.snapshotRoot===c.snapshotRoot &&
        saved.eligibleSupply===c.eligibleSupply && saved.votingClosesAt===c.votingClosesAt && saved.selectedWeight===this.weight());
      return saved;
    };
    let saved=await save(sha256(toUtf8Bytes(canonicalConsent(fields))).slice(2));
    // A 72-hour ballot can outlive two 24-hour signing packages. Start from
    // the last expired receipt so retries resolve to the same replacement.
    for(let attempt=0;attempt<2 && c.kind==='CAST_VOTE' && saved.stage==='EXPIRED';attempt++){
      saved=await save(saved.packageId.slice(2));
    }
    verify(saved.stage!=='EXPIRED' && saved.expiresAt>now());
    this.fee.set(null);this.review.set(saved);
    this.catalog.set(null);this.coins.set([]);
    if(!this.inline())history.replaceState(history.state,'',this.link(saved.packageId));
    this.message.set('Holder review saved. Copy the link to resume or share it with the other selected holders.');
  });}
  link(id:string){return location.pathname+'?review='+this.scope().publication+'&ballot='+id+'#committee';}
  async restore(id:string){await this.run(async s=>{this.review.set(null);verify(mainnetDigest(id));
    if(this.committee())await this.observe(s);
    if(this.summary()?.counted)return;
    const v=validateGenerationBallot(await this.call<GenerationBallotReview>(s,'GET','/'+id),this.scope());
    verify(v.packageId===id);this.review.set(v);
  });}
  signed(r:GenerationBallotReview,coinId:string){return r.signatures.some(s=>s.coinId===coinId);}
  canSign(review:GenerationBallotReview,index:number){
    const s=this.session(),row=review.holders[index];
    return (review.kind!=='CAST_VOTE' || this.castOpen()) && (review.request.feeCapMojos!==openingSponsor.fee || (openingSponsor.terms?.expiresAt??0)>now()) && s.expires>now() && review.expiresAt>now() && review.stage==='AWAITING_HOLDER_SIGNATURES' &&
      row?.context.owner.publicKey===s.key && !review.signatures.some(v=>v.coinId===row.request.sgtCoinId);
  }
  async allowEthereum(fresh=false){
    await this.run(async s=>{
      verify(s.remote && this.remote.holderAccess(s.wallet)==='permission');
      this.retryAccess.set(false);
      try{
        const saved=await this.remote.enableEthereum(s.wallet,fresh);
        this.current(s);
        this.message.set('Ethereum Mainnet connected. Review your SGT lock when ready.'+
          (saved?'':' This connection can only be used in this tab.'));
      }catch(e){this.retryAccess.set(true);throw e;}
    });
  }
  async copyAccess(){
    const link=this.remote.accessUri();
    if(!link)return;
    try{await navigator.clipboard.writeText(link);this.message.set('Private link copied. Paste it only in your wallet.');}
    catch{this.error.set('Select and copy the private link, then paste it in your wallet.');}
  }
  async sign(index:number,wallet?:BrowserWallet|'walletconnect'){await this.run(async s=>{
    const displayed=this.review();verify(displayed && this.canSign(displayed,index));
    const url='/'+displayed.packageId;
    const review=validateGenerationBallot(await this.call<GenerationBallotReview>(s,'GET',url),this.scope());
    if(canonicalConsent(review)!==canonicalConsent(displayed)){
      // A co-holder may have signed since this page opened. Accept only
      // additional receipts on the exact same review. Never open a wallet here.
      verify(review.signatures.length>displayed.signatures.length &&
        displayed.signatures.every(old=>review.signatures.some(next=>old.coinId===next.coinId && old.signedAt===next.signedAt)) &&
        canonicalConsent({...review,stage:displayed.stage,signatures:displayed.signatures})===canonicalConsent(displayed));
      this.review.set(review);
      this.message.set('New signatures were recorded. Check the updated review before continuing.');
      return;
    }
    verify(this.canSign(review,index));
    const row=review.holders[index],key=row.context.owner.publicKey,coinId=row.request.sgtCoinId;
    const recheck=async()=>{
      this.current(s);verify(this.canSign(review,index));
      const v=await this.call<{packageId:string;generationId:string;unchanged:boolean}>(s,'POST',url+'/check-inputs',{});
      verify(v.unchanged===true && v.packageId===review.packageId && v.generationId===review.generationId && this.canSign(review,index));
    };
    let signature:string;
    if(row.context.owner.authType===1){
      verify(s.wallet==='chia_bls:'+key && !wallet);
      signature=await this.native.signSunnymeadeLock(s.wallet,row.request,row.context,recheck);
    }else if(s.remote){
      verify(wallet==='walletconnect' && s.wallet.toLowerCase()===row.context.owner.address);
      signature=await this.remote.signHolderLock(s.wallet,row.request,row.context,recheck);
      this.current(s);verify(this.remote.holderAccess(s.wallet)==='ready');
    }else{
      verify(wallet && wallet!=='walletconnect' && this.wallets().includes(wallet) && s.wallet.toLowerCase()===row.context.owner.address);
      const address=await this.evm.connectInjected(wallet.provider);this.current(s);verify(address.toLowerCase()===s.wallet.toLowerCase());
      signature=await this.evm.signGenerationSgt(row.request,row.context,recheck,'mainnet');
    }
    this.current(s);verify(this.canSign(review,index));
    const saved=validateGenerationBallot(await this.call<GenerationBallotReview>(s,'POST',url+'/sign',{coinId,signature}),this.scope());
    verify(saved.packageId===review.packageId && saved.requestDigest===review.requestDigest && saved.signatures.some(v=>v.coinId===coinId));
    this.fee.set(null);this.review.set(saved);this.message.set('Your wallet authorization is recorded for this SGT coin.');
  });}
}
