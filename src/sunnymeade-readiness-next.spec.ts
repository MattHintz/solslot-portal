import {TestBed} from '@angular/core/testing';
import {collection,generation,valuationBill} from './mainnet-edition-check';
import {assets,verifyReadiness} from './sunnymeade-readiness';
import {SunnymeadeReadiness} from './sunnymeade-readiness.component';

const id=(char:string)=>'0x'+char.repeat(64);
const close=1797288057;
const stages=['FINISH_VALUATION','APPLY_VALUATION','ANCHOR_ISSUANCE','FINISH_ISSUANCE'] as const;
function fixture(stage:typeof stages[number]){
  const anchor=stage==='ANCHOR_ISSUANCE',apply=stage==='APPLY_VALUATION';
  const valuation=apply||stage==='FINISH_VALUATION';
  const openedAt=valuation?close-259200:close+3600;
  const closesAt=openedAt+259200;
  const at=(anchor?openedAt:closesAt)+10;
  const proposalId=valuation?'0x8f8fce99c53d9ee8c57eb8af7ca1f4c2cc9c008a8fee0c9c835e5b42b2a824ec':id('1');
  const yesWeight=anchor?0:20000;
  const pins={network:'mainnet',generationId:generation,collectionId:collection,readOnly:true};
  const step={...pins,schema:'solslot.sunnymeade.governance-review.v1',stage,
    kind:anchor?'ANCHOR_VOTE':apply?'APPLY_STATUTES':'FINALIZE_VOTE',
    proposalId,billHash:valuation?valuationBill:id('2'),yesWeight,requiredVotes:15000,
    openedAt,closesAt,checkedAt:at,peakHeight:150,peakHeader:id('3'),transactionHeight:149,
    transactionTimestamp:at-10,nativeCost:562182484,protocolCommitment:id('4'),
    inputIds:anchor||apply?[id('5'),id('6')]:[id('5')],outputIds:apply?[id('7'),id('8')]:[id('7')],
    newProtocolSignatures:0,feeIncluded:false};
  return {...pins,schema:1,checkedAt:at-1,valuationApplied:!valuation,statutesRevision:valuation?0:1,
    issuedCount:0,routes:assets.map(a=>({assetId:a.assetId,active:false})),
    vote:apply?null:{kind:valuation?'VALUATION':'ISSUANCE',proposalId,closesAt:anchor?null:closesAt,
      yesWeight,requiredVotes:15000,eligibleSupply:30000},nextReview:step};
}
describe('Read-only operator review',()=>{
  for(const stage of stages){
    it('accepts '+stage+' only with its matching snapshot and transaction clock',()=>{
      const doc=fixture(stage),r=doc.nextReview,t=r.checkedAt;
      expect(verifyReadiness(doc,t).nextReview?.stage).toBe(stage);
      expect(verifyReadiness(doc,t+29).nextReview?.stage).toBe(stage);
      expect(()=>verifyReadiness(doc,t+30)).toThrow();
      const aligned={...doc,checkedAt:t};
      expect(verifyReadiness(aligned,t+30).nextReview?.stage).toBe(stage);
      expect(()=>verifyReadiness(aligned,t+31)).toThrow();
      for(const change of [{schema:1},{network:'testnet11'},{readOnly:false},{stage:'OTHER'},{stage:'constructor'},
        {kind:'OPEN_VOTE'},{generationId:id('a')},{collectionId:id('a')},{protocolCommitment:id('0')},
        {proposalId:id('b')},{billHash:''},{openedAt:r.openedAt-1},{closesAt:r.closesAt+1},
        {transactionTimestamp:t+1},{transactionTimestamp:r.transactionTimestamp-1},{checkedAt:t+1},
        {checkedAt:t-31},{peakHeader:'?'},{transactionHeight:151},{requiredVotes:1000},
        {nativeCost:0},{inputIds:[]},{outputIds:r.inputIds},{newProtocolSignatures:1},{feeIncluded:true}]){
        expect(()=>verifyReadiness({...doc,nextReview:{...r,...change}},t)).withContext(JSON.stringify(change)).toThrow();
      }
      for(const patch of [{issuedCount:1},{statutesRevision:2},{vote:doc.vote?null:fixture('FINISH_VALUATION').vote},
        {routes:doc.routes.map(a=>({...a,active:true}))}]){
        expect(()=>verifyReadiness({...doc,...patch},t)).toThrow();
      }
    });
  }
  it('rejects a different valuation, insufficient votes and an old transaction block',()=>{
    const d=fixture('FINISH_VALUATION'),r=d.nextReview,t=r.checkedAt+600;
    for(const patch of [{billHash:id('9')},{yesWeight:14999},{transactionTimestamp:t-601}]){
      expect(()=>verifyReadiness({...d,checkedAt:t,vote:{...d.vote,yesWeight:patch.yesWeight??r.yesWeight},
        nextReview:{...r,checkedAt:t,...patch}},t)).toThrow();
    }
  });
  it('renders the fee distinction, no mutating controls, and clears the whole review at expiry',async()=>{
    const d=fixture('APPLY_VALUATION'),t=d.nextReview.checkedAt;
    const clock=spyOn(Date,'now').and.returnValue(t*1000);
    TestBed.configureTestingModule({imports:[SunnymeadeReadiness]});
    const f=TestBed.createComponent(SunnymeadeReadiness);
    const read=jasmine.createSpy().and.resolveTo(d);
    f.componentRef.setInput('read',read);f.componentRef.setInput('sessionEnd',t+600);f.detectChanges();
    await f.componentInstance.refresh();f.detectChanges();
    const box=f.nativeElement.querySelector('aside.review');
    expect(box.textContent).toContain('Apply the recorded valuation');
    expect(box.textContent).toContain('No new protocol signatures');
    expect(box.textContent).toContain('network fee is separate');
    expect(box.textContent).toContain(d.nextReview.protocolCommitment);
    expect(box.querySelector('button,form,input,a')).toBeNull();
    clock.and.returnValue((t+30)*1000);document.dispatchEvent(new Event('visibilitychange'));f.detectChanges();
    expect(f.nativeElement.querySelector('aside.review')).toBeNull();
    expect(f.nativeElement.textContent).toContain('Snapshot expired');
    expect(read).toHaveBeenCalledTimes(1);f.destroy();
  });
});
