import {TestBed} from '@angular/core/testing';
import {sha256,toUtf8Bytes} from 'ethers';
import {canonicalConsent} from './app/utils/generation-consent-review';
import {blankSource,inspectFile,prepareParCopy} from './mainnet-edition-check';
import simulation from './mainnet-edition.simulation.json';
import {SunnymeadeReadiness} from './sunnymeade-readiness.component';

const hash=(n:string)=>sha256(toUtf8Bytes('Synthetic calculator test '+n));
const round=hash('round'), cents='1035';
const blank=JSON.stringify(blankSource());
const field=(file:File)=>({files:[file],value:''}) as unknown as HTMLInputElement;
const local=(s:string)=>new File([s],'test.json');
function specimen(){
  const input=blankSource();
  return {...input,metadataRoot:hash('metadata'),approvedTermsDigest:hash('terms'),
    previewHash:hash('preview'),propertyId:hash('property'),
    funding:input.funding.map(row=>({...row,launcherParent:hash(String(row.ordinal))}))};
}
describe('Unsigned Sunnymeade par calculation',()=>{
  it('uses the Python allocation order, exact total and positive integer bounds',()=>{
    const result=prepareParCopy(blank,round,cents);
    expect(result.filled).toBe(100);expect(result.total).toBe('7246376811594203');
    expect(result.missingParents).toBe(100);expect(result.missing.length).toBe(4);
    const rows=JSON.parse(result.json).funding;
    for(let i=0;i<100;i++){
      expect(rows[i].sealedParMojos).toBe([0,1,10].includes(i)?'72463768115943':'72463768115942');
      expect(rows[i].launcherParent).toBeNull();
    }
    expect(prepareParCopy(blank,round,'1').total).toBe('7500000000000000000');
    expect(prepareParCopy(blank,round,'75000000000000000').total).toBe('100');
    expect(inspectFile(result.json).hashes).toBeNull();
  });
  it('preserves every field and parent and reopens with the same canonical source and bill',()=>{
    const expected=prepareParCopy(JSON.stringify(specimen()),round,cents);
    const data=JSON.parse(expected.json);
    data.funding[1].sealedParMojos=null;data.funding[99].sealedParMojos=null;
    const result=prepareParCopy(JSON.stringify(data),round,cents);
    expect(result.filled).toBe(2);expect(result.json).toBe(expected.json);
    expect(result.missingParents).toBe(0);expect(result.missing).toEqual([]);
    expect(prepareParCopy(result.json,round,cents).filled).toBe(0);
    const checked=inspectFile(result.json),copy=JSON.parse(result.json);
    expect(checked.hashes?.sourceSha256).toBe(result.sourceSha256);
    expect(checked.hashes?.sourceSha256).toBe(sha256(toUtf8Bytes(canonicalConsent(copy))));
    expect(copy).toEqual({...specimen(),pricingRound:round,xchPriceMinor:cents,
      funding:specimen().funding.map((r,i)=>({...r,sealedParMojos:copy.funding[i].sealedParMojos}))});
    const terms=inspectFile(JSON.stringify({...copy,approvedTermsDigest:hash('new digest')}));
    expect(terms.hashes?.sourceSha256).not.toBe(result.sourceSha256);
    expect(terms.hashes?.billHash).toBe(checked.hashes?.billHash);
    const metadata=inspectFile(JSON.stringify({...copy,metadataRoot:hash('new metadata')}));
    expect(metadata.hashes?.billHash).not.toBe(checked.hashes?.billHash);
  });
  it('rejects unknown pricing, reserved simulation values, conflicts and invalid originals',()=>{
    for(const invalid of ['', '0','1.0',' 1','01','1e3','-1','18446744073709551616','80000000000000000'])
      expect(()=>prepareParCopy(blank,round,invalid)).toThrow();
    for(const invalid of ['',round.slice(0,65),round.toUpperCase(),'0x'+'0'.repeat(64),simulation.source.pricingRound])
      expect(()=>prepareParCopy(blank,invalid,cents)).toThrow();
    const full=JSON.parse(prepareParCopy(JSON.stringify(specimen()),round,cents).json);
    const parents=structuredClone(full);parents.funding[99].launcherParent=parents.funding[0].launcherParent;
    const par=structuredClone(full);par.xchPriceMinor=null;par.funding[99].sealedParMojos='1';
    for(const data of [parents,par,simulation,simulation.source,{...simulation,mode:'UNSIGNED_REVIEW'},
      {...full,pricingRound:hash('other')},{...full,xchPriceMinor:'1000'},{...full,network:'testnet11'},
      {...full,words:'unknown'},{...full,funding:full.funding.slice(0,99)},{...full,metadataRoot:round}]){
      expect(()=>prepareParCopy(JSON.stringify(data),round,cents)).toThrow();
    }
    expect(()=>prepareParCopy(blank.replace('{','{"pricingRound":null,'),round,cents)).toThrow();
    expect(()=>prepareParCopy(blank+' '.repeat(48000),round,cents)).toThrow();
  });
});

