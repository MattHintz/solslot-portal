import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {computeAddress,sha256,toUtf8Bytes} from 'ethers';
import {canonicalConsent} from './app/utils/generation-consent-review';
import {generation,inspectEdition,collection} from './mainnet-edition-check';
import {verifyPublication,openBefore} from './sunnymeade-publication';
import {assets,verifyReadiness} from './sunnymeade-readiness';
import {ConfirmedAdmin} from './confirmed-admin.component';
import {SunnymeadeReadiness} from './sunnymeade-readiness.component';
import {openingSponsor} from './app/utils/sunnymeade-opening-sponsor';
import sample from './sunnymeade-test-publication.json';

const time=sample.review.checkedAt;
const source=()=>inspectEdition(sample.source).hashes!;
const raw=()=>structuredClone(sample.review);
function setup(slot=0){
  const f=TestBed.createComponent(ConfirmedAdmin),c=f.componentInstance;
  const k=sample.pins.daily[slot],wallet=slot?'chia_bls:'+k:computeAddress(k).toLowerCase();
  spyOn(c,'config').and.returnValue(sample.pins);
  Object.assign(c,{editionPin:source(),valuation:{requestDigest:openingSponsor.publicationDigest},
    session:{slot,key:k,wallet,token:'test-session',expires:time+2000}});
  c.seat.set(slot+1);
  return c;
}
describe('Sunnymeade owner and co-administrator',()=>{
  beforeEach(()=>{
    spyOn(Date,'now').and.returnValue(time*1000);
    TestBed.configureTestingModule({imports:[ConfirmedAdmin,SunnymeadeReadiness],providers:[provideHttpClient()]});
  });
  it('rebuilds the native Python proposal, signatures and deadline from the independent 100 rows',()=>{
    const valid=verifyPublication(raw(),sample.pins,source(),time);
    expect(valid.packageId).toBe(sample.review.packageId);
    expect(()=>verifyPublication(raw(),sample.pins,source(),time+31)).toThrow();
    expect(()=>verifyPublication({...raw(),checkedAt:openBefore},sample.pins,source(),openBefore)).toThrow();
  });
  it('refuses altered actions even after recomputing the public identifier',()=>{
    for(const change of [
      {governanceNonce:2},{network:'testnet11'},{eligibleSupply:1},{votingSeconds:3600},
      {targetPuzzleHash:collection},{editionHash:generation},{billHash:generation},{authorityInnerHash:generation},
      {holdingsRoot:generation},{sourceSha256:collection},{openBefore:openBefore+1},{issuedAt:time-60},
      {authorityDelegatedHash:generation},{challenges:[...raw().publication.challenges].reverse()},
    ]){
      const r=raw();Object.assign(r.publication,change);
      r.packageId=sha256(toUtf8Bytes(canonicalConsent(r.publication)));
      expect(()=>verifyPublication(r,sample.pins,source(),time)).toThrow();
    }
  });
  it('requires an explicit prepare and never posts the local source',async()=>{
    const c=setup(),api=spyOn<any>(c,'request').and.resolveTo(raw());
    await c.publicationAction({action:'prepare',source:source(),current:()=>true});
    expect(api).toHaveBeenCalledTimes(1);
    const [method,url,body]=api.calls.first().args;
    expect(method).toBe('POST');expect(url).toContain('/publication/prepare');
    expect(Object.keys(body as object).sort()).toEqual(['billHash','editionHash','sourceSha256']);
  });
  it('rechecks before a single wallet prompt and recovers a lost answer by receipt',async()=>{
    const c=setup(),prior=verifyPublication(raw(),sample.pins,source(),time);
    const wallet=computeAddress(sample.pins.daily[0]).toLowerCase();
    Object.assign(c,{evm:{address:()=>wallet,signAuthorityV3ChiaAction:jasmine.createSpy().and.resolveTo('synthetic')}});
    let saved=false;
    const requests=spyOn<any>(c,'request').and.callFake(async(method:string)=>{
      if(method==='POST'){saved=true;throw Error('reply lost');}
      return {...raw(),seats:saved?[0]:[]};
    });
    const cmd={action:'sign' as const,source:source(),current:()=>true,prior};
    await expectAsync(c.publicationAction(cmd)).toBeRejected();
    expect((await c.publicationAction({...cmd,action:'read'})).seats).toEqual([0]);
    expect((await c.publicationAction(cmd)).seats).toEqual([0]);
    expect(c.evm.signAuthorityV3ChiaAction).toHaveBeenCalledTimes(1);
    expect(requests.calls.allArgs().map(r=>r[0])).toEqual(['GET','POST','GET','GET']);
  });
  it('never prompts after a seat change or file change',async()=>{
    const c=setup(),prior=verifyPublication(raw(),sample.pins,source(),time);
    const sign=spyOn(c.evm,'signAuthorityV3ChiaAction');
    spyOn<any>(c,'request').and.callFake(async()=>{c.logout();return raw();});
    for(const active of [false,true]){
      await expectAsync(c.publicationAction({action:'sign',prior,source:source(),current:()=>active})).toBeRejected();
    }
    expect(sign).not.toHaveBeenCalled();
  });
  it('keeps the proposal hidden until the independent file, applied valuation and seat agree',async()=>{
    const c=setup(),f=TestBed.createComponent(SunnymeadeReadiness),panel=f.componentInstance;
    f.componentRef.setInput('publication',c.publicationSeat);
    f.componentRef.setInput('sessionEnd',time+100);
    f.componentRef.setInput('read',()=>Promise.reject());
    f.detectChanges();
    const status={schema:1,network:'mainnet',generationId:generation,collectionId:collection,checkedAt:time,readOnly:true,
      valuationApplied:true,statutesRevision:1,issuedCount:0,vote:null,routes:assets.map(a=>({...a,active:false}))};
    panel.snapshot.set(verifyReadiness(status,time));f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('Prepare the 100-deed proposal');
    panel.local.set(inspectEdition(sample.source));f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Prepare the 100-deed proposal');
    panel.saved.set({...verifyPublication(raw(),sample.pins,source(),time),seats:[0,1]});f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Both publication approvals recorded');
    expect(f.nativeElement.textContent).not.toContain('Review publication in my wallet');
    panel.clearFile();f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('Both publication approvals recorded');
  });
  it('separates issuance, sales and route votes and hides the opening deadline once voting',()=>{
    const f=TestBed.createComponent(SunnymeadeReadiness),panel=f.componentInstance;
    f.componentRef.setInput('sessionEnd',time+100);
    f.componentRef.setInput('read',()=>Promise.reject());
    const status={schema:1,network:'mainnet',generationId:generation,collectionId:collection,checkedAt:time,readOnly:true,
      valuationApplied:true,statutesRevision:1,issuedCount:0,vote:null,routes:assets.map(a=>({...a,active:false}))};
    const show=(next:unknown)=>{
      panel.snapshot.set(verifyReadiness(next,time));f.detectChanges();return f.nativeElement.textContent;
    };
    expect(show(status)).toContain('Confirm the issuance vote opening before');
    const vote={proposalId:sample.review.publication.proposalId,kind:'ISSUANCE',closesAt:time+259200,
      yesWeight:10000,requiredVotes:15000,eligibleSupply:30000};
    expect(show({...status,vote})).toContain('Collect fresh SGT support');
    expect(f.nativeElement.textContent).not.toContain('Confirm the issuance vote opening before');
    expect(show({...status,issuedCount:1})).toContain('Do not submit another edition');
    expect(show({...status,issuedCount:100})).toContain('Confirm checkout separately');
    expect(f.nativeElement.textContent).not.toContain('Server issuance dossier pending');
  });
});
