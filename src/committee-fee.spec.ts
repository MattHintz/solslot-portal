import {TestBed} from '@angular/core/testing';
import {HttpTestingController,provideHttpClientTesting} from '@angular/common/http/testing';
import {provideHttpClient} from '@angular/common/http';
import {getBytes,hexlify,sha256,toUtf8Bytes} from 'ethers';
import {AugSchemeMPL} from 'chia-bls';
import {checkedFee,xch,FeePlan} from './committee-fee';
import {installation} from './committee-installation';
import {CommitteeSigning} from './committee-signing';
import {MainnetHolderDesk} from './mainnet-holder-desk.component';
import type {GenerationBallotReview} from './app/services/generation-ballot.service';
import {environment} from './environments/environment';
import vector from './mainnet-sunnymeade-holder.fixture.json';
import synthetic from './committee-fee.fixture.json';

const time=vector.cast.createdAt+1;
function cast():GenerationBallotReview{
  const r=structuredClone(vector.cast) as any;
  r.stage='READY';r.feeCapMojos='0';r.request.feeCapMojos=0;
  r.signatures=[{coinId:r.holders[0].request.sgtCoinId,signedAt:time}];
  return r;
}
describe('Committee fee separation',()=>{
  const plan=synthetic as unknown as FeePlan;
  it('checks the fee and same-wallet change down to the last mojo',()=>{
    const fee=checkedFee(plan,cast(),time);
    expect(xch(plan.grant.feeMojos)).toBe('0.00688 XCH');
    expect(xch(1)).toBe('0.000000000001 XCH');
    expect(fee.message.length).toBe(194);
    expect(fee.spend).toEqual(plan.coinSpends[0]);
  });
  for(const [reason,edit] of Object.entries({
    destination:(p:any)=>{p.grant.changeAddress='xch1bad';},
    'change amount':(p:any)=>p.grant.changeMojos++,
    'vote package':(p:any)=>p.holderPackage=p.grant.proposalId,
    'SGT commitment':(p:any)=>p.grant.transition=p.grant.sgtCoin,
    'second spend':(p:any)=>p.coinSpends.push(p.coinSpends[0]),
    'extra condition':(p:any)=>p.coinSpends[0].solution+='80',
    'substituted key':(p:any)=>p.publicKey='0x'+'01'.repeat(48),
    'wrong chain':(p:any)=>{p.network='testnet11';},
    'extra input':(p:any)=>p.grant.inputs.push(p.grant.sgtCoin),
    'fee above limit':(p:any)=>{p.grant.feeMojos=20000000001;p.grant.changeMojos=p.grant.sourceAmountMojos-p.grant.feeMojos;},
  }))it('refuses '+reason,()=>{
    const altered=structuredClone(plan);edit(altered);
    expect(()=>checkedFee(altered,cast(),time)).toThrow();
  });
  it('refuses an unsigned or expired vote',()=>{
    const r=cast();
    expect(()=>checkedFee(plan,r,r.expiresAt)).toThrow();
    r.signatures=[];expect(()=>checkedFee(plan,r,time)).toThrow();
  });
  for(const reason of ['ok','account','expiry','signature','stale','decline'])it('isolates the Sage request and verifies the response · '+reason,async()=>{
    const old=environment.chiaNetwork;
    Object.assign(environment,{chiaNetwork:'mainnet'});
    const key=AugSchemeMPL.keyGen(new Uint8Array(32).fill(reason==='signature'?74:73));
    const fee=checkedFee(plan,cast(),time),account='chia:mainnet:42';
    const signature=hexlify(AugSchemeMPL.sign(key,getBytes(fee.message)).toBytes());
    let checks=0,sends=0;
    const namespace={accounts:[reason==='account'?'chia:mainnet:7':account],methods:['chip0002_signCoinSpends'],events:[]};
    const session={topic:'one',expiry:reason==='expiry'?1:Date.now()/1000+300,namespaces:{chia:namespace}};
    const client={session:{get:()=>session},on:()=>{},off:()=>{},disconnect:async()=>{},
      connect:async()=>({uri:'wc:simulated',approval:async()=>session}),
      request:async({request,chainId}:any)=>{
        sends++;
        expect(chainId).toBe('chia:mainnet');
        expect(request).toEqual({method:'chip0002_signCoinSpends',params:{coinSpends:plan.coinSpends,partialSign:false}});
        if(reason==='decline')throw new Error('declined');
        return {data:signature.slice(2)};
      }};
    const service=new CommitteeSigning();
    spyOn<any>(service,'create').and.resolveTo(client);
    try{
      const call=service.sage(fee,plan.publicKey,sha256(toUtf8Bytes(account)),async()=>{
        if(++checks===2&&reason==='stale')throw new Error('changed');
      });
      if(reason==='ok'){expect(await call).toBe(signature);expect(checks).toBe(3);}
      else await expectAsync(call).toBeRejected();
      expect(sends).toBe(['account','expiry','stale'].includes(reason)?0:1);
      expect(service.link()).toBe('');expect(service.qr()).toBe('');
    }finally{service.ngOnDestroy();Object.assign(environment,{chiaNetwork:old});}
  });
});

