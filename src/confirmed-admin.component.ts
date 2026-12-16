import { selectedCommitteeBill, committeeDecision } from './app/utils/committee-agenda';
import {Command,Receipt,Source,PublicationSeat,verifyPublication,sameSource,openBefore} from './sunnymeade-publication';
import {SunnymeadeReadiness} from './sunnymeade-readiness.component';
import {generation as sunnymeadeGeneration} from './mainnet-edition-check';
import {MainnetBaseWalletConnect} from './app/services/mainnet-base-walletconnect.service';
import {DeskActivity} from './desk-activity';
import {Component,DestroyRef,NgZone,inject,input,signal} from '@angular/core';
import {HttpClient,HttpHeaders} from '@angular/common/http';
import {DatePipe} from '@angular/common';
import {firstValueFrom,timeout} from 'rxjs';
import {computeAddress,getAddress} from 'ethers';
import {openingSponsor} from './app/utils/sunnymeade-opening-sponsor';
import {pins} from './environments/founder-build-pins';
import {environment} from './environments/environment';
import {NativeFounderWallet,mainnetDigest} from './app/services/native-founder-wallet.service';
import {ConfirmedAdminPins,canonicalConsent,validateSelectedConsent} from './app/utils/generation-consent-review';
import {verifyIdentitySpend,NativeIdentityChallenge} from './app/utils/mainnet-identity-spend';
import {GenerationConsentReview} from './app/services/generation-consent.service';
import {initializeVerifiedChiaRuntime,verifiedChiaRuntime} from './app/utils/verified-chia-runtime';
import {EvmWalletService} from './app/services/evm-wallet.service';
import {BrowserWallet,watchBrowserWallets} from './app/services/browser-wallets';
import {GenerationSolsBatchesComponent} from './app/components/admin-workspace/generation-sols-batches.component';
import {GenerationSolsBatchesService, MAINNET_BATCH_ADMIN} from './app/services/generation-sols-batches.service';
import {governedBillLabel} from './app/utils/generation-governed-bill';
import {HolderVoteTally} from './app/pages/admin/committee/holder-ballot-controls';
import {GenerationAssetIntentComponent} from './app/components/admin-workspace/generation-asset-intent.component';
import {CommitteeReviewLinkComponent} from './app/components/admin-workspace/committee-review-link.component';
import {MainnetHolderDesk} from './mainnet-holder-desk.component';
import {MainnetOpeningStatus, validateOpeningStatus} from './mainnet-holder-opening';
import {CommunityRequest, communityFetch, DESK_COMMUNITY_ENABLED, ProjectCommunity} from './project-community.component';

