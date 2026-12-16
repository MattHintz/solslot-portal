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

export type HolderSession={wallet:string;key:string;token:string;expires:number;remote:boolean};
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

@Component({selector:'solslot-mainnet-holder-desk',standalone:true,imports:[DatePipe,DecimalPipe,HolderHoldingsPicker,HolderAuthorizationRow,GenerationAssetIntentComponent,
  CommitteeReviewLinkComponent],styleUrl:'./app/pages/admin/committee/generation-ballots.component.scss',templateUrl:'./mainnet-holder-desk.html'})
export class MainnetHolderDesk implements OnInit {
  readonly scope=input.required<MainnetBallotScope>();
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
  constructor(){inject(DestroyRef).onDestroy(()=>{this.active=false;this.remote.cancelAccess?.();});}
  ngOnInit(){
    if(this.linkedBallot())void this.restore(this.linkedBallot()!);
    else if(this.inline())void this.load();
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
      if(this.active)this.error.set(e instanceof DeskError?e.message:e?.status===401?'Your holder session expired. Sign in again to resume this review.':
      e?.status===403?'This wallet is not authorized for these holdings.':
      e?.status===503?'Current Mainnet evidence is unavailable. Check the saved review again.':
      e?.status===409?'The proposal stage or selected holdings changed. Reload the holdings or saved review.':
      [4001,'ACTION_REJECTED'].includes(e?.code)?'You declined the wallet request. The saved holder review can be reopened.':
      'The holder action could not be verified. Reopen the saved review before trying again.');}
    finally{if(this.active)this.busy.set(false);}
  }
  async load(){await this.run(async s=>{
    this.catalog.set(null);this.coins.set([]);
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
    return !!c && this.currentCatalog() &&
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
    this.review.set(saved);
    this.catalog.set(null);this.coins.set([]);
    if(!this.inline())history.replaceState(history.state,'',this.link(saved.packageId));
    this.message.set('Holder review saved. Copy the link to resume or share it with the other selected holders.');
  });}
  link(id:string){return location.pathname+'?review='+this.scope().publication+'&ballot='+id+'#committee';}
  async restore(id:string){await this.run(async s=>{this.review.set(null);verify(mainnetDigest(id));
    const v=validateGenerationBallot(await this.call<GenerationBallotReview>(s,'GET','/'+id),this.scope());
    verify(v.packageId===id);this.review.set(v);
  });}
  signed(r:GenerationBallotReview,coinId:string){return r.signatures.some(s=>s.coinId===coinId);}
  canSign(review:GenerationBallotReview,index:number){
    const s=this.session(),row=review.holders[index];
    return (review.request.feeCapMojos!==openingSponsor.fee || (openingSponsor.terms?.expiresAt??0)>now()) && s.expires>now() && review.expiresAt>now() && review.stage==='AWAITING_HOLDER_SIGNATURES' &&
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
    this.review.set(saved);this.message.set('Your wallet authorization is recorded for this SGT coin.');
  });}
}
