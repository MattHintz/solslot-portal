import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {ConfirmedAdmin} from './confirmed-admin.component';
import {GenerationConsentReview} from './app/services/generation-consent.service';
import {environment} from './environments/environment';
import fixture from './app/utils/generation-statutes-consent.fixture.json';
import {MainnetOpeningStatus, validateOpeningStatus} from './mainnet-holder-opening';

// Synthetic display input for the boundary after the consent verifier succeeds.
const review={...fixture.review, network:'mainnet',stage:'READY', votingSeconds:259200} as unknown as GenerationConsentReview;
const now=2_000_000_000;
const ready:MainnetOpeningStatus={
  network:'mainnet',generationId:review.generationId,packageId:review.packageId,requestDigest:review.requestDigest,
  proposalId:review.proposalId!,checkedAt:now,approvalStage:'READY',stage:'READY_FOR_SPONSOR',
  openedAt:null,votingClosesAt:null,votingSeconds:259200,yesWeight:null,requiredVotes:null,eligibleSupply:null,
  approved:null,sponsorHandoff:{kind:'OPEN_PROPOSAL',consentPackageId:review.packageId,generationId:review.generationId,
    proposalId:review.proposalId!,expectedInputs:{...review.expectedInputs,components:{}},minimumEligibleSgt:10000,feeCapMojos:review.feeCapMojos},
};
const voting:MainnetOpeningStatus={...ready,stage:'VOTING',openedAt:now-1,votingClosesAt:now-1+259200,
  yesWeight:10000,requiredVotes:review.requiredVotes,eligibleSupply:review.eligibleSupply,sponsorHandoff:null};

describe('Sunnymeade holder opening status',()=>{
  it('distinguishes publication, the anchored voting window, finalization and the result',()=>{
    for(const stage of ['AWAITING_APPROVALS','APPROVAL_EXPIRED','INPUTS_CHANGED','OTHER_VOTE_ACTIVE','OPENING_BLOCKED','CONFIRMING_OPENING'] as const){
      const approvalStage=stage==='AWAITING_APPROVALS'?'AWAITING_APPROVALS':stage==='APPROVAL_EXPIRED'?'EXPIRED':'READY';
      expect(validateOpeningStatus({...ready,...(stage==='CONFIRMING_OPENING'?voting:{}),openedAt:null,votingClosesAt:null,
        approvalStage,stage,sponsorHandoff:null},review,now).stage).toBe(stage);
    }
    expect(validateOpeningStatus(ready,review,now).openedAt).toBeNull();
    expect(validateOpeningStatus(voting,review,now).yesWeight).toBe(10000);
    const ended={...voting,openedAt:now-259200,votingClosesAt:now};
    expect(validateOpeningStatus({...ended,stage:'AWAITING_FINALIZATION'},review,now).approved).toBeNull();
    for(const approved of [true,false])expect(validateOpeningStatus({...ended,stage:'CLOSED',approved},review,now).approved).toBe(approved);
  });

  it('rejects foreign, stale and inconsistent status or unsigned handoff records',()=>{
    const h=ready.sponsorHandoff!;
    for(const row of [
      {...ready,network:'testnet11'},{...ready,packageId:review.requestDigest},{...ready,proposalId:review.packageId},
      {...ready,requestDigest:review.packageId},{...ready,generationId:review.packageId},{...ready,stage:'SUBMITTED'},
      {...ready,checkedAt:now-600},{...ready,sponsorHandoff:{...h,feeCapMojos:'999999'}},
      {...ready,sponsorHandoff:{...h,expectedInputs:{...h.expectedInputs,holdings:review.packageId}}},
      {...ready,sponsorHandoff:{...h,sendTo:'https://example.invalid'}},{...ready,stage:'CLOSED'},
      {...ready,sponsorHandoff:null},{...voting,votingClosesAt:now+3600},{...voting,openedAt:null},
      {...voting,eligibleSupply:970000},{...voting,yesWeight:-1},{...voting,requiredVotes:1},
    ])expect(()=>validateOpeningStatus(row,review,now)).toThrow();
  });
});

describe('Mainnet founder desk holder handoff',()=>{
  beforeEach(()=>{
    spyOn(Date,'now').and.returnValue(now*1000);
    TestBed.configureTestingModule({imports:[ConfirmedAdmin],providers:[provideHttpClient(),provideHttpClientTesting()]});
  });
  function start(){
    const fixture=TestBed.createComponent(ConfirmedAdmin),comp=fixture.componentInstance;
    spyOn(comp,'config').and.returnValue({generation:review.generationId} as any);
    Object.assign(comp,{valuation:{proposalId:review.proposalId,requestDigest:review.requestDigest,request:review.request},
      session:{wallet:'local-fixture',key:'local-key',slot:0,expires:now+600,token:'tab-test-only',remote:false}});
    comp.seat.set(1);comp.rows.set([review]);fixture.detectChanges();
    return {fixture,comp,http:TestBed.inject(HttpTestingController),url:environment.faucetApi+'/valuation/admin/generation/consents/'+review.packageId};
  }
  it('opens the signed-in holder handoff using only authenticated reads and shares a clean review link',async()=>{
    const {fixture,comp,http,url}=start();
    const b=[...fixture.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Review this action');
    b.click();
    const read=http.expectOne(url+'/opening-status');
    expect(read.request.method).toBe('GET');expect(read.request.headers.get('Authorization')).toBe('Bearer tab-test-only');
    read.flush(ready);await fixture.whenStable();fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('View unsigned handoff for the operator');
    expect(fixture.nativeElement.textContent).toContain('10000 eligible SGT');
    const copy=[...fixture.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Copy proposal link');
    expect(copy).toBeTruthy();
    const link=new URL(comp.reviewLink(review),location.href);
    expect(link.search).toBe('?review='+review.packageId);expect(link.hash).toBe('#approvals');
    expect(link.href).not.toContain('tab-test-only');
    const refresh=comp.refreshOpening();http.expectOne(url+'/opening-status').flush(voting);await refresh;fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('progress[aria-label="Confirmed yes votes"]').value).toBe(10000);
    expect(fixture.nativeElement.textContent).not.toContain('View unsigned handoff');
    const failure=comp.refreshOpening();http.expectOne(url+'/opening-status').flush({}, {status:503,statusText:'Unavailable'});
    await failure;fixture.detectChanges();expect(comp.opening()).toBeNull();expect(fixture.nativeElement.textContent).toContain('could not be verified');
    http.verify();
  });
  it('restores the pinned package after sign-in and discards a response that arrives after logout',async()=>{
    const {comp,http,url}=start();
    Object.assign(comp,{linkedPackage:review.packageId});
    spyOn<any>(comp,'review').and.returnValue(review);
    const restoring=comp.refresh();
    http.expectOne(url).flush(review);
    await Promise.resolve();await Promise.resolve();
    const pending=http.expectOne(url+'/opening-status');
    comp.logout();pending.flush(ready);await restoring;
    expect(comp.chosen()).toBeNull();expect(comp.opening()).toBeNull();expect(comp.seat()).toBeNull();http.verify();
  });
});