describe('Admin Desk local-only unsigned copy',()=>{
  const at=1797290000;
  let clock:jasmine.Spy,click:jasmine.Spy,blob:jasmine.Spy;
  beforeEach(()=>{
    clock=spyOn(Date,'now').and.returnValue(at*1000);
    click=spyOn(HTMLAnchorElement.prototype,'click');
    blob=spyOn(URL,'createObjectURL').and.returnValue('blob:local-only');
    spyOn(URL,'revokeObjectURL');
    TestBed.configureTestingModule({imports:[SunnymeadeReadiness]});
  });
  function desk(){
    const f=TestBed.createComponent(SunnymeadeReadiness),c=f.componentInstance,read=jasmine.createSpy();
    f.componentRef.setInput('read',read);f.componentRef.setInput('sessionEnd',at+60);f.detectChanges();
    return {f,c,read,root:f.nativeElement as HTMLElement};
  }
  async function calculated(file=local(blank)){
    const view=desk(),{f,c,root}=view;
    await c.inspect(field(file));f.detectChanges();
    const [r,p]=Array.from(root.querySelectorAll<HTMLInputElement>('.par input'));
    expect(r.value).toBe('');expect(p.value).toBe('');
    r.value=round;p.value=cents;root.querySelector<HTMLButtonElement>('.par button')!.click();f.detectChanges();
    return {...view,r,p};
  }
  it('previews locally and downloads a differently named, reloadable raw copy without changing the original',async()=>{
    const expected=prepareParCopy(blank,round,cents);
    const src=new File([blank],'sunnymeade-unsigned-par-'+expected.sourceSha256.slice(2,14)+'.json');
    const {f,c,root,read,r,p}=await calculated(src);
    expect(root.querySelector('form')).toBeNull();
    expect(root.textContent).toContain('terms digest alone does not bind');
    expect(root.textContent).toContain('accepted terms in the metadata');
    expect(root.textContent).toContain('100 par amounts filled');
    expect(root.textContent).toContain(expected.sourceSha256);
    expect(root.textContent).toContain('100 funding parents missing');
    expect(c.report().missing).toContain('xchPriceMinor');
    expect(click).not.toHaveBeenCalled();
    await Promise.all([c.downloadPar(r,p),c.downloadPar(r,p)]);
    expect(click).toHaveBeenCalledTimes(1);
    expect((click.calls.first().object as HTMLAnchorElement).download).not.toBe(src.name);
    const output=await (blob.calls.first().args[0] as Blob).text();
    expect(output).toBe(expected.json);expect(await src.text()).toBe(blank);
    expect(JSON.parse(output).schema).toBeUndefined();
    expect(inspectFile(output).wrapped).toBeFalse();
    expect(read).not.toHaveBeenCalled();f.destroy();
  });
  it('keeps the blank view, server reviews and simulation separate from the calculator',async()=>{
    const {f,c,root,read}=desk();
    expect(root.querySelector('.par')).toBeNull();
    const copy=prepareParCopy(JSON.stringify(specimen()),round,cents);
    const {billHash,editionHash}=inspectFile(copy.json).hashes!;
    const review={...simulation,mode:'UNSIGNED_REVIEW',source:JSON.parse(copy.json),sourceSha256:copy.sourceSha256,
      bill:{...simulation.bill,billHash,mainnetMint:{...simulation.bill.mainnetMint,editionHash}}};
    for(const value of [simulation,review]){
      const text=JSON.stringify(value);
      expect(inspectFile(text).wrapped).toBeTrue();
      expect(()=>prepareParCopy(text,round,cents)).toThrow();
      await c.inspect(field(local(text)));f.detectChanges();c.calculatePar(round,cents);
      expect(c.par()).toBeNull();expect(root.querySelector('.par')).toBeNull();
    }
    expect(read).not.toHaveBeenCalled();expect(click).not.toHaveBeenCalled();f.destroy();
  });
  it('invalidates edits and refuses changed files or stale previews during a download',async()=>{
    const file=local(blank),{f,c,r,p}=await calculated(file);
    p.value='123';p.dispatchEvent(new Event('input'));f.detectChanges();
    expect(c.par()).toBeNull();expect(f.nativeElement.textContent).not.toContain('Download unsigned copy');
    p.value=cents;c.calculatePar(round,cents);r.value=hash('new');
    await c.downloadPar(r,p);expect(c.par()).toBeNull();
    r.value=round;c.calculatePar(round,cents);
    spyOn(file,'arrayBuffer').and.resolveTo(new TextEncoder().encode(blank+' ').buffer as ArrayBuffer);
    await c.downloadPar(r,p);expect(c.parError()).toContain('Select the original file');
    c.calculatePar(round,cents);
    const pending=c.downloadPar(r,p);c.clearFile();await pending;
    expect(c.par()).toBeNull();expect(blob).not.toHaveBeenCalled();f.destroy();
  });
  it('checks the live session again after reading, on account changes and on destruction',async()=>{
    for(const reason of ['expiry','change','destroy']){
      clock.and.returnValue(at*1000);
      const {f,c,r,p}=await calculated();
      const pending=c.downloadPar(r,p);
      if(reason==='expiry')clock.and.returnValue((at+60)*1000);
      if(reason==='change'){f.componentRef.setInput('sessionEnd',at+120);f.detectChanges();}
      if(reason==='destroy')f.destroy();
      await pending;
      expect(blob).not.toHaveBeenCalled();
      if(reason!=='destroy')f.destroy();
    }
  });
});