describe('Protected committee status',()=>{
  const original=installation.mode;
  afterEach(()=>{installation.mode=original;});
  function setup(){
    installation.mode='service';
    const r=cast(),owner=r.holders[0].context.owner;
    const scope={generation:r.generationId,publication:r.packageId,publicationDigest:r.requestDigest,proposal:r.proposalId,feeCapMojos:0};
    const status={network:'mainnet',generationId:r.generationId,proposalId:r.proposalId,packageId:r.packageId,
      requestDigest:r.requestDigest,stage:'VOTING',openedAt:r.votingClosesAt!-259200,votingClosesAt:r.votingClosesAt,
      checkedAt:time,yesWeight:20000,requiredVotes:15000,eligibleSupply:30000,votingSeconds:259200};
    spyOn(Date,'now').and.returnValue(time*1000);
    TestBed.configureTestingModule({imports:[MainnetHolderDesk],providers:[provideHttpClient(),provideHttpClientTesting()]});
    const f=TestBed.createComponent(MainnetHolderDesk);
    f.componentRef.setInput('committee',true);f.componentRef.setInput('scope',scope);
    f.componentRef.setInput('wallets',[]);f.componentRef.setInput('linkedBallot',r.packageId);
    f.componentRef.setInput('session',{wallet:owner.address,key:owner.publicKey,token:'simulator',remote:true,expires:r.expiresAt});
    const http=TestBed.inject(HttpTestingController);
    const counted={weight:10000,block:1234567,requestDigest:r.requestDigest,packageId:r.packageId};
    return {f,http,status,counted};
  }
  it('uses the confirmed lock before asking for a saved signature, even on an old link',async()=>{
    const {f,http,status,counted}=setup();f.detectChanges();
    http.expectOne(r=>r.url.endsWith('/committee')&&r.method==='GET').flush({status,counted});
    await f.whenStable();f.detectChanges();
    const text=f.nativeElement.textContent;
    expect(text).toContain('Quorum reached');expect(text).toContain('20,000 SGT yes');
    expect(text).toContain('15,000 required');expect(text).toContain('Your 10,000 SGT yes vote counted.');
    expect(text).not.toContain('authorizations recorded');expect(text).not.toContain('Review fee in Sage');
    expect(text).not.toContain('Check eligible SGT');http.verify();
  });
  it('never infers an individual vote from quorum alone',async()=>{
    const {f,http,status}=setup();f.componentRef.setInput('linkedBallot',null);f.detectChanges();
    http.expectOne(r=>r.url.endsWith('/committee')).flush({status,counted:null});
    await f.whenStable();f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Quorum reached');
    expect(f.nativeElement.textContent).not.toContain('yes vote counted');
    expect(f.nativeElement.textContent).toContain('Check eligible SGT');http.verify();
  });
  for(const issue of ['wrong proposal','stale','wrong threshold','wrong holder amount'])it('holds on '+issue,async()=>{
    const {f,http,status,counted}=setup();f.detectChanges();
    if(issue==='wrong proposal')status.proposalId=status.generationId;
    if(issue==='stale')status.checkedAt-=600;
    if(issue==='wrong threshold')status.requiredVotes=0;
    if(issue==='wrong holder amount')counted.weight=30000;
    http.expectOne(r=>r.url.endsWith('/committee')).flush({status,counted});
    await f.whenStable();f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('Quorum reached');http.verify();
  });
});
