import { TestBed,fakeAsync,flushMicrotasks,tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Router,provideRouter } from '@angular/router';
import { GenerationBallotsComponent } from './generation-ballots.component';
import { GenerationBallotService,GenerationBallotReview,HolderCatalog,GenerationBallotSigningError } from '../../../services/generation-ballot.service';
import { GenerationOperationStatus,HolderBallotOperationReview } from '../../../services/generation-governance.service';
import { AdminSessionService } from '../../../services/admin-session.service';
import { ChiaWalletService } from '../../../services/chia-wallet.service';
import { environment } from '../../../../environments/environment';
import vector from '../../../utils/generation-holder-ballot.fixture.json';
import { validateHolderCatalog } from '../../../utils/generation-ballot-review';

describe('Holder voting lifecycle UX',()=>{
  const runtime=environment.solslotProtocol as typeof environment.solslotProtocol & {generationId?:string};
  let previous:any,api:jasmine.SpyObj<GenerationBallotService>,session:any;
  const review=()=>structuredClone(vector.review) as unknown as GenerationBallotReview;
  const confirmed=(r:GenerationBallotReview):GenerationOperationStatus=>({
    generationId:r.generationId,network:r.network,operationId:'0x'+'ab'.repeat(32),kind:r.kind,intentHash:'0x'+'cd'.repeat(32),
    stage:'CONFIRMED',transactionId:'0x'+'ef'.repeat(32),feeCapMojos:r.feeCapMojos,createdAt:r.createdAt,updatedAt:r.createdAt+20,
    lastCheckedAt:r.createdAt+20,errorCode:null,confirmedHeight:12345,nextAction:'NONE',pollAfterSeconds:30,
    review:{generationId:r.generationId,requestKey:`ballot:${r.packageId}`,kind:r.kind,packageId:r.packageId,proposalId:r.proposalId,
      selected:structuredClone(r.request.selected),selectedWeight:r.selectedWeight,snapshotRoot:r.snapshotRoot,
      eligibleSupply:r.eligibleSupply,requiredVotes:r.requiredVotes,votingClosesAt:r.votingClosesAt,feeCapMojos:Number(r.feeCapMojos)}
  });
  const catalog=():HolderCatalog=>{const r=review();return {generationId:r.generationId,network:'testnet11',scope:'FROZEN_GENESIS_ROSTER',checkedAt:r.createdAt+10,
    expectedInputs:r.request.expectedInputs,proposalId:null,snapshotRoot:r.snapshotRoot,eligibleSupply:r.eligibleSupply,votingClosesAt:null,truncated:false,
    holdings:r.holders.map((h,i)=>({coinId:h.request.sgtCoinId,vaultLauncherId:h.context.vault.launcherId,name:'Synthetic administrator '+(i+1),
      ownerPuzzleHash:h.request.outputs[0].owner,amount:h.context.holding.current.coin.amount}))};};
  const create=(available=true)=>{const f=TestBed.createComponent(GenerationBallotsComponent);f.componentRef.setInput('available',available);
    f.componentRef.setInput('isCurrent',true);f.componentRef.setInput('maximumFee','1000');f.detectChanges();return f;};
  beforeEach(()=>{
    previous=runtime.generationId;runtime.generationId=vector.review.generationId;
    sessionStorage.removeItem('solslot_generation_holder_prepare:'+runtime.generationId);
    api=jasmine.createSpyObj('GenerationBallotService',['list','holdings','prepare','sign','assemble']);api.list.and.resolveTo([review()]);api.holdings.and.resolveTo(catalog());
    session={jwt:()=> 'synthetic-jwt',pubkey:()=>vector.review.holders[0].context.owner.publicKey};
    TestBed.configureTestingModule({imports:[GenerationBallotsComponent],providers:[provideRouter([]),{provide:GenerationBallotService,useValue:api},
      {provide:AdminSessionService,useValue:session},{provide:ChiaWalletService,useValue:{connectionKind:()=> 'sage-walletconnect'}}]});
    spyOn(Date,'now').and.returnValue((vector.review.createdAt+10)*1000);
  });
  afterEach(()=>{sessionStorage.removeItem('solslot_generation_holder_prepare:'+runtime.generationId);
    if(previous===undefined)delete runtime.generationId;else runtime.generationId=previous;});
  const sponsoredCatalog=()=>{
    const c=catalog(),r=review();
    return {...c,openingSponsorship:{...r.request.selected[0],consentPackageId:r.request.consentPackageId!,
      proposalId:r.proposalId,maximumFeeMojos:'1000000000' as const,expiresAt:c.checkedAt+30}};
  };
  const jointCatalog=()=>{
    const {openingSponsorship:single,...c}=sponsoredCatalog();
    const {coinId,vaultLauncherId,...terms}=single;
    const selected=c.holdings.map(h=>({coinId:h.coinId,vaultLauncherId:h.vaultLauncherId}))
      .sort((first,second)=>first.coinId.localeCompare(second.coinId));
    return {...c,openingSponsorshipGroup:{...terms,selected}};
  };
  it('accepts exactly two distinct, ordered whole holdings for the company-funded opening',()=>{
    const c=jointCatalog(),group=c.openingSponsorshipGroup,[a,b]=group.selected;
    expect(validateHolderCatalog(c).openingSponsorshipGroup).toEqual(group);
    for(const selected of [[a],[b,a],[a,a],[a,{...b,vaultLauncherId:a.vaultLauncherId}],
        [a,{...b,coinId:'0x'+'ff'.repeat(32)}],[a,{...b,amount:1}]]){
      expect(()=>validateHolderCatalog({...c,openingSponsorshipGroup:{...group,selected}})).toThrow();
    }
    expect(()=>validateHolderCatalog({...c,openingSponsorship:sponsoredCatalog().openingSponsorship})).toThrow();
    c.holdings[0].amount--;expect(()=>validateHolderCatalog(c)).toThrow();
  });
  it('explains a stale joint signing button and refreshes the review without signing',fakeAsync(()=>{
    const r=review(),c=jointCatalog(),g=c.openingSponsorshipGroup;
    r.feeCapMojos=g.maximumFeeMojos;r.request.feeCapMojos=Number(g.maximumFeeMojos);
    session.authoritySlot=signal(1);session.pubkey=signal(r.holders[1].context.owner.publicKey);
    api.list.and.resolveTo([r]);api.holdings.and.resolveTo(c);
    const f=create();flushMicrotasks();f.componentRef.setInput('isCurrent',false);f.detectChanges();
    const el=Array.from<HTMLButtonElement>(f.nativeElement.querySelectorAll('article.review button')).find(b=>b.textContent?.includes('Sign yes with my'))!;
    expect(el.disabled).toBeTrue();expect(document.getElementById(el.getAttribute('aria-describedby')!)?.textContent).toContain('current committee check');
    expect(f.nativeElement.textContent).not.toContain('Ready for your signature');
    const refresh=jasmine.createSpy();f.componentInstance.refreshCommittee.subscribe(refresh);
    const count=api.holdings.calls.count();Array.from<HTMLButtonElement>(f.nativeElement.querySelectorAll('button')).find(b=>b.textContent?.includes('Refresh this review'))!.click();
    flushMicrotasks();expect(refresh).toHaveBeenCalledTimes(1);expect(api.holdings.calls.count()).toBeGreaterThan(count);
    f.componentRef.setInput('isCurrent',true);f.detectChanges();expect(el.disabled).toBeFalse();expect(el.hasAttribute('aria-describedby')).toBeFalse();
    expect(api.sign).not.toHaveBeenCalled();expect(api.assemble).not.toHaveBeenCalled();f.destroy();
  }));
  it('keeps both signatures visible when the server cannot confirm preparation',fakeAsync(()=>{
    const r=review();r.stage='READY';r.signatures=r.holders.map(row=>({coinId:row.request.sgtCoinId,signedAt:r.createdAt+1}));
    api.list.and.resolveTo([r]);api.assemble.and.rejectWith(new HttpErrorResponse({status:503}));
    const f=create();flushMicrotasks();f.detectChanges();const b=f.componentInstance;
    f.componentRef.setInput('isCurrent',false);f.detectChanges();void b.assemble(r);flushMicrotasks();expect(api.assemble).not.toHaveBeenCalled();
    f.componentRef.setInput('isCurrent',true);f.detectChanges();void b.assemble(r);flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Check saved transactions before retrying');
    expect(b.reviews()[0].signatures.length).toBe(2);expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('lets the owner save the exact two-holder review in one click without opening a wallet or submitting',fakeAsync(()=>{
    const c=jointCatalog(),g=c.openingSponsorshipGroup,r=review();
    session.authoritySlot=signal(0);api.list.and.resolveTo([]);api.holdings.and.resolveTo(c);
    api.prepare.and.returnValue(new Promise(()=>{}));
    const f=create();flushMicrotasks();const b=f.componentInstance;
    f.componentRef.setInput('maximumFee','0');
    f.componentRef.setInput('consent',{packageId:g.consentPackageId,proposalId:g.proposalId,proposal:r.proposal,
      stage:'READY',holdingsRoot:c.snapshotRoot,expiresAt:r.expiresAt,feeCapMojos:g.maximumFeeMojos});
    f.detectChanges();
    expect(b.canOpen()).toBeTrue();
    expect(f.nativeElement.querySelectorAll('input[type=checkbox]').length).toBe(0);
    const button=Array.from(f.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find(control=>control.textContent.includes('Prepare review for both holders'))!;
    session.authoritySlot.set(1);expect(b.canOpen()).toBeFalse();
    session.authoritySlot.set(0);button.click();flushMicrotasks();
    expect(api.prepare.calls.mostRecent().args[0].selected).toEqual(g.selected);
    expect(api.prepare.calls.mostRecent().args[0].feeCapMojos).toBe(1_000_000_000);
    expect(api.sign).not.toHaveBeenCalled();expect(api.assemble).not.toHaveBeenCalled();f.destroy();
  }));
  for(const holder of [0,1]){
    it('offers holder '+holder+' only their own signature and never opens the vote on signing',fakeAsync(()=>{
      const r=review(),c=jointCatalog(),g=c.openingSponsorshipGroup;
      r.feeCapMojos=g.maximumFeeMojos;r.request.feeCapMojos=Number(g.maximumFeeMojos);
      session.pubkey=signal(r.holders[holder].context.owner.publicKey);session.authoritySlot=signal(holder);
      api.holdings.and.resolveTo(c);api.list.and.resolveTo([r]);api.sign.and.returnValue(new Promise(()=>{}));
      const f=create();flushMicrotasks();f.detectChanges();const b=f.componentInstance;
      expect(b.matchesOpeningSponsorship(r)).toBeTrue();
      expect(b.voteRequestFunded({...r.request,selected:r.request.selected.slice(0,1)})).toBeFalse();
      expect(b.voteRequestFunded({...r.request,expectedInputs:{...r.request.expectedInputs,registry:'0x'+'aa'.repeat(32)}})).toBeFalse();
      void b.sign(r,r.holders[1-holder]);flushMicrotasks();expect(api.sign).not.toHaveBeenCalled();
      const signButtons=(Array.from(f.nativeElement.querySelectorAll('article.review button') as NodeListOf<HTMLButtonElement>))
        .filter(button=>button.textContent.includes('Sign yes with my 10,000 SGT'));
      expect(signButtons.length).toBe(1);signButtons[0].click();flushMicrotasks();
      expect(api.sign.calls.mostRecent().args[1]).toBe(r.holders[holder].request.sgtCoinId);
      expect(api.assemble).not.toHaveBeenCalled();f.destroy();
    }));
  }
  it('funds the single eligible yes vote while preserving the voting deadline and holder signature step',fakeAsync(()=>{
    const r=review(),c=catalog(),closes=c.checkedAt+3600;
    c.proposalId=r.proposalId;c.votingClosesAt=closes;
    const grant={...r.request.selected[0],proposalId:r.proposalId,maximumFeeMojos:'1000000000' as const,expiresAt:closes+20};
    c.voteSponsorship=grant;
    expect(validateHolderCatalog(c).voteSponsorship).toEqual(grant);
    for(const change of [{coinId:'0x'+'ee'.repeat(32)},{vaultLauncherId:'0x'+'dd'.repeat(32)},
        {maximumFeeMojos:'0'},{proposalId:'0x'+'cc'.repeat(32)}])
      expect(()=>validateHolderCatalog({...c,voteSponsorship:{...grant,...change}} as HolderCatalog)).toThrow();
    api.holdings.and.resolveTo(c);api.prepare.and.returnValue(new Promise(()=>{}));
    const f=create();flushMicrotasks();const b=f.componentInstance;
    f.componentRef.setInput('maximumFee','0');f.componentRef.setInput('snapshot',{proposal:{proposalId:r.proposalId,openedAt:c.checkedAt-1,votingClosesAt:closes}});
    b.choose(grant.coinId,true);expect(b.canVote()).toBeTrue();
    b.choose(c.holdings[1].coinId,true);expect(b.canVote()).toBeFalse();b.choose(c.holdings[1].coinId,false);
    b.refresh.now.set(closes*1000);expect(b.canVote()).toBeFalse();b.refresh.now.set(c.checkedAt*1000);
    f.detectChanges();expect(f.nativeElement.textContent).toContain('Review organization-funded yes vote · 10,000 SGT');
    void b.create('CAST_VOTE');flushMicrotasks();const req=api.prepare.calls.mostRecent().args[0];
    expect(req.selected).toEqual([r.request.selected[0]]);expect(req.proposalId).toBe(r.proposalId);
    expect(req.consentPackageId).toBeNull();expect(req.feeCapMojos).toBe(1_000_000_000);
    expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('preserves an eligible vote selection when funding is absent and prevents a zero-cap request',fakeAsync(()=>{
    const r=review(),c=catalog();c.proposalId=r.proposalId;c.votingClosesAt=c.checkedAt+3600;
    api.holdings.and.resolveTo(c);const f=create();flushMicrotasks();const b=f.componentInstance;
    f.componentRef.setInput('maximumFee','0');f.componentRef.setInput('snapshot',{proposal:{proposalId:r.proposalId,
      openedAt:c.checkedAt-1,votingClosesAt:c.votingClosesAt}});
    b.choose(c.holdings[0].coinId,true);void b.create('CAST_VOTE');flushMicrotasks();
    expect(b.canVote()).toBeFalse();expect(api.prepare).not.toHaveBeenCalled();
    expect(b.coinIds()).toEqual([c.holdings[0].coinId]);f.destroy();
  }));
  it('validates the funding cap and whole holding in the authenticated catalog',()=>{
    const c=sponsoredCatalog(),s=c.openingSponsorship;
    expect(validateHolderCatalog(c).openingSponsorship).toEqual(s);
    for(const change of [{maximumFeeMojos:'1000000001'},{vaultLauncherId:c.holdings[1].vaultLauncherId},
      {proposalId:'invalid'},{expiresAt:-1},{unexpected:true}]){
      expect(()=>validateHolderCatalog({...c,openingSponsorship:{...s,...change}} as HolderCatalog)).toThrow();
    }
    c.holdings[0].amount=9_999;expect(()=>validateHolderCatalog(c)).toThrow();
  });
  it('discloses and prepares a funded cap only for the exact publication and designated 10,000 SGT',fakeAsync(()=>{
    const c=sponsoredCatalog(),s=c.openingSponsorship,r=review();
    const consent={packageId:s.consentPackageId,proposalId:s.proposalId,proposal:r.proposal,stage:'READY',
      holdingsRoot:c.snapshotRoot,expiresAt:r.expiresAt,feeCapMojos:s.maximumFeeMojos};
    api.holdings.and.resolveTo(c);api.prepare.and.returnValue(new Promise(()=>{}));
    const f=create();flushMicrotasks();f.componentRef.setInput('maximumFee','0');f.componentRef.setInput('consent',consent);
    const b=f.componentInstance;b.choose(c.holdings[1].coinId,true);
    expect(b.canOpen()).toBeFalse();b.choose(s.coinId,true);expect(b.canOpen()).toBeFalse();
    b.choose(c.holdings[1].coinId,false);f.detectChanges();
    expect(b.canOpen()).toBeTrue();expect(f.nativeElement.textContent).toContain('0.001 TXCH (1,000,000,000 mojos)');
    f.componentRef.setInput('consent',{...consent,feeCapMojos:'999999999'});expect(b.canOpen()).toBeFalse();
    f.componentRef.setInput('consent',consent);void b.create('OPEN_PROPOSAL');flushMicrotasks();
    const [request]=api.prepare.calls.mostRecent().args;
    expect(request.feeCapMojos).toBe(1_000_000_000);
    expect(request.selected).toEqual([{coinId:s.coinId,vaultLauncherId:s.vaultLauncherId}]);
    expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('keeps expired, unrelated and previous-session funding out of a new review',fakeAsync(()=>{
    const c=sponsoredCatalog(),s=c.openingSponsorship,r=review(),token=signal('synthetic-session');
    session.jwt=token;api.holdings.and.resolveTo(c);api.prepare.and.returnValue(new Promise(()=>{}));
    const f=create();flushMicrotasks();const b=f.componentInstance;
    const consent={packageId:s.consentPackageId,proposalId:s.proposalId,proposal:r.proposal,stage:'READY',
      holdingsRoot:c.snapshotRoot,expiresAt:r.expiresAt,feeCapMojos:s.maximumFeeMojos};
    f.componentRef.setInput('consent',{...consent,packageId:'0x'+'88'.repeat(32)});expect(b.selectedSponsorship()).toBeNull();
    f.componentRef.setInput('consent',consent);expect(b.selectedSponsorship()).toEqual(s);
    token.set('changed-session');expect(b.openingSponsorship()).toBeNull();token.set('synthetic-session');
    b.refresh.now.set(s.expiresAt*1000);b.choose(s.coinId,true);f.componentRef.setInput('maximumFee','0');
    expect(b.selectedSponsorship()).toBeNull();void b.create('OPEN_PROPOSAL');flushMicrotasks();
    expect(api.prepare).not.toHaveBeenCalled();f.detectChanges();expect(f.nativeElement.textContent).toContain('Opening funding is unavailable');f.destroy();
  }));
  it('retains a selection and recovers an offline opening when an actual funding policy becomes available',fakeAsync(()=>{
    const r=review(),c=catalog(),consent={packageId:r.request.consentPackageId,proposalId:r.proposalId,proposal:r.proposal,stage:'READY',
      holdingsRoot:c.snapshotRoot,expiresAt:r.expiresAt,feeCapMojos:'1000000000'};
    const f=create();flushMicrotasks();f.componentRef.setInput('consent',consent);f.componentRef.setInput('maximumFee','0');
    const b=f.componentInstance;b.choose(c.holdings[0].coinId,true);f.detectChanges();
    expect(b.canOpen()).toBeFalse();expect(f.nativeElement.textContent).toContain('Check opening funding');
    void b.create('OPEN_PROPOSAL');flushMicrotasks();expect(api.prepare).not.toHaveBeenCalled();
    api.holdings.and.resolveTo(sponsoredCatalog());void b.refresh.refresh();flushMicrotasks();
    expect(b.coinIds()).toEqual([c.holdings[0].coinId]);expect(b.canOpen()).toBeTrue();
    api.holdings.and.resolveTo(c);void b.refresh.refresh();flushMicrotasks();expect(b.canOpen()).toBeFalse();
    f.componentRef.setInput('executionEnabled',true);expect(b.canOpen()).toBeTrue();
    api.prepare.and.returnValue(new Promise(()=>{}));void b.create('OPEN_PROPOSAL');flushMicrotasks();
    expect(api.prepare.calls.mostRecent().args[0].feeCapMojos).toBe(0);f.destroy();
  }));
  it('recovers a legacy zero-fee request after reload without sending it again or changing prior receipts',fakeAsync(()=>{
    const r=review(),c=sponsoredCatalog(),pending={...r.request,requestKey:'lost-request',feeCapMojos:0,selected:[r.request.selected[0]]};
    sessionStorage.setItem('solslot_generation_holder_prepare:'+r.generationId,JSON.stringify(pending));api.holdings.and.resolveTo(c);
    const f=create();flushMicrotasks();f.componentRef.setInput('maximumFee','0');f.componentRef.setInput('consent',{
      packageId:r.request.consentPackageId,proposalId:r.proposalId,proposal:r.proposal,stage:'READY',
      holdingsRoot:c.snapshotRoot,expiresAt:r.expiresAt,feeCapMojos:'1000000000'});
    const b=f.componentInstance;void b.retry();flushMicrotasks();expect(api.prepare).not.toHaveBeenCalled();
    b.useCurrentOpeningFunding();expect(b.pending()).toBeNull();expect(b.coinIds()).toEqual([r.request.selected[0].coinId]);
    expect(b.reviews()).toEqual([r]);expect(b.canOpen()).toBeTrue();f.destroy();
  }));
  it('links a signed zero-cap review to the already saved funded review for the same holding',fakeAsync(()=>{
    const c=sponsoredCatalog(),r=review();
    r.holders=r.holders.slice(0,1);r.request.selected=r.request.selected.slice(0,1);r.selectedWeight=10_000;
    const paid={...r,feeCapMojos:'1000000000',request:{...r.request,feeCapMojos:1_000_000_000}};
    const old={...r,packageId:'0x'+'87'.repeat(32),feeCapMojos:'0',request:{...r.request,feeCapMojos:0},
      stage:'READY' as const,signatures:[{coinId:c.openingSponsorship.coinId,signedAt:r.createdAt+1}]};
    api.holdings.and.resolveTo(c);api.list.and.resolveTo([old,paid]);const f=create();flushMicrotasks();f.detectChanges();
    const card=f.nativeElement.querySelector('[id="holder-review-'+old.packageId+'"]');
    expect(card.textContent).toContain('zero fee cap');expect(card.querySelector('a').hash).toBe('#holder-review-'+paid.packageId);
    expect(card.textContent).not.toContain('Review signed transaction for submission');expect(api.prepare).not.toHaveBeenCalled();f.destroy();
  }));
  it('focuses the linked ballot when its delayed review arrives and leaves focus alone on later refresh',fakeAsync(()=>{
    const r=review();
    const router=TestBed.inject(Router);
    void router.navigateByUrl('/#holder-review-'+r.packageId);flushMicrotasks();
    let finish!:(rows:GenerationBallotReview[])=>void;
    api.list.and.returnValue(new Promise(resolve=>finish=resolve));
    const f=create();
    expect(f.nativeElement.textContent).toContain('Loading your saved ballot');
    expect(api.list).toHaveBeenCalledOnceWith(r.packageId);
    finish([r]);flushMicrotasks();f.detectChanges();
    const card=f.nativeElement.querySelector('article.review');
    expect(document.activeElement).toBe(card);
    const other=card.querySelector('summary');other.focus();
    api.list.and.resolveTo([r]);void f.componentInstance.refresh.refresh();flushMicrotasks();f.detectChanges();
    expect(document.activeElement).toBe(other);
    expect(api.sign).not.toHaveBeenCalled();expect(api.assemble).not.toHaveBeenCalled();f.destroy();
  }));
  it('offers same-tab sign-in to the exact ballot for an unknown session and recovery for a missing ballot',fakeAsync(()=>{
    const r=review(),key=signal<string|null>(null);
    session.pubkey=key;
    const destination='/committee#holder-review-'+r.packageId;
    void TestBed.inject(Router).navigateByUrl('/#holder-review-'+r.packageId);flushMicrotasks();
    api.list.and.resolveTo([]);const f=create();
    const link=f.nativeElement.querySelector('aside.linked-status a') as HTMLAnchorElement;
    expect(link.target).toBe('');
    expect(new URL(link.href).searchParams.get('returnTo')).toBe(destination);
    expect(api.list).not.toHaveBeenCalled();
    key.set(r.holders[0].context.owner.publicKey);f.detectChanges();flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('This ballot is unavailable for your account');
    expect(f.nativeElement.textContent).toContain('Check for this ballot again');f.destroy();
  }));
  it('explains an incomplete link without sending its fragment to the API',fakeAsync(()=>{
    void TestBed.inject(Router).navigateByUrl('/#holder-review-short');flushMicrotasks();
    const f=create();flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('This ballot link is incomplete');
    // The authenticated catalog also refreshes when the browser regains focus.
    window.dispatchEvent(new Event('focus'));flushMicrotasks();
    expect(api.list).toHaveBeenCalledWith(undefined);
    expect(api.list.calls.allArgs().every((args:any[])=>args[0]===undefined)).toBeTrue();
    expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('refreshes committee access and offers explicit wallet reauthentication if the server rejects an existing session',fakeAsync(()=>{
    const r=review();
    void TestBed.inject(Router).navigateByUrl('/#holder-review-'+r.packageId);flushMicrotasks();
    const f=create(false);
    const retry=jasmine.createSpy();f.componentInstance.refreshCommittee.subscribe(retry);
    f.nativeElement.querySelector('.linked-status button').click();
    expect(retry).toHaveBeenCalledTimes(1);expect(api.list).not.toHaveBeenCalled();
    api.list.and.rejectWith(new HttpErrorResponse({status:401}));
    f.componentRef.setInput('available',true);f.detectChanges();flushMicrotasks();f.detectChanges();
    const link=f.nativeElement.querySelector('.linked-status a') as HTMLAnchorElement;
    expect(new URL(link.href).searchParams.get('reauth')).toBe('1');
    expect(new URL(link.href).searchParams.get('returnTo')).toBe('/committee#holder-review-'+r.packageId);f.destroy();
  }));
  it('acknowledges assembly at the ballot, restores it from server history on reload and reopens without preparing twice',fakeAsync(()=>{
    const r=review();r.stage='READY';
    r.signatures=r.holders.map(row=>({coinId:row.request.sgtCoinId,signedAt:r.createdAt+1}));
    const op:GenerationOperationStatus={...confirmed(r),stage:'PREPARED',confirmedHeight:null,transactionId:null};
    api.list.and.resolveTo([r]);api.assemble.and.resolveTo(op);
    const f=create();flushMicrotasks();f.detectChanges();
    const opened=jasmine.createSpy();f.componentInstance.prepared.subscribe(opened);
    const button=Array.from<HTMLButtonElement>(f.nativeElement.querySelectorAll('article.review button'))
      .find(el=>el.textContent?.includes('Review signed transaction'))!;
    button.click();flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.querySelector('.transaction-feedback [role=status]').textContent).toContain('ready for submission');
    expect(opened).toHaveBeenCalledOnceWith(op);f.destroy();
    const again=create();again.componentRef.setInput('operations',[op]);flushMicrotasks();again.detectChanges();
    const reopened=jasmine.createSpy();again.componentInstance.prepared.subscribe(reopened);
    const saved=again.nativeElement.querySelector('.transaction-feedback button');
    expect(saved.textContent).toContain('Open saved transaction');saved.click();flushMicrotasks();
    expect(reopened).toHaveBeenCalledOnceWith(op);
    expect(api.assemble).toHaveBeenCalledTimes(1);expect(api.sign).not.toHaveBeenCalled();again.destroy();
  }));
  it('shows full recipient vaults, whole-input weight and an assigned action without automatic signatures',fakeAsync(()=>{
    const f=create();flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain(review().holders[0].context.vault.launcherId);
    expect(f.nativeElement.textContent).toContain('15,000 quorum at 50%');expect(f.nativeElement.textContent).toContain('Each selected holding counts in full');
    expect(f.nativeElement.textContent).toContain('Your signature is needed');
    const card=f.nativeElement.querySelector('article.review');
    expect(card.querySelector('.holder-effect').textContent).toContain('your 10,000 SGT counts toward approval and locks in your vault');
    expect(card.querySelector('button.primary').textContent).toContain('Sponsor with 10,000 SGT');
    const fields=card.querySelector('details.wallet-match').textContent;
    if(review().holders[0].request.typedData){
      expect(fields).toContain('Solslot Vault');
      expect(fields).toContain(review().holders[0].request.vaultCoinId);
    }
    expect(f.nativeElement.textContent).toContain(review().proposal.upgrade!.sourceManifestHash);
    expect(f.nativeElement.textContent).toContain(review().proposal.upgrade!.changes[0].newModuleHash);
    expect(f.nativeElement.textContent).toContain('24-hour on-chain wait after ratification');
    expect((f.nativeElement.querySelector('.assigned-action button') as HTMLButtonElement).classList).toContain('primary');
    tick(5000);flushMicrotasks();expect(api.list).toHaveBeenCalledTimes(2);
    expect(api.prepare).not.toHaveBeenCalled();expect(api.sign).not.toHaveBeenCalled();expect(api.assemble).not.toHaveBeenCalled();f.destroy();
  }));
  it('shows assigned requests before selection and repeatedly focuses the review with the current signer first',fakeAsync(()=>{
    const r=review();session.pubkey=()=>r.holders[1].context.owner.publicKey;
    const f=create();flushMicrotasks();f.detectChanges();
    const action=f.nativeElement.querySelector('.your-action a') as HTMLAnchorElement;
    const card=f.nativeElement.querySelector('.review') as HTMLElement;
    expect(action.textContent).toContain('Review 10,000 SGT');
    expect(action.compareDocumentPosition(f.nativeElement.querySelector('.select-holdings')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.querySelector('.assigned-action + .wallet-match')!.textContent).toContain(r.holders[1].context.vault.launcherId);
    expect(f.componentInstance.reviews()[0].holders.map(h=>h.request.sgtCoinId)).toEqual(r.holders.map(h=>h.request.sgtCoinId));
    const scroll=spyOn(card,'scrollIntoView');action.click();f.detectChanges();
    expect(document.activeElement).toBe(card);action.click();f.detectChanges();expect(scroll).toHaveBeenCalledTimes(2);
    const modified=new MouseEvent('click',{ctrlKey:true,cancelable:true});f.componentInstance.openReview(modified,r.packageId);
    expect(modified.defaultPrevented).toBeFalse();expect(scroll).toHaveBeenCalledTimes(2);
    expect(api.sign).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();f.destroy();
  }));
  it('separates the sponsorship minimum from an eligible smaller whole-holding vote',fakeAsync(()=>{
    const r=review(),c=catalog();c.holdings[0].amount=4000;api.holdings.and.resolveTo(c);
    const f=create();flushMicrotasks();f.componentRef.setInput('consent',{
      packageId:r.request.consentPackageId,proposalId:r.proposalId,proposal:r.proposal,stage:'READY',
      holdingsRoot:c.snapshotRoot,expiresAt:r.expiresAt,feeCapMojos:r.feeCapMojos});
    f.componentInstance.choose(c.holdings[0].coinId,true);f.detectChanges();
    expect(f.nativeElement.querySelector('#holder-title').textContent).toBe('Help open this proposal');
    expect(f.nativeElement.textContent).toContain('At least 10,000 SGT is needed to open a proposal');
    expect(f.componentInstance.canOpen()).toBeFalse();
    c.proposalId=r.proposalId;c.votingClosesAt=r.createdAt+3600;f.componentInstance.catalog.set({...c});
    f.componentRef.setInput('snapshot',{proposal:{proposalId:r.proposalId,openedAt:r.createdAt}});
    f.detectChanges();
    expect(f.nativeElement.querySelector('#holder-title').textContent).toBe('Vote with your SGT');
    expect(f.nativeElement.textContent).not.toContain('At least 10,000 SGT is needed to open a proposal');
    const buttons=Array.from(f.nativeElement.querySelectorAll('.select-holdings button')) as HTMLButtonElement[];
    expect(buttons.length).toBe(1);expect(buttons[0].textContent).toContain('Review yes vote · 4,000 SGT');
    expect(buttons[0].disabled).toBeFalse();expect(f.componentInstance.coinIds()).toEqual([c.holdings[0].coinId]);
    expect(api.prepare).not.toHaveBeenCalled();expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('announces the pending wallet prompt and prevents duplicate signatures or status churn',fakeAsync(()=>{
    const f=create();flushMicrotasks();const r=f.componentInstance.reviews()[0];let resolve!:(v:GenerationBallotReview)=>void;
    api.sign.and.returnValue(new Promise(v=>resolve=v));void f.componentInstance.sign(r,r.holders[0]);void f.componentInstance.sign(r,r.holders[0]);flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Open browser wallet and approve the pending SGT signature request.');
    tick(5000);flushMicrotasks();expect(api.sign).toHaveBeenCalledTimes(1);expect(api.list).toHaveBeenCalledTimes(1);
    resolve({...r,signatures:[{coinId:r.request.selected[0].coinId,signedAt:r.createdAt+10}]});flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Signature recorded');f.destroy();
  }));
  it('names Sage when a BLS prompt is waiting instead of leaving a generic connecting state',fakeAsync(()=>{
    const r=review();r.holders[0].context.owner.authType=1;api.list.and.resolveTo([r]);api.sign.and.returnValue(new Promise(()=>{}));
    const f=create();flushMicrotasks();void f.componentInstance.sign(f.componentInstance.reviews()[0],f.componentInstance.reviews()[0].holders[0]);flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Open Sage and approve the pending SGT signature request.');f.destroy();
  }));
  it('retains a signature after a lost response, stale poll and original deadline',fakeAsync(()=>{
    const f=create();flushMicrotasks();const r=f.componentInstance.reviews()[0],confirmed={...r,signatures:[{coinId:r.request.selected[0].coinId,signedAt:r.createdAt+10}]};
    api.sign.and.rejectWith(new Error('synthetic network loss'));api.list.and.resolveTo([confirmed]);void f.componentInstance.sign(r,r.holders[0]);flushMicrotasks();
    expect(f.componentInstance.signed(f.componentInstance.reviews()[0],r.holders[0])).toBeTrue();
    api.list.and.resolveTo([r]);void f.componentInstance.refresh.refresh();flushMicrotasks();
    expect(f.componentInstance.signed(f.componentInstance.reviews()[0],r.holders[0])).toBeTrue();expect(f.componentInstance.reviews()[0].expiresAt).toBe(r.expiresAt);f.destroy();
  }));
  for(const reason of ['WALLET_PENDING','WALLET_REJECTED','WALLET_UNAVAILABLE','WRONG_ACCOUNT','REVIEW_CHANGED'] as const){
    it('shows actionable '+reason+' feedback from the holder button and preserves the saved review',fakeAsync(()=>{
      const f=create();flushMicrotasks();f.detectChanges();const original=structuredClone(f.componentInstance.reviews()[0]);
      const failure=new GenerationBallotSigningError(reason,original.holders[0].context.owner.address);api.sign.and.rejectWith(failure);
      (f.nativeElement.querySelector('.assigned-action button') as HTMLButtonElement).click();flushMicrotasks();f.detectChanges();
      expect(api.sign).toHaveBeenCalledOnceWith(original,original.holders[0].request.sgtCoinId);
      expect(f.nativeElement.textContent).toContain(failure.message);expect(f.componentInstance.reviews()[0]).toEqual(original);
      expect(f.componentInstance.busy()).toBeNull();expect(api.prepare).not.toHaveBeenCalled();expect(api.assemble).not.toHaveBeenCalled();f.destroy();
    }));
  }
  it('does not render arbitrary provider or HTTP response bodies',fakeAsync(()=>{
    const f=create();flushMicrotasks();const r=f.componentInstance.reviews()[0];api.sign.and.rejectWith(new Error('<html>private upstream payload</html>'));
    void f.componentInstance.sign(r,r.holders[0]);flushMicrotasks();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('A lost response does not erase a recorded signature');
    expect(f.nativeElement.textContent).not.toContain('private upstream payload');f.destroy();
  }));
  it('loads saved holder reviews immediately when access becomes ready without a fake successful check',fakeAsync(()=>{
    const f=create(false);flushMicrotasks();f.detectChanges();
    expect(api.list).not.toHaveBeenCalled();expect(api.holdings).not.toHaveBeenCalled();expect(f.componentInstance.refresh.lastUpdated()).toBeNull();
    f.componentRef.setInput('available',true);f.detectChanges();flushMicrotasks();f.detectChanges();
    expect(api.list).toHaveBeenCalledTimes(1);expect(api.holdings).toHaveBeenCalledTimes(1);
    expect(f.componentInstance.assignedActions().length).toBe(1);expect(api.sign).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();f.destroy();
  }));
  it('refreshes after a new sign-in without polling or duplicate reads during a pending wallet action',fakeAsync(()=>{
    const key=signal<string|null>(null);session.pubkey=key;
    const f=create();flushMicrotasks();f.detectChanges();expect(api.list).not.toHaveBeenCalled();
    key.set(review().holders[0].context.owner.publicKey);f.detectChanges();flushMicrotasks();f.detectChanges();expect(api.list).toHaveBeenCalledTimes(1);
    let complete!:(r:GenerationBallotReview)=>void;api.sign.and.returnValue(new Promise(resolve=>complete=resolve));
    const r=f.componentInstance.reviews()[0];void f.componentInstance.sign(r,r.holders[0]);flushMicrotasks();f.detectChanges();
    key.set(r.holders[1].context.owner.publicKey);f.detectChanges();flushMicrotasks();f.detectChanges();
    expect(api.list).toHaveBeenCalledTimes(1);expect(api.sign).toHaveBeenCalledTimes(1);
    complete(r);flushMicrotasks();f.detectChanges();flushMicrotasks();f.detectChanges();
    expect(api.list).toHaveBeenCalledTimes(2);expect(api.holdings).toHaveBeenCalledTimes(2);expect(api.sign).toHaveBeenCalledTimes(1);f.destroy();
  }));
  for(const change of ['logout','account','token','generation'] as const){
    it('discards delayed holder reads after '+change+' without marking the old session successful',fakeAsync(()=>{
      const key=signal<string|null>(review().holders[0].context.owner.publicKey),token=signal<string|null>('synthetic-jwt');
      session.pubkey=key;session.jwt=token;let resolveReviews!:(r:GenerationBallotReview[])=>void,resolveCatalog!:(c:HolderCatalog)=>void;
      api.list.and.returnValue(new Promise(resolve=>resolveReviews=resolve));api.holdings.and.returnValue(new Promise(resolve=>resolveCatalog=resolve));
      const f=create();flushMicrotasks();f.detectChanges();expect(api.list).toHaveBeenCalledTimes(1);
      if(change==='logout'){key.set(null);token.set(null);}
      if(change==='account')key.set(review().holders[1].context.owner.publicKey);
      if(change==='token')token.set('replacement-session');
      if(change==='generation')runtime.generationId='0x'+'55'.repeat(32);
      f.detectChanges();flushMicrotasks();expect(api.list).toHaveBeenCalledTimes(1);
      resolveReviews([review()]);resolveCatalog(catalog());flushMicrotasks();
      expect(f.componentInstance.reviews()).toEqual([]);expect(f.componentInstance.catalog()).toBeNull();
      expect(f.componentInstance.refresh.lastUpdated()).toBeNull();expect(f.componentInstance.refresh.error()).not.toBeNull();
      expect(api.sign).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
      if(change==='account' || change==='token'){
        api.list.and.resolveTo([]);api.holdings.and.resolveTo(catalog());f.detectChanges();flushMicrotasks();f.detectChanges();
        expect(api.list).toHaveBeenCalledTimes(2);expect(api.holdings).toHaveBeenCalledTimes(2);
      }
      f.destroy();
    }));
  }
  it('rejects altered cached deadlines and locally stops expired signature actions',fakeAsync(()=>{
    const f=create();flushMicrotasks();const r=f.componentInstance.reviews()[0];
    api.list.and.resolveTo([{...r,expiresAt:r.expiresAt+100}]);void f.componentInstance.refresh.refresh();flushMicrotasks();
    expect(f.componentInstance.refresh.error()).not.toBeNull();expect(f.componentInstance.reviews()[0].expiresAt).toBe(r.expiresAt);
    f.componentInstance.refresh.now.set(r.expiresAt*1000);void f.componentInstance.sign(r,r.holders[0]);flushMicrotasks();f.detectChanges();
    expect(api.sign).not.toHaveBeenCalled();expect(f.nativeElement.textContent).toContain('Signing window ended');f.destroy();
  }));
  it('selects complete inputs without inventing amounts and preserves selection when the input disappears',fakeAsync(()=>{
    const f=create();flushMicrotasks();const c=catalog();f.componentInstance.choose(c.holdings[0].coinId,true);f.componentInstance.choose(c.holdings[1].coinId,true);
    expect(f.componentInstance.selectedWeight()).toBe(20000);
    api.holdings.and.resolveTo({...c,holdings:[c.holdings[1]]});void f.componentInstance.refresh.refresh();flushMicrotasks();
    expect(f.componentInstance.coinIds().length).toBe(2);expect(f.componentInstance.canPrepare()).toBeFalse();
    expect(api.prepare).not.toHaveBeenCalled();f.destroy();
  }));
  it('limits a whole-holding review to 32 unique inputs without silently dropping any selection',fakeAsync(()=>{
    const c=catalog();c.holdings=Array.from({length:33},(_,i)=>({name:'Synthetic holder '+i,ownerPuzzleHash:c.holdings[0].ownerPuzzleHash,
      coinId:'0x'+(i+1).toString(16).padStart(64,'0'),vaultLauncherId:'0x'+(i+101).toString(16).padStart(64,'0'),amount:100}));
    api.holdings.and.resolveTo(c);const f=create();flushMicrotasks();const component=f.componentInstance;
    c.holdings.slice(0,32).forEach(h=>component.choose(h.coinId,true));component.choose(c.holdings[0].coinId,true);
    expect(component.coinIds().length).toBe(32);expect(component.selectedWeight()).toBe(3200);expect(component.canPrepare()).toBeTrue();
    component.choose(c.holdings[32].coinId,true);
    expect(component.coinIds()).toEqual(c.holdings.slice(0,32).map(h=>h.coinId));expect(component.error()).toContain('32 holdings');
    component.choose(c.holdings[0].coinId,false);component.choose(c.holdings[32].coinId,true);
    expect(component.coinIds().length).toBe(32);expect(component.canPrepare()).toBeTrue();
    component.coinIds.set(c.holdings.map(h=>h.coinId));expect(component.canPrepare()).toBeFalse();
    component.coinIds.set([c.holdings[0].coinId,c.holdings[0].coinId]);expect(component.canPrepare()).toBeFalse();
    expect(api.prepare).not.toHaveBeenCalled();f.destroy();
  }));
  it('keeps native checkbox state aligned at the 32-holding limit and allows deselection',fakeAsync(()=>{
    const c=catalog();c.holdings=Array.from({length:33},(_,i)=>({name:'Synthetic holder '+i,ownerPuzzleHash:c.holdings[0].ownerPuzzleHash,
      coinId:'0x'+(i+1).toString(16).padStart(64,'0'),vaultLauncherId:'0x'+(i+101).toString(16).padStart(64,'0'),amount:100}));
    api.holdings.and.resolveTo(c);const f=create();flushMicrotasks();f.detectChanges();
    const inputs=Array.from(f.nativeElement.querySelectorAll('.holding input')) as HTMLInputElement[];
    inputs.slice(0,32).forEach(input=>{input.click();f.detectChanges();});
    expect(inputs.slice(0,32).every(input=>input.checked && !input.disabled)).toBeTrue();
    expect(inputs[32].disabled).toBeTrue();inputs[32].click();f.detectChanges();
    expect(inputs[32].checked).toBeFalse();expect(f.componentInstance.coinIds()).toEqual(c.holdings.slice(0,32).map(h=>h.coinId));
    expect(f.nativeElement.querySelector('.weight').textContent).toContain('32 holdings selected · 3,200 SGT');
    inputs[0].click();f.detectChanges();expect(inputs[0].checked).toBeFalse();expect(inputs[32].disabled).toBeFalse();
    inputs[32].click();f.detectChanges();
    expect(inputs[32].checked).toBeTrue();expect(inputs[32].disabled).toBeFalse();
    expect(inputs[0].checked).toBeFalse();expect(inputs[0].disabled).toBeTrue();
    expect(f.componentInstance.coinIds()).toEqual(c.holdings.slice(1).map(h=>h.coinId));
    expect(api.prepare).not.toHaveBeenCalled();expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('disables competing holdings from a selected vault and re-enables them after deselection',fakeAsync(()=>{
    const c=catalog(),original=c.holdings[0],other=c.holdings[1];
    c.holdings=[original,{...original,coinId:'0x'+'11'.repeat(32)},other];
    api.holdings.and.resolveTo(c);const f=create();flushMicrotasks();f.detectChanges();
    const inputs=Array.from(f.nativeElement.querySelectorAll('.holding input')) as HTMLInputElement[];
    inputs[0].click();f.detectChanges();
    expect(inputs[0].checked).toBeTrue();expect(inputs[0].disabled).toBeFalse();expect(inputs[1].disabled).toBeTrue();
    inputs[1].click();f.detectChanges();expect(inputs[1].checked).toBeFalse();expect(inputs[2].disabled).toBeFalse();
    inputs[2].click();f.detectChanges();expect(inputs[2].checked).toBeTrue();
    inputs[0].click();f.detectChanges();expect(inputs[1].disabled).toBeFalse();inputs[1].click();f.detectChanges();
    expect(inputs[1].checked).toBeTrue();expect(inputs[1].disabled).toBeFalse();
    expect(inputs[0].checked).toBeFalse();expect(inputs[0].disabled).toBeTrue();
    expect(f.componentInstance.coinIds()).toEqual([c.holdings[2].coinId,c.holdings[1].coinId]);
    expect(api.prepare).not.toHaveBeenCalled();expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('keeps verified confirmed reviews successful after expiry without changing signing deadlines',fakeAsync(()=>{
    const r=review(),f=create();flushMicrotasks();
    f.componentRef.setInput('operations',[confirmed(r)]);f.componentInstance.refresh.now.set(r.expiresAt*1000);f.detectChanges();
    const card=f.nativeElement.querySelector('.review') as HTMLElement;
    expect(card.classList.contains('expired')).toBeFalse();
    expect(card.textContent).toContain('confirmed in block 12,345');
    expect(card.textContent).not.toContain('Signing window ended');expect(card.querySelector('button')).toBeNull();
    expect(f.componentInstance.expired(r)).toBeTrue();expect(f.componentInstance.reviews()[0].expiresAt).toBe(r.expiresAt);
    void f.componentInstance.sign(r,r.holders[0]);flushMicrotasks();expect(api.sign).not.toHaveBeenCalled();
    f.componentRef.setInput('operations',[]);f.detectChanges();
    expect(card.classList.contains('expired')).toBeTrue();expect(card.textContent).toContain('Signing window ended');f.destroy();
  }));
  it('does not present unconfirmed or mismatched operation receipts as a successful vote',fakeAsync(()=>{
    const r=review(),f=create();flushMicrotasks();f.componentInstance.refresh.now.set(r.expiresAt*1000);
    const mutations:Array<(op:GenerationOperationStatus)=>void>=[
      op=>{op.stage='SUBMITTED';op.confirmedHeight=null;},op=>{op.transactionId=null;},op=>{op.confirmedHeight=0;},
      op=>{op.generationId='0x'+'11'.repeat(32);},
      op=>{(op.review as HolderBallotOperationReview).packageId='0x'+'22'.repeat(32);},
      op=>{(op.review as HolderBallotOperationReview).proposalId='0x'+'33'.repeat(32);},
      op=>{(op.review as HolderBallotOperationReview).snapshotRoot='0x'+'44'.repeat(32);},
      op=>{(op.review as HolderBallotOperationReview).selectedWeight+=1;},
      op=>{(op.review as HolderBallotOperationReview).selected[0].coinId='0x'+'55'.repeat(32);},
      op=>{op.feeCapMojos=String(Number(op.feeCapMojos)+1);}
    ];
    for(const mutate of mutations){
      const receipt=confirmed(r);mutate(receipt);f.componentRef.setInput('operations',[receipt]);f.detectChanges();
      expect(f.componentInstance.confirmedReceipt(r)).toBeUndefined();
      expect(f.nativeElement.querySelector('.review').textContent).toContain('Signing window ended');
    }
    expect(api.sign).not.toHaveBeenCalled();expect(api.assemble).not.toHaveBeenCalled();f.destroy();
  }));
  it('persists a failed preparation key across refresh and retries only the exact request',fakeAsync(()=>{
    const r=review(),req=r.request,key='solslot_generation_holder_prepare:'+r.generationId;sessionStorage.setItem(key,JSON.stringify(req));
    api.list.and.resolveTo([]);const f=create();api.prepare.and.rejectWith(new Error('lost preparation response'));flushMicrotasks();
    void f.componentInstance.retry();flushMicrotasks();expect(api.prepare.calls.mostRecent().args[0]).toEqual(req);
    expect(sessionStorage.getItem(key)).toBe(JSON.stringify(req));expect(f.componentInstance.pending()).toEqual(req);
    f.componentInstance.choose(catalog().holdings[0].coinId,true);expect(f.componentInstance.canPrepare()).toBeFalse();f.destroy();
  }));
  it('pauses hidden-tab polling and refreshes on return without wallet prompts',fakeAsync(()=>{
    let visible=true;spyOnProperty(document,'visibilityState','get').and.callFake(()=>visible?'visible':'hidden');
    const f=create();flushMicrotasks();visible=false;document.dispatchEvent(new Event('visibilitychange'));tick(30000);flushMicrotasks();
    expect(api.list).toHaveBeenCalledTimes(1);visible=true;document.dispatchEvent(new Event('visibilitychange'));flushMicrotasks();
    expect(api.list).toHaveBeenCalledTimes(2);expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
  it('shows only the scoped reopening effect before signing',fakeAsync(()=>{
    const r=review();r.proposal={kind:'REOPEN',billHash:r.proposal.billHash,pauseEpoch:2,scope:3};api.list.and.resolveTo([r]);
    const f=create();flushMicrotasks();f.detectChanges();
    const card=f.nativeElement.querySelector('.review');expect(card.textContent).toContain('New proposals');expect(card.textContent).toContain('New mints');
    expect(card.textContent).not.toContain('New offers');expect(card.textContent).toContain('24-hour on-chain wait');
    expect(card.textContent).toContain('funded redemptions and earned claims stay available');
    expect(api.sign).not.toHaveBeenCalled();f.destroy();
  }));
});
