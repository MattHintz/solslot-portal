import {MainnetBaseWalletConnect} from './app/services/mainnet-base-walletconnect.service';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { DESK_COMMUNITY_ENABLED } from './project-community.component';
import { ConfirmedAdmin } from './confirmed-admin.component';
import { FormsModule } from '@angular/forms';
import { GenesisComponent } from './app/pages/admin/genesis/genesis.component';
import { BrowserWallet, watchBrowserWallets } from './app/services/browser-wallets';
import { AdminStatusRefresh } from './app/services/admin-status-refresh.service';
import { NativeFounderWallet, NativeWalletApp, nativeWalletId, mainnetDigest } from './app/services/native-founder-wallet.service';
import { FounderAllocation, PreparedFounderAllocation, ResumeChallenge, TypedAction } from './app/services/admin-launch.service';
import { generationAllocationMatches } from './app/utils/founder-allocation-review';
import { environment } from './environments/environment';
import { pins } from './environments/founder-build-pins';
import { FounderRecovery } from './founder-recovery.component';

@Component({
  selector: 'solslot-founders', standalone: true, imports: [FormsModule,ConfirmedAdmin,FounderRecovery], providers: [AdminStatusRefresh],
  templateUrl: './founders.html', styleUrl:'./founder-desk.component.scss'
})
export class FounderDesk extends GenesisComponent {
  get hasHolderLink(){return !!(pins as {valuation?:unknown}).valuation && mainnetDigest(new URLSearchParams(location.search).get('review'));}
  readonly holderDesk=signal(location.hash==='#committee');
  private readonly canManage = inject(DESK_COMMUNITY_ENABLED);
  readonly hasProperties = this.canManage(true);
  readonly propertiesDesk = signal(this.canManage());
  // A relative fragment resolves against <base>, which can reload index.html and lose the session.
  get currentPath(){return location.pathname + location.search;}
  readonly isOperational=signal(this.propertiesDesk() || this.holderDesk() || location.hash==='#approvals');
  readonly recoveryMode = signal<'setup' | 'verify' | null>(null);
  private founderInitialized=false;
  override async ngOnInit(){if(!this.isOperational()&&!this.founderInitialized){this.founderInitialized=true;await super.ngOnInit();}}
  readonly wallets = signal<BrowserWallet[]>([]);
  private selected?: BrowserWallet;
  private chosen?: NativeWalletApp;
  readonly remote=inject(MainnetBaseWalletConnect);
  readonly native=inject(NativeFounderWallet);
  readonly receipt=signal<PreparedFounderAllocation|null>(null);
  readonly receive=signal<FounderAllocation|null>(null);
  readonly allocationBusy=signal(false);
  readonly nativeSession=()=>nativeWalletId(this.workspace()?.session.wallet);
  readonly productionPins=()=>environment.founderEnrollment;
  readonly nativeApp=signal<NativeWalletApp>('sage');
  referenceAddress='';
  constructor() {
    super();
    const route = () => {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      if (fragment.get('launch-owner') || fragment.get('launch-invite')) {
        // Open a newly pasted invitation with its own wallet state, as in a fresh tab.
        // Startup reads the invitation once and removes it from the address bar.
        window.location.reload();
        return;
      }
      const withinReview=this.isOperational() && !this.propertiesDesk() &&
        (window.location.hash==='#committee' || window.location.hash==='#approvals');
      if(!withinReview){
        this.native.reset();
        this.remote.reset();
      }
      this.recoveryMode.set(null);
      this.holderDesk.set(window.location.hash === '#committee');
      this.propertiesDesk.set(this.canManage());
      this.isOperational.set(this.propertiesDesk() || this.holderDesk() || window.location.hash === '#approvals');
      if (!this.isOperational()) void this.ngOnInit();
    };
    window.addEventListener('hashchange',route);inject(DestroyRef).onDestroy(()=>window.removeEventListener('hashchange',route));
    try{this.referenceAddress=localStorage.getItem('solslot.founders.mainnet.referenceAddress')||'';}catch{}
    inject(DestroyRef).onDestroy(watchBrowserWallets(values=>this.wallets.set(values)));
  }
  ready() { return this.publicStatus()?.enabled && this.publicStatus()?.network === 'mainnet'; }
  async useWallet(w:BrowserWallet) {
    if (!this.ready() || this.pending() || !this.wallets().includes(w)) return;
    this.remote.reset();this.chosen=undefined;this.native.reset();this.selected = w;
    try {
      if (this.ownerToken()) await this.claimOwner('injected');
      else if(this.enrollmentToken()) await this.acceptInvite('injected');
      else await this.signIn('injected');
    } finally {this.selected=undefined;}
  }
  async useBaseRemote() {
    if(!this.ready()||this.pending()||this.allocationBusy())return;
    this.native.reset();this.selected=undefined;this.chosen=undefined;
    if(this.ownerToken()||this.enrollmentToken())this.remote.reset();
    if(this.ownerToken())await this.claimOwner('walletconnect');
    else if(this.enrollmentToken())await this.acceptInvite('walletconnect');else await this.signIn('walletconnect');
  }
  async useChia(app:NativeWalletApp) {
    if (!this.ready() || this.pending() || this.allocationBusy()) return;
    this.remote.reset();this.selected=undefined;this.chosen=app;this.nativeApp.set(app);
    try {
      if(this.ownerToken())await this.claimOwner('chia');
      else if(this.enrollmentToken())await this.acceptInvite('chia');
      else await this.signIn('chia');
      if(app==='reference' && this.native.referenceAddress && this.nativeSession()) {
        this.referenceAddress=this.native.referenceAddress;
        try{localStorage.setItem('solslot.founders.mainnet.referenceAddress',this.referenceAddress);}catch{}
      }
    } finally {this.chosen=undefined;}
  }
  protected override async beforeClaimOwner(kind:'chia'|'injected'|'walletconnect'):Promise<string>{
    // A founder link is single-use. Keep it usable on another device when pairing is declined or the wallet is on another network.
    const owner=await this.connect(kind);
    if(kind==='injected'){
      const provider=this.selected?.provider;
      if(!provider || Number(await provider.request({method:'eth_chainId'}))!==8453)
        throw new Error('Switch the selected wallet to Base mainnet, then try again. Your invitation has not been used.');
      const accounts=await provider.request({method:'eth_accounts'});
      if(!Array.isArray(accounts)||String(accounts[0]).toLowerCase()!==owner.toLowerCase())
        throw new Error('The selected account changed. Reconnect before claiming your invitation.');
    }
    return owner;
  }
  protected override async connect(kind:'chia'|'injected'|'walletconnect'):Promise<string>{
    if(!this.ready())throw new Error('Mainnet enrollment is closed.');
    if(kind==='chia' && this.chosen)return this.native.connect(this.chosen,this.chosen==='reference'?this.referenceAddress.trim():'');
    if(kind==='walletconnect')return this.wallet.connectMainnetPairedProvider(await this.remote.connect());
    if(kind==='injected' && this.selected)return this.wallet.connectInjected(this.selected.provider);
    throw new Error('Choose your enrolled administrator wallet.');
  }
  protected override async signEnrollment(wallet:string,p:TypedAction) {
    if(!nativeWalletId(wallet))return super.signEnrollment(wallet,p);
    return this.native.sign(p,{purpose:'enroll',wallet,generation:this.productionPins().ceremony,
      release:this.productionPins().release,slot:p.slot,expiresAt:p.expiresAt});
  }
  protected override async signResume(wallet:string,p:ResumeChallenge) {
    if(!nativeWalletId(wallet))return super.signResume(wallet,p);
    return this.native.sign(p,{purpose:'founder-sign-in',wallet,generation:this.productionPins().ceremony,
      release:this.productionPins().release,nonce:p.nonce,expiresAt:p.expiresAt});
  }
  async copyPairing() {
    const uri=this.remote.uri()||this.native.pairing();
    if(uri)try{await navigator.clipboard.writeText(uri);}
    catch{this.error.set('Select and copy the private pairing link in the field.');}
  }
  private requireSession() {
    const s=this.workspace()?.session;
    if(s && s.expiresAt<=Date.now()/1000)throw Object.assign(new Error('Expired session'),{status:401});
    if(!this.ready() || !s || s.setup || !s.wallet)
      throw new Error('Your founder session expired. Sign in again to review your receiving vault.');
    return {wallet:s.wallet,slot:s.slot};
  }
  private sameFounder(expected:{wallet:string;slot:number}) {
    const s=this.requireSession();
    if(s.wallet!==expected.wallet || s.slot!==expected.slot)throw new Error('The signed-in founder changed. Open your own review again.');
  }
  private allocationFailure(e:unknown,session:unknown){
    if(this.workspace()?.session!==session)return;
    if((e as {status?:number})?.status===401){
      this.generationSessionExpired();this.receive.set(null);this.receipt.set(null);this.invitationLinks.set({});
    }
    this.error.set(this.describe(e));
  }
  async reviewAllocation(){
    if(this.allocationBusy() || this.pending())return;
    const session=this.workspace()?.session;
    this.allocationBusy.set(true);this.error.set(null);this.receive.set(null);this.receipt.set(null);
    try{
      const s=this.requireSession(),a=await this.launch.founderAllocation();
      this.sameFounder(s);
      if(a.network!=='mainnet' || a.generationId!==this.productionPins().ceremony || a.releaseHash!==this.productionPins().release ||
         a.administratorSlot!==s.slot || a.enrolledWallet!==s.wallet || a.canSubmit!==false || a.plannedAllocationSGT!==10000)
        throw new Error('The saved allocation is for a different founder or release.');
      this.receive.set(a);
      if(a.status==='awaiting_reviewed_destinations')return;
      if(a.status!=='proposed_destination')throw new Error('This allocation is not ready for review.');
      const p=await this.launch.prepareFounderAllocation();this.sameFounder(s);
      generationAllocationMatches(a,p);this.receipt.set(p);
    }catch(e){this.allocationFailure(e,session);}finally{this.allocationBusy.set(false);}
  }
  async confirmAllocation(app:NativeWalletApp|'base'|'walletconnect', w?:BrowserWallet) {
    if(this.allocationBusy() || this.pending())return;
    const a=this.receive(),p=this.receipt();
    if(!a || !p || p.acknowledgedAt!==null)return;
    const session=this.workspace()?.session;
    this.allocationBusy.set(true);this.error.set(null);
    try{
      const s=this.requireSession();generationAllocationMatches(a,p);
      let signature:string;
      if(nativeWalletId(s.wallet)){
        if(app==='base'||app==='walletconnect')throw new Error('Choose your enrolled Chia wallet.');
        if(await this.native.connect(app,app==='reference'?this.referenceAddress.trim():'')!==s.wallet)throw new Error('Use the Chia wallet enrolled for this seat.');
        this.sameFounder(s);
        signature=await this.native.sign(p,{purpose:'receive-founding-sgt',wallet:s.wallet,generation:a.generationId,
            release:a.releaseHash,slot:s.slot,allocation:p});
      }else{
        if(!p.typedData || !(app==='walletconnect'||app==='base'&&w&&this.wallets().includes(w)))throw new Error('Select your enrolled Base wallet.');
        const owner=app==='walletconnect'?await this.wallet.connectMainnetPairedProvider(await this.remote.connect()):await this.wallet.connectInjected(w!.provider);
        if(owner.toLowerCase()!==s.wallet.toLowerCase()){if(app==='walletconnect')this.remote.reset();throw new Error('Choose your enrolled Base account.');}
        this.sameFounder(s);
        signature=await this.wallet.signFounderAllocation(p.typedData,a,p);
      }
      this.sameFounder(s);
      const saved=await this.launch.acknowledgeFounderAllocation(p.preparationManifest,signature);
      this.sameFounder(s);generationAllocationMatches(a,saved);
      if(!Number.isSafeInteger(saved.acknowledgedAt))throw new Error('Check the saved receipt before trying again.');
      this.receipt.set(saved);this.message.set('Receiving vault confirmed. No SGT has been issued by this signature.');
    }catch(e){this.allocationFailure(e,session);}finally{this.allocationBusy.set(false);}
  }
  private describe(e:unknown):string {
    const http=e as {status?:number;error?:{detail?:unknown}};
    if(http?.status===401)return 'Your session expired. Sign in again, then reopen your saved review.';
    if(http?.status===409)return 'Your receiving vault is waiting for a fresh mainnet confirmation. Check again later.';
    return e instanceof Error?e.message:'The desk could not check this review. Try checking again.';
  }
  protected override async disconnectAdminWallet(){this.wallet.forgetAdminProvider();}
  override async logout(){this.remote.reset();this.native.reset();this.receipt.set(null);this.receive.set(null);await super.logout();}
  override ngOnDestroy(){
    // Releasing this view is not an explicit sign-out from an approved Desk pairing.
    this.remote.reset(true);this.native.reset(true);super.ngOnDestroy();
  }
}
