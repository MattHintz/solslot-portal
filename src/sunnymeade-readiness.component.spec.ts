import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController,provideHttpClientTesting} from '@angular/common/http/testing';
import {TestBed} from '@angular/core/testing';
import {sha256,toUtf8Bytes} from 'ethers';
import {canonicalConsent} from './app/utils/generation-consent-review';
import {openingSponsor} from './app/utils/sunnymeade-opening-sponsor';
import {ConfirmedAdmin} from './confirmed-admin.component';
import {environment} from './environments/environment';
import {blankSource,collection,generation,inspectEdition,inspectFile} from './mainnet-edition-check';
import sample from './mainnet-edition.simulation.json';
import {assets,Readiness,verifyReadiness} from './sunnymeade-readiness';
import {SunnymeadeReadiness} from './sunnymeade-readiness.component';

const at=1797290000;
function observation():Readiness{
  return {schema:1,network:'mainnet',generationId:generation,collectionId:collection,checkedAt:at,
    readOnly:true,valuationApplied:false,statutesRevision:0,issuedCount:0,
    vote:{kind:'VALUATION',proposalId:sample.source.valuationBill,closesAt:at+6000,
      yesWeight:20000,requiredVotes:15000,eligibleSupply:30000},
    routes:assets.map(({assetId})=>({assetId,active:false}))};
}
function applied(){
  return {...observation(),vote:null,valuationApplied:true,statutesRevision:1};
}
function draft(){
  const s=structuredClone(sample.source);
  const hash=(v:string)=>sha256(toUtf8Bytes('Test only '+v));
  s.metadataRoot=hash('a');s.previewHash=hash('b');s.propertyId=hash('c');
  s.pricingRound=hash('d');s.approvedTermsDigest=hash('e');
  s.funding.forEach((row,i)=>row.launcherParent=hash('row'+i));
  const hashes=inspectEdition(s).hashes!;
  return {...sample,mode:'UNSIGNED_REVIEW',source:s,sourceSha256:hashes.sourceSha256,bill:{
    ...sample.bill,billHash:hashes.billHash,mainnetMint:{...sample.bill.mainnetMint,editionHash:hashes.editionHash}}};
}
describe('Sunnymeade read-only issuance checks',()=>{
  it('shows each missing authority field and every incomplete funding row',()=>{
    const v=inspectFile(JSON.stringify(blankSource(),null,2)+'\n');
    expect(v.ready).toBe(0);expect(v.hashes).toBeNull();
    expect(v.missing.sort()).toEqual(['approvedTermsDigest','metadataRoot','previewHash','pricingRound','propertyId','xchPriceMinor']);
    expect(v.groups.length).toBe(10);
    expect(v.groups[9].rows[9]).toEqual({ordinal:100,gaps:['launcherParent','sealedParMojos']});
  });
  it('reconstructs the exact Python CLVM sample and rejects simulation relabeling',()=>{
    const v=inspectFile(canonicalConsent(sample));
    expect(v.simulation).toBeTrue();expect(v.ready).toBe(100);
    expect(v.hashes?.billHash).toEqual(sample.bill.billHash);
    expect(v.hashes?.editionHash).toEqual(sample.bill.mainnetMint.editionHash);
    expect(()=>inspectEdition({...sample,mode:'UNSIGNED_REVIEW'})).toThrow();
    expect(()=>verifyReadiness({...applied(),issuanceReview:sample},at)).toThrow();
  });
  it('requires a fresh first valuation, a free ballot and the full remaining window',()=>{
    const server={...applied(),issuanceReview:draft()};
    for(const patch of [{statutesRevision:2},{issuedCount:100},{valuationApplied:false},
        {vote:observation().vote},{checkedAt:at-31},{routes:assets.map(a=>({...a,active:true}))}])
      expect(()=>verifyReadiness({...server,...patch},at)).toThrow();
    const latest=1797606000-259200;
    expect(()=>verifyReadiness({...server,checkedAt:latest},latest)).toThrow();
    expect(verifyReadiness({...server,checkedAt:latest-1},latest-1).issuance?.ready).toBe(100);
  });
  it('reports changes at the end of the edition and never accepts duplicate parents',()=>{
    const input=draft();
    expect(verifyReadiness({...applied(),issuanceReview:input},at).issuance?.ready).toBe(100);
    const first=input.source.funding[0],last=input.source.funding[99];
    input.source.funding[99]={...last,launcherParent:first.launcherParent};
    expect(()=>inspectEdition(input.source)).toThrow();
    input.source.funding[99]={...last,sealedParMojos:'1'};
    expect(()=>inspectEdition(input.source)).toThrow();
    input.source.funding[99]={...last,sharePpm:9900};
    expect(()=>inspectEdition(input.source)).toThrow();
    const funding=input.source.funding.slice(0,99);
    expect(()=>inspectEdition({...input.source,funding})).toThrow();
    const report=inspectEdition({...input.source,funding:[...funding,{...last,launcherParent:null}]});
    expect(report.ready).toBe(99);expect(report.hashes).toBeNull();
    expect(report.groups[9].rows[9].gaps).toEqual(['launcherParent']);
  });
  it('rejects aliased keys, duplicate JSON, mismatched terms and a changed server hash',()=>{
    const d=draft();
    expect(()=>inspectFile(JSON.stringify(d).replace('{','{"mode":"SIMULATION",'))).toThrow();
    expect(()=>inspectEdition({...d.source,fee:0})).toThrow();
    expect(()=>inspectEdition({...d.source,treasury:d.source.issuer})).toThrow();
    expect(()=>inspectEdition({...d.source,xchPriceMinor:'0'})).toThrow();
    expect(()=>verifyReadiness({...applied(),issuanceReview:{...d,sourceSha256:collection}},at)).toThrow();
    expect(()=>verifyReadiness({...applied(),issuanceReview:d.source},at)).toThrow();
  });
  it('binds all three local assets and rejects stale, foreign or inconsistent observations',()=>{
    const v=observation();
    expect(verifyReadiness({...v,routes:v.routes.slice().reverse()},at+119).routes[0].label).toBe('Base USDC');
    for(const patch of [{readOnly:false},{network:'testnet11'},{schema:2},{checkedAt:at+1},{checkedAt:at-120},
       {issuedCount:-1},{issuedCount:101},{valuationApplied:true},{collectionId:generation},{generationId:collection},
       {routes:[v.routes[0],v.routes[1],v.routes[0]]},{routes:v.routes.slice(0,2)},
       {vote:{...v.vote,requiredVotes:10000}},{vote:{...v.vote,yesWeight:30001}},{vote:{...v.vote,closesAt:at+300000}}])
      expect(()=>verifyReadiness({...v,...patch},at)).toThrow();
  });
});