type Auth={wallet:string;key:string;slot:number;token:string;expires:number;remote:boolean};
type ValuationConfig={
  proposalId:string;
  requestDigest:string;
  request:Pick<GenerationConsentReview['request'],'coadministratorSlot'|'feeCapMojos'>;
};
const now=()=>Math.floor(Date.now()/1000);
const check=(ok:unknown)=>{if(!ok)throw new Error('This review or wallet changed. Refresh your saved approvals before signing.');};
export function operationalPins():ConfirmedAdminPins|null{
  const p=(pins as {confirmed?:ConfirmedAdminPins}).confirmed;
  return p && environment.chiaNetwork==='mainnet' && environment.eip712ChainId===8453 && p.generation===environment.founderEnrollment.ceremony &&
    [p.generation,p.anchor,p.preparation,p.source,p.authority].every(mainnetDigest) && p.identities?.length===3 && p.identities.every(mainnetDigest) && p.daily?.length===3?p:null;
}
function baseChallenge(owner:string,nonce:string,at:number,gen:string){
  const fields=(v:string[][])=>v.map(([name,type])=>({name,type}));
  return {primaryType:'SolslotAdminLogin',domain:{name:'Solslot Protocol',version:'2',chainId:8453},
    types:{EIP712Domain:fields([['name','string'],['version','string'],['chainId','uint256']]),SolslotAdminLogin:fields([
      ['owner','address'],['nonce','bytes32'],['issuedAt','uint256'],['authType','string'],['scope','string'],['generationId','bytes32']])},
    message:{owner:getAddress(owner),nonce,issuedAt:at,authType:'evm',scope:'admin',generationId:gen}};
}
@Component({
  selector:'solslot-confirmed-approvals', standalone:true, templateUrl:'./confirmed-admin.html',
  imports:[DatePipe,SunnymeadeReadiness,GenerationSolsBatchesComponent,MainnetHolderDesk,GenerationAssetIntentComponent,CommitteeReviewLinkComponent,HolderVoteTally,ProjectCommunity],
  providers:[GenerationSolsBatchesService, {provide:MAINNET_BATCH_ADMIN, useFactory: () => {
    const desk = inject(ConfirmedAdmin);
    return { generation: () => desk.config()?.generation ?? null, jwt: () => desk.batchJwt() };
  }}],
})
export class ConfirmedAdmin {
  readonly remote=inject(MainnetBaseWalletConnect);readonly native=inject(NativeFounderWallet);readonly evm=inject(EvmWalletService);
  readonly config=operationalPins;readonly busy=signal(false);readonly error=signal('');readonly notice=signal('');readonly wallets=signal<BrowserWallet[]>([]);
  readonly sponsor=openingSponsor;
  readonly valuation=(pins as {valuation?:ValuationConfig}).valuation;
  readonly rows=signal<GenerationConsentReview[]>([]);readonly chosen=signal<GenerationConsentReview|null>(null);
  readonly seat=signal<number|null>(null);
  readonly opening=signal<MainnetOpeningStatus|null>(null);
  readonly openingBusy=signal(false);
  readonly openingError=signal('');
  private openingRequest=0;
  readonly holderDesk=input(false);
  get linkedBallot(){return new URLSearchParams(location.search).get('ballot');}
  holderSession(){return this.session;}
  holderScope(){
    const v=this.valuation,generation=this.config()?.generation,publication=this.linkedPackage;
    if(!generation || !mainnetDigest(publication) || !v || !mainnetDigest(v.proposalId) || !Number.isSafeInteger(v.request.feeCapMojos))return null;
    return {generation,publication,publicationDigest:v.requestDigest,proposal:v.proposalId,feeCapMojos:v.request.feeCapMojos};
  }
  linkedPackage=new URLSearchParams(location.search).get('review');
  readonly showBatches=signal(false);
  readonly communityEnabled=inject(DESK_COMMUNITY_ENABLED);
  readonly propertiesDesk = input(false);
  private loginId=0;
  private previousHolder?:boolean;
  private previousProperties?:boolean;
  ngOnChanges() {
    if(this.previousHolder!==undefined && this.previousHolder!==this.holderDesk()){
      if(this.previousProperties || this.propertiesDesk())this.clearAuth();
      this.linkedPackage=new URLSearchParams(location.search).get('review');
      // The caller checks session object identity again after each async operation.
      // Keep the verified seat but invalidate unfinished actions from the old view.
      ++this.epoch;this.clearOpening();this.chosen.set(null);this.rows.set([]);this.showBatches.set(false);
      if(this.session){
        if(this.session.expires<=now()){this.expire();return;}
        const stale=this.session;this.session={...stale};
        stale.token='';stale.expires=0;
      }
    }
    this.previousHolder=this.holderDesk();this.previousProperties=this.propertiesDesk();
    this.error.set('');
    this.notice.set('');
    if (this.seat() && !this.holderDesk() && !this.propertiesDesk()) void this.refresh();
  }
  readonly communityRequest: CommunityRequest = async (project, action, signal, media) => {
    const session = this.selected(this.session);
    const permitted = () => this.communityEnabled() && this.propertiesDesk() && !this.holderDesk() &&
      this.seat() === session.slot + 1 && this.selected(session) === session;
    if (!permitted()) throw 403;
    const result = await communityFetch(project, action, signal, {Authorization: 'Bearer ' + session.token}, media);
    if (!permitted()) throw 403;
    return result;
  };
  readinessSessionEnd(){
    const s=this.session,p=this.config();
    return s && p && !this.propertiesDesk() && !this.holderDesk() && s.expires>now() &&
      this.seat()===s.slot+1 && p.daily?.[s.slot]===s.key && p.generation===sunnymeadeGeneration &&
      this.valuation?.requestDigest===openingSponsor.publicationDigest ? s.expires : null;
  }
  readonly readReadiness=async():Promise<unknown>=>{
    const s=this.selected(this.session);
    check(this.readinessSessionEnd());
    const result=await this.request('GET','/admin/generation/sunnymeade/readiness',null,s);
    this.selected(s);
    check(this.readinessSessionEnd());
    return result;
  };
  // No activation by URL, loaded worksheet, response or wallet.
  readonly editionPin=(pins as {sunnymeadePublication?:Source}).sunnymeadePublication;
  readonly publicationSeat=():PublicationSeat|null=>{
    const source=this.editionPin,slot=this.session?.slot;
    if(!source || !sameSource(source,source) || !this.readinessSessionEnd() || (slot!==0&&slot!==1))return null;
    return {source,slot,invoke:this.publicationAction};
  };
  readonly publicationAction=async(cmd:Command):Promise<Receipt>=>{
    const s=this.selected(this.session), pins=this.config()!, seat=this.publicationSeat();
    const usable=()=>{
      this.selected(s);
      check(seat && this.readinessSessionEnd() && this.config()?.generation===pins.generation &&
        now()<openBefore && sameSource(seat.source,cmd.source) && cmd.current());
    };
    usable();
    check(!this.busy());this.busy.set(true);
    const path='/admin/generation/sunnymeade/publication';
    const read=async(method:'GET'|'POST',suffix='',body:unknown=null)=>{
      usable();
      const result=await this.request(method,path+suffix,body,s);
      usable();
      const receipt=verifyPublication(result,pins,cmd.source,now());
      if(cmd.prior)check(receipt.packageId===cmd.prior.packageId && cmd.prior.seats.every(slot=>receipt.seats.includes(slot)));
      return receipt;
    };
    try{
      if(cmd.action==='prepare'){
        const {sourceSha256,billHash,editionHash}=cmd.source;
        return await read('POST','/prepare',{sourceSha256,billHash,editionHash});
      }
      const fresh=await read('GET');
      if(cmd.action==='read')return fresh;
      check(cmd.action==='sign' && cmd.prior && fresh.packageId===cmd.prior.packageId &&
        canonicalConsent(fresh.publication)===canonicalConsent(cmd.prior!.publication));
      if(fresh.seats.includes(s.slot))return fresh;
      const r=fresh.publication,c=r.challenges[s.slot];
      const live=()=>{usable();check(s.key===c.publicKey && s.slot===c.slot && now()>=fresh.checkedAt &&
        now()-fresh.checkedAt<=30 && now()<r.expiresAt);};
      live();
      let signature:string;
      if(s.wallet.startsWith('chia_bls:')){
        await initializeVerifiedChiaRuntime();live();
        const spend=verifyIdentitySpend(c as unknown as NativeIdentityChallenge,r.identityCoins[s.slot],
          r.authorityPuzzleHash,r.authorityDelegatedHash,verifiedChiaRuntime());
        live();signature=await this.native.signIdentitySpend(s.wallet,spend);
      }else{
        check(c.typedData && this.evm.address()?.toLowerCase()===s.wallet && computeAddress(c.publicKey).toLowerCase()===s.wallet);
        if(s.remote)this.remote.assertAccount(s.wallet);
        live();signature=await this.evm.signAuthorityV3ChiaAction(c.typedData,{coinId:c.coinId,
          delegatedPuzzleHash:c.delegatedPuzzleHash,compressedPubkey:c.publicKey});
        check(this.evm.address()?.toLowerCase()===s.wallet);
        if(s.remote)this.remote.assertAccount(s.wallet);
      }
      live();
      const saved=await read('POST','/sign',{packageId:fresh.packageId,signature});
      check(saved.seats.includes(s.slot) && fresh.seats.every(slot=>saved.seats.includes(slot)));
      return saved;
    }finally{if(this.session===s)this.busy.set(false);}
  };
  batchJwt(){return this.selected(this.session).token;}
  readonly billLabel=governedBillLabel;
  private http=inject(HttpClient);private session?:Auth;private epoch=0;
  readonly activity=new DeskActivity(inject(NgZone),inject(DestroyRef),()=>this.expire(),()=>this.renew());
  readonly trust=signal(this.native.deskPairing?.trusted() || this.remote.deskPairing?.trusted() || false);
  readonly storageWarning=signal(false);
  readonly chooseWallet=signal(false);
  readonly retryWallet=signal<'sage'|'walletconnect'|null>(null);
  constructor(){
    const d=inject(DestroyRef);
    d.onDestroy(watchBrowserWallets(ws=>this.wallets.set(ws)));
    const lost=()=>{
      this.clearAuth();
      this.error.set('Wallet disconnected. Sign in with the same account to reopen this review.');
    };
    if(this.remote.onDeskLost)d.onDestroy(this.remote.onDeskLost(()=>{if(this.session?.remote)lost();}));
    if(this.native.onDeskLost)d.onDestroy(this.native.onDeskLost(()=>{if(this.session?.wallet.startsWith('chia_bls:'))lost();}));
    d.onDestroy(()=>this.clearAuth());
  }
  savedWallet(){
    const sage=this.native.deskPairing?.saved(),base=this.remote.deskPairing?.saved();
    return sage&&base?'Sage and Base':sage?'Sage':base?'Base WalletConnect':'';
  }
  private remember(connection:NativeFounderWallet|MainnetBaseWalletConnect){
    this.storageWarning.set(!connection.rememberDesk(this.trust()));
  }
  expire(){
    this.clearAuth();
    this.error.set('Your sign-in ended. Sign in again to check the saved review before signing anything else.');
  }
  async renew(){
    const s=this.session;
    if(!s || this.propertiesDesk() || !this.activity.begin())return;
    const prior=s.token,expires=s.expires,scope=this.config()?.generation,login=this.loginId;
    // Only a verified token may replace this one, even if a view switch,
    // account change, logout or expiry races the two server reads.
    const current=()=>this.loginId===login && this.session?.token===prior && this.session.expires===expires &&
      this.session.slot===s.slot && this.session.wallet===s.wallet && this.session.key===s.key;
    const valid=()=>{
      check(current() && now()<expires && scope && this.config()?.generation===scope && this.config()?.daily[s.slot]===s.key);
      if(s.remote)this.remote.assertAccount(s.wallet);
      if(!s.wallet.startsWith('chia_bls:'))check(this.evm.address()?.toLowerCase()===s.wallet);
      else this.native.assertDeskWallet(s.wallet);
    };
    try{
      valid();
      const a=await this.request('POST','/admin/auth/refresh',null,s);
      valid();
      check(a?.authority_slot===s.slot && a.compressed_pubkey===s.key && typeof a.jwt==='string' &&
        a.jwt.length>0 && a.jwt!==prior && Number.isSafeInteger(a.expires_at) &&
        a.expires_at>expires && a.expires_at<=now()+43200);
      const next={...s,token:a.jwt,expires:a.expires_at};
      const verified=await this.request('GET','/admin/auth/session',null,next);
      valid();
      check(verified?.active===true && verified.owner===s.wallet && verified.authority_slot===s.slot);
      const session=this.session!;
      session.token=next.token;
      session.expires=this.activity.updated(next.expires);
      this.activity.renewing.set(false);
    }catch(e:any){
      if(!current())return;
      this.activity.renewing.set(false);
      if(expires>now() && (e?.status===0||e?.status===429||e?.status>=500||e?.name==='TimeoutError')){
        this.activity.unavailable.set(true);
      }else this.expire();
    }
  }
  private async request(method:'GET'|'POST',path:string,body:unknown=null,s?:Auth){
    const headers=s?new HttpHeaders({Authorization:'Bearer '+s.token}):undefined;
    const scopedPath=this.valuation ? environment.faucetApi+'/valuation'+path : environment.faucetApi+path;
    const deadline=path.endsWith('/collection-valuation/prepare') || path.startsWith('/admin/generation/sunnymeade/') ? 70_000 : 25_000;
    return await firstValueFrom(this.http.request<any>(method,scopedPath,{body,headers}).pipe(timeout(deadline)));
  }
  private selected(s?:Auth){
    check(s&&this.session===s&&s.expires>now()&&this.config());return s!;
  }
  private async run(f:()=>Promise<void>){
    if(this.busy())return; const ticket=this.epoch,credential=this.session?.token;
    this.busy.set(true);this.error.set('');this.notice.set('');
    try{await f();}catch(e:any){if(ticket===this.epoch){
      if((e?.status===401 && credential===this.session?.token) || (this.session && this.session.expires<=now()))this.clearAuth();
      this.error.set(this.propertiesDesk() ? 'Could not sign in to Properties. Try again with your enrolled administrator wallet.' : e?.status===401?'Your session expired. Sign in to check your saved approvals.': e?.status===503?
      'Confirmed mainnet records are unavailable. No approval was recorded.':e?.status===403?'This wallet is not assigned to the review.':
      e instanceof Error && !('status' in e)?e.message:'The desk could not confirm the result. Check saved approvals before trying again.');}}
    finally{
      this.busy.set(false);
      if(ticket!==this.epoch && this.session && !this.holderDesk() && !this.propertiesDesk())void this.refresh();
    }
  }
  async login(browser?:BrowserWallet|'walletconnect',fresh=false){
    if(this.session)return;
    await this.run(async()=>{
    const p=this.config(),epoch=this.epoch;check(p);const remote=browser==='walletconnect';if(browser && !remote)check(this.wallets().includes(browser));
    this.retryWallet.set(null);
    if(!remote)this.remote.reset(true);if(browser)this.native.reset(true);
    let wallet:string;
    try{
      if(remote){
        const connection=fresh?await this.remote.connect(true,true):await this.remote.connect(!this.propertiesDesk());
        wallet=(await this.evm.connectMainnetPairedProvider(connection)).toLowerCase();
      }else if(browser)wallet=(await this.evm.connectInjected(browser.provider)).toLowerCase();
      else wallet=fresh?await this.native.connect('sage','',true,true,true):await this.native.connect('sage','',true,!this.propertiesDesk());
    }catch(error){
      if(this.epoch===epoch && !this.propertiesDesk() && (remote||!browser) && this.savedWallet())
        this.retryWallet.set(remote?'walletconnect':'sage');
      throw error;
    }
    const slot=p!.daily.findIndex(k=>k.length===98?'chia_bls:'+k===wallet:computeAddress(k).toLowerCase()===wallet);
    check(slot>=0&&epoch===this.epoch);const auth_type=browser?'evm':'chia_bls';
    const c=await this.request('POST','/admin/auth/challenge',{owner:wallet,auth_type});check(epoch===this.epoch && mainnetDigest(c.nonce) && c.expires_at>now() && c.expires_at<=now()+610);
    let signature:string;
    if(!browser){
      check(c.typed_data==null && c.typedData==null);
      signature=await this.native.sign({...c,typedData:null},{purpose:'admin-sign-in',wallet,generation:p!.generation,release:p!.anchor,
        preparation:p!.preparation,slot:slot+1,nonce:c.nonce,expiresAt:c.expires_at});
    }else{
      const at=c.typed_data?.message?.issuedAt;check(Number.isSafeInteger(at)&&at>=now()-600 && at<=now()+15 && at<c.expires_at);
      const expected=baseChallenge(wallet,c.nonce,at,p!.generation);check(canonicalConsent(expected)===canonicalConsent(c.typed_data));
      signature=await this.evm.signTypedData(expected);check(this.evm.recoverCompressedPubkey(expected,signature).toLowerCase()===p!.daily[slot]);
    }
    check(epoch===this.epoch&&c.expires_at>now());
    const a=await this.request('POST','/admin/auth/login',{owner:wallet,auth_type,nonce:c.nonce,signature});
    check(epoch===this.epoch&&a.owner===wallet && a.authority_slot===slot && a.compressed_pubkey===p!.daily[slot] && typeof a.jwt==='string' && a.jwt.length>0 &&
      Number.isSafeInteger(a.expires_at)&&a.expires_at>now()&&a.expires_at<=now()+43200);
    if(!this.propertiesDesk()){
      if(browser)check(this.evm.address()?.toLowerCase()===wallet);
      if(remote){this.remote.assertAccount(wallet);this.remember(this.remote);}
      else if(!browser){this.native.assertDeskWallet(wallet);this.remember(this.native);}
    }
    this.chooseWallet.set(false);
    this.session={wallet,key:p!.daily[slot],slot,token:a.jwt,expires:a.expires_at,remote};this.seat.set(slot+1);
    ++this.loginId;
    if(!this.propertiesDesk())this.activity.start(a.expires_at);
    if(!this.holderDesk() && !this.propertiesDesk())await this.refreshRows(this.session);
  });}
  private async refreshRows(s:Auth){
    this.selected(s);
    if(this.valuation && this.linkedPackage!==null){
      check(mainnetDigest(this.linkedPackage));
      const source=await this.request('GET','/admin/generation/consents/'+this.linkedPackage,null,s);
      this.selected(s);
      const review=this.review(source);
      check(review.packageId===this.linkedPackage);
      this.rows.set([review]);
      await this.selectReview(review);
      return;
    }
    const previous=this.chosen()?.packageId;
    const v=await this.request('GET','/admin/generation/consents',null,s);this.selected(s);
    check(v.network==='mainnet'&&v.generationId===this.config()!.generation&&Array.isArray(v.reviews)&&v.reviews.length<=50);
    const reviews:GenerationConsentReview[]=v.reviews.map((r:GenerationConsentReview)=>this.review(r));
    this.rows.set(reviews);
    const selected=reviews.find(r=>r.packageId===previous);
    if(this.valuation && selected)await this.selectReview(selected);
    else{this.clearOpening();this.chosen.set(null);}
  }
  openCommittee(event:MouseEvent,r:GenerationConsentReview){
    if(event.defaultPrevented||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    event.preventDefault();
    if(!this.session || this.session.expires<=now()){this.expire();return;}
    if(this.busy()||this.chosen()!==r||!mainnetDigest(r.packageId))return;
    const same=this.linkedPackage===r.packageId && new URLSearchParams(location.search).get('review')===r.packageId;
    // Preserve a holder's ballot link only for that exact publication.
    const target=same?location.pathname+location.search+'#committee':this.reviewLink(r).replace('#approvals','#committee');
    history.pushState(history.state,'',target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  reviewLink(r:GenerationConsentReview){return location.pathname+'?review='+encodeURIComponent(r.packageId)+'#approvals';}
  handoffText(handoff:NonNullable<MainnetOpeningStatus['sponsorHandoff']>){return JSON.stringify(handoff,null,2);}
  private clearOpening(){
    this.openingRequest++;
    this.opening.set(null);this.openingBusy.set(false);this.openingError.set('');
  }
  async selectReview(review:GenerationConsentReview){
    this.clearOpening();this.chosen.set(review);
    if(this.valuation)await this.refreshOpening();
  }
  async refreshOpening(){
    const review=this.chosen(),session=this.session;
    if(!this.valuation || !review || !session)return;
    const ticket=++this.openingRequest;
    this.opening.set(null);this.openingError.set('');this.openingBusy.set(true);
    try{
      this.selected(session);
      const result=await this.request('GET','/admin/generation/consents/'+review.packageId+'/opening-status',null,session);
      if(ticket!==this.openingRequest)return;
      this.selected(session);
      const status=validateOpeningStatus(result,review,now());
      if(status.approvalStage!==review.stage){
        const receipt=await this.request('GET','/admin/generation/consents/'+review.packageId,null,session);
        if(ticket!==this.openingRequest)return;
        this.selected(session);
        const current=this.review(receipt);
        check(current.packageId===review.packageId && current.stage===status.approvalStage);
        this.rows.set(this.rows().map(row=>row.packageId===current.packageId?current:row));
        this.chosen.set(current);
      }
      this.opening.set(status);
    }catch{
      if(ticket===this.openingRequest)this.openingError.set('The holder vote status could not be verified. Check again for the latest Mainnet record.');
    }finally{
      if(ticket===this.openingRequest)this.openingBusy.set(false);
    }
  }
  private review(source:GenerationConsentReview) {
    const reviewed=validateSelectedConsent(source,this.config()!);
    if(this.valuation)check(reviewed.proposalId===this.valuation.proposalId &&
      reviewed.requestDigest===this.valuation.requestDigest && selectedCommitteeBill(reviewed.proposal,reviewed.generationId));
    return reviewed;
  }
  canPrepareValuation() {
    const s=this.session;
    return !!this.valuation && !!s && s.expires>now() &&
      (s.slot===0 || s.slot===this.valuation.request.coadministratorSlot) && !this.rows().length;
  }
  async prepareValuation(){await this.run(async()=>{
    const s=this.selected(this.session);
    check(this.canPrepareValuation());
    const saved=this.review(await this.request('POST','/admin/generation/consents/collection-valuation/prepare',this.valuation!.request,s));
    this.selected(s);
    this.rows.set([saved]);await this.selectReview(saved);
  });}
  pairedSeat(){return this.session?.remote===true;}
  async repairPair(){await this.run(async()=>{
    const s=this.selected(this.session);if(!s.remote)throw new Error('Sign in with your enrolled wallet.');
    check(this.remote.holderAccess(s.wallet)==='disconnected');
    const address=await this.evm.connectMainnetPairedProvider(await this.remote.connect(true,true));
    this.selected(s);
    if(address.toLowerCase()!==s.wallet){this.remote.reset();throw new Error('This is a different Base account. Pair the account enrolled for this seat.');}
    this.remote.assertAccount(s.wallet);this.remember(this.remote);this.notice.set('Your Base wallet is connected. Reopen your saved review when ready.');
  });}
  async refresh(){await this.run(()=>this.refreshRows(this.selected(this.session)));}
  decisionFor(r:GenerationConsentReview){return committeeDecision(r.proposal,r.generationId);}
  label(r:GenerationConsentReview){return this.decisionFor(r)?.title ?? (this.valuation?'1212 Sunnymeade valuation':r.kind==='PAUSE_NEW_OPERATIONS'?'Pause new operations':'Publish a '+this.billLabel(r.proposal?.kind||'')+' for a holder vote');}
  myChallenge(r:GenerationConsentReview){return r.challenges.find(c=>c.slot===this.session?.slot&&c.publicKey===this.session?.key);}
  details(r:GenerationConsentReview){return JSON.stringify(r.request,null,2);}
  canSign(r:GenerationConsentReview){const s=this.session;return !!s && (r.requestDigest!==this.sponsor.publicationDigest || (this.sponsor.terms?.expiresAt??0)>now()) && s.expires>now() && r.expiresAt>now() && r.stage==='AWAITING_APPROVALS' &&
      r.challenges.some(c=>c.slot===s.slot&&c.publicKey===s.key)&&!r.signatures.some(x=>x.slot===s.slot);}
  signLabel(){return this.session?.wallet.startsWith('chia_bls:')?'Review transaction in Sage':this.session?.remote?'Review approval in paired Base wallet':'Review Chia approval in Base wallet';}
  async sign(){await this.run(async()=>{
    const p=this.config(),s=this.selected(this.session),selected=this.chosen();check(p&&selected&&this.canSign(selected));
    const path='/admin/generation/consents/'+selected!.packageId;
    const r=this.review(await this.request('GET',path,null,s));this.selected(s);
    check(this.canSign(r)&&canonicalConsent(r)===canonicalConsent(selected));
    const c=r.challenges.find(c=>c.slot===s.slot)!;let signature:string;
    if(s.wallet.startsWith('chia_bls:')){
      await initializeVerifiedChiaRuntime();this.selected(s);check(this.canSign(r));
      const spend=verifyIdentitySpend(c as unknown as NativeIdentityChallenge,r.identityCoins[s.slot],r.authorityPuzzleHash,r.authorityDelegatedHash,verifiedChiaRuntime());
      signature=await this.native.signIdentitySpend(s.wallet,spend);
    }else{check(this.evm.address()?.toLowerCase()===s.wallet);if(s.remote)this.remote.assertAccount(s.wallet);
      signature=await this.evm.signAuthorityV3ChiaAction(c.typedData,{coinId:c.coinId,delegatedPuzzleHash:c.delegatedPuzzleHash,compressedPubkey:c.publicKey});}
    this.selected(s);check(this.canSign(r));
    const saved=this.review(await this.request('POST',path+'/sign',{signature},s));this.selected(s);
    check(saved.packageId===r.packageId&&saved.requestDigest===r.requestDigest&&saved.signatures.some(v=>v.slot===s.slot));
    this.rows.set(this.rows().map(x=>x.packageId===saved.packageId?saved:x));this.notice.set('Your approval was recorded. This receipt does not confirm an on-chain transaction.');
    await this.selectReview(saved);
  });}
  private clearAuth(){
    this.remote.cancelAccess?.();
    ++this.loginId;this.activity.stop();this.clearOpening();this.showBatches.set(false);this.epoch++;
    if(this.session){this.session.token='';this.session.expires=0;}
    this.session=undefined;this.rows.set([]);this.chosen.set(null);this.seat.set(null);this.notice.set('');
    this.storageWarning.set(false);
  }
  logout(){
    this.clearAuth();this.error.set('');this.trust.set(false);this.retryWallet.set(null);this.chooseWallet.set(false);
    this.native.deskPairing.clear();this.remote.deskPairing.clear();
    this.native.reset();this.remote.reset();this.evm.forgetAdminProvider?.();
  }
}