describe('Protected Sunnymeade dashboard',()=>{
  let now:jasmine.Spy;
  beforeEach(()=>{
    now=spyOn(Date,'now').and.returnValue(at*1000);
    TestBed.configureTestingModule({imports:[ConfirmedAdmin,SunnymeadeReadiness],providers:[provideHttpClient(),provideHttpClientTesting()]});
  });
  function desk(){
    const f=TestBed.createComponent(ConfirmedAdmin),c=f.componentInstance;
    spyOn(c,'config').and.returnValue({generation,daily:['mock']} as any);
    Object.assign(c,{valuation:{requestDigest:openingSponsor.publicationDigest,request:{coadministratorSlot:1}},
      session:{slot:0,key:'mock',token:'mock-only',expires:at+3600}});
    c.seat.set(1);f.detectChanges();
    const http=TestBed.inject(HttpTestingController);
    const section=f.nativeElement.querySelector('solslot-sunnymeade-readiness');
    return {f,c,http,section,url:environment.faucetApi+'/valuation/admin/generation/sunnymeade/readiness'};
  }
  it('loads on demand with the existing authorization and sends no write requests',async()=>{
    const {f,http,section,url}=desk();
    expect(section.textContent).toContain('Blank template');http.verify();
    expect(section.querySelectorAll('.group').length).toBe(10);
    expect(section.querySelector('form')).toBeNull();
    section.querySelector('header button').click();
    const r=http.expectOne(url);expect(r.request.method).toBe('GET');
    expect(r.request.headers.get('Authorization')).toBe('Bearer mock-only');
    r.flush(observation());await f.whenStable();f.detectChanges();
    expect(section.textContent).toContain('Threshold reached');
    expect(section.textContent).toContain('Server issuance dossier pending');
    expect(section.textContent).toContain('Ethereum USDT');
    expect(section.textContent).not.toContain('mock-only');
    now.and.returnValue((at+120)*1000);document.dispatchEvent(new Event('visibilitychange'));f.detectChanges();
    expect(section.textContent).toContain('Snapshot expired');
    expect(section.textContent).not.toContain('Threshold reached');
    http.verify();f.destroy();
  });
  it('discards an outstanding read on logout',async()=>{
    const {f,c,http,section,url}=desk();
    section.querySelector('header button').click();
    const r=http.expectOne(url);
    c.logout();f.detectChanges();r.flush(observation());await f.whenStable();f.detectChanges();
    expect(f.nativeElement.querySelector('solslot-sunnymeade-readiness')).toBeNull();
    http.verify();f.destroy();
  });
  it('never treats a server denial or a local simulation as a reviewed dossier',async()=>{
    const f=TestBed.createComponent(SunnymeadeReadiness),c=f.componentInstance;
    const read=jasmine.createSpy().and.resolveTo({...applied(),issuanceReview:draft()});
    f.componentRef.setInput('read',read);f.componentRef.setInput('sessionEnd',at+600);f.detectChanges();
    await c.refresh();f.detectChanges();expect(f.nativeElement.textContent).toContain('Unsigned server review');
    now.and.returnValue((at+31)*1000);document.dispatchEvent(new Event('visibilitychange'));f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Snapshot expired');
    expect(f.nativeElement.textContent).not.toContain('Unsigned server review');
    read.and.rejectWith(new Error('denied'));await c.refresh();f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('Unsigned server review');
    const file=(text:string)=>({files:[new File([text],'local.json')]}) as unknown as HTMLInputElement;
    await c.inspect(file(JSON.stringify(sample)));f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Simulation only');
    const pending=c.inspect(file(JSON.stringify(sample)));
    await c.inspect(file('{}'));await pending;f.detectChanges();
    expect(c.local()).toBeNull();expect(c.fileError()).toContain('File rejected');
    expect(read).toHaveBeenCalledTimes(2);f.destroy();
  });
});
