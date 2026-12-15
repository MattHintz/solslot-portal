import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {provideRouter} from '@angular/router';
import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController,provideHttpClientTesting} from '@angular/common/http/testing';
import {environment} from './environments/environment';
import {MainnetBaseWalletConnect} from './app/services/mainnet-base-walletconnect.service';
import {NativeFounderWallet} from './app/services/native-founder-wallet.service';
import {DeskPairing} from './app/services/desk-pairing';
import {ConfirmedAdmin} from './confirmed-admin.component';
import {FounderDesk} from './founder-desk.component';
import {MainnetHolderDesk} from './mainnet-holder-desk.component';
import vector from './mainnet-sunnymeade-holder.fixture.json';

const fixture='0x'+'aa'.repeat(32),other='0x'+'bb'.repeat(32);
const key='0x'+'3c'.repeat(48),owner='chia_bls:'+key,address='0x'+'cd'.repeat(20);
const expires=()=>Math.floor(Date.now()/1000)+4000;
const sageMethods=['chip0002_getPublicKeys','chip0002_signMessage','chip0002_signCoinSpends'];
const native=()=>({topic:'12'.repeat(32),expiry:expires(),namespaces:{chia:{
  accounts:['chia:mainnet:1001'],methods:[...sageMethods],events:[],chains:['chia:mainnet']}}});
const base=()=>({topic:'21'.repeat(32),expiry:expires(),namespaces:{eip155:{
  accounts:['eip155:8453:'+address],methods:['eth_signTypedData_v4'],events:[],chains:['eip155:8453']}}});
const data=(s:Storage)=>Object.keys(s).filter(k=>k.startsWith('solslot.desk.pair.')).map(k=>s.getItem(k)!).join('');
function peer(s:any){
  return {session:{get:()=>s,getAll:()=>[s]},connect:jasmine.createSpy().and.resolveTo({uri:'wc:lab',approval:async()=>s}),
    disconnect:jasmine.createSpy().and.resolveTo(),ping:jasmine.createSpy().and.resolveTo(),
    request:jasmine.createSpy().and.resolveTo([key]),on:()=>{}};
}
function sage(cl:ReturnType<typeof peer>){
  const service=new NativeFounderWallet();
  spyOn<any>(service,'transport').and.callFake(async()=>{(service as any).client=cl;return cl;});
  return service;
}
function ethereum(cl:ReturnType<typeof peer>){
  const service=new MainnetBaseWalletConnect();spyOn<any>(service,'createClient').and.resolveTo(cl);return service;
}
describe('Confirmed Desk transport continuity',()=>{
  const env=environment as any;
  let old:any;
  const a=new DeskPairing('sage'),b=new DeskPairing('base');
  beforeEach(()=>{
    old=[env.chiaNetwork,env.walletConnectProjectId,env.eip712ChainId,env.founderEnrollment];
    Object.assign(env,{chiaNetwork:'mainnet',walletConnectProjectId:'isolated-only',eip712ChainId:8453,founderEnrollment:{ceremony:fixture,release:other}});
    a.clear();b.clear();
  });
  afterEach(()=>{a.clear();b.clear();[env.chiaNetwork,env.walletConnectProjectId,env.eip712ChainId,env.founderEnrollment]=old;});
  it('stores only scoped fingerprints and a bound, only after verified login',async()=>{
    const s=native(),p=peer(s),w=sage(p);
    expect(await w.connect('sage','',true,true)).toBe(owner);expect(a.saved()).toBeUndefined();
    expect(w.rememberDesk(false)).toBeTrue();
    const stored=data(sessionStorage);expect(stored).toContain('until');
    for(const secret of [s.topic,s.namespaces.chia.accounts[0],key,'wc:lab','token','signature'])expect(stored).not.toContain(secret);
    expect(a.trusted()).toBeFalse();expect(b.saved()).toBeUndefined();
    const link=a.saved();expect(link?.until).toBe(s.expiry);
    env.founderEnrollment.release=fixture;expect(a.saved()).toBeUndefined();env.founderEnrollment.release=other;
    env.walletConnectProjectId='different-project';expect(a.saved()).toBeUndefined();env.walletConnectProjectId='isolated-only';
    expect(a.saved()).toEqual(link);
    w.reset();expect(a.saved()).toBeUndefined();expect(p.disconnect).toHaveBeenCalledTimes(1);
  });
  it('uses the browser only after opt-in, then verifies the exact key without signing',async()=>{
    const s=native();s.expiry+=90000;
    const p=peer(s),w=sage(p);await w.connect('sage','',true,true);
    const lookup=(a as any).key;
    w.rememberDesk(false);sessionStorage.removeItem(lookup);expect(a.saved()).toBeUndefined();
    w.rememberDesk(true);expect(a.trusted()).toBeTrue();
    sessionStorage.removeItem(lookup);expect(a.saved()!.until).toBeLessThanOrEqual(Math.floor(Date.now()/1000)+86400);
    expect(await sage(p).connect('sage','',true,true)).toBe(owner);
    expect(p.connect).toHaveBeenCalledTimes(1);expect(p.ping).toHaveBeenCalledOnceWith({topic:s.topic});
    expect(p.request.calls.allArgs().map(call=>call[0].request.method)).toEqual(['chip0002_getPublicKeys','chip0002_getPublicKeys']);
    w.rememberDesk(false);expect(localStorage.getItem(lookup)).toBeNull();
  });
  for(const fault of ['key','account','chain','method','expired','missing','ambiguous','deleted','sleeping','after-ping','forgot-during-check']){
    it('stops on '+fault+' without a signature, new QR or wallet disconnect',async()=>{
      const s=native(),p=peer(s);a.save(s,key,true);
      if(fault==='key')p.request.and.resolveTo(['ab'.repeat(48)]);
      if(fault==='account')s.namespaces.chia.accounts=['chia:mainnet:777'];
      if(fault==='chain')s.namespaces.chia.chains=['chia:testnet11'];
      if(fault==='method')s.namespaces.chia.methods.pop();
      if(fault==='expired')s.expiry=0;
      if(fault==='missing')p.session.getAll=()=>[];
      if(fault==='ambiguous')p.session.getAll=()=>[s,s];
      if(fault==='deleted')p.session.get=()=>{throw Error('removed');};
      if(fault==='sleeping')p.ping.and.rejectWith(new Error('unavailable'));
      if(fault==='after-ping')p.ping.and.callFake(async()=>{s.namespaces.chia.accounts=['chia:mainnet:999'];});
      if(fault==='forgot-during-check')p.ping.and.callFake(async()=>a.clear());
      await expectAsync(sage(p).connect('sage','',true,true)).toBeRejectedWithError(/verify your saved connection/);
      expect(p.connect).not.toHaveBeenCalled();expect(p.disconnect).not.toHaveBeenCalled();
      expect(p.request.calls.allArgs().every(call=>call[0].request.method==='chip0002_getPublicKeys')).toBeTrue();
    });
  }
  it('lets a sleeping wallet retry without another approval link',async()=>{
    const s=native(),p=peer(s),w=sage(p);a.save(s,key,false);p.ping.and.rejectWith(new Error('offline'));
    await expectAsync(w.connect('sage','',true,true)).toBeRejected();p.ping.and.resolveTo();
    expect(await w.connect('sage','',true,true)).toBe(owner);expect(p.connect).not.toHaveBeenCalled();
  });
  it('does not reuse a Sage vote session for enrollment',async()=>{
    const s=native(),p=peer(s);a.save(s,key,true);
    await sage(p).connect('sage');
    expect(p.ping).not.toHaveBeenCalled();expect(p.connect).toHaveBeenCalledTimes(1);
  });
  it('still permits interactive pairing with browser storage disabled',async()=>{
    const s=native(),p=peer(s),w=sage(p);spyOn(Storage.prototype,'getItem').and.throwError('unavailable');
    spyOn(Storage.prototype,'setItem').and.throwError('unavailable');
    expect(await w.connect('sage','',true,true)).toBe(owner);expect(w.rememberDesk(true)).toBeFalse();
  });
  it('does not adopt an unrelated session already in the wallet',async()=>{
    const s=native(),p=peer(s);await sage(p).connect('sage','',true,true);
    expect(p.ping).not.toHaveBeenCalled();expect(p.connect).toHaveBeenCalledTimes(1);
  });
  it('connects Base once and rechecks the same scoped account in another tab',async()=>{
    const s=base(),p=peer(s),w=ethereum(p);await w.connect(true);expect(b.saved()).toBeUndefined();
    expect(w.rememberDesk(true)).toBeTrue();sessionStorage.removeItem((b as any).key);
    const restored=ethereum(p);await restored.connect(true);
    expect(p.connect).toHaveBeenCalledTimes(1);expect(p.ping).toHaveBeenCalledTimes(1);expect(p.request).not.toHaveBeenCalled();
    expect(()=>restored.assertAccount(address)).not.toThrow();
    restored.reset();expect(b.saved()).toBeUndefined();
  });
  for(const problem of ['chain','account','ping']){
    it('keeps a Base '+problem+' failure separate from fresh pairing',async()=>{
      const s=base(),p=peer(s),w=ethereum(p);await w.connect(true);w.rememberDesk(true);
      if(problem==='chain')s.namespaces.eip155.chains=['eip155:1'];
      if(problem==='account')s.namespaces.eip155.accounts=['eip155:8453:0x'+'aa'.repeat(20)];
      if(problem==='ping')p.ping.and.rejectWith(Error());
      await expectAsync(ethereum(p).connect(true)).toBeRejectedWithError(/verify your saved connection/);
      expect(p.connect).toHaveBeenCalledTimes(1);expect(p.request).not.toHaveBeenCalled();expect(p.disconnect).not.toHaveBeenCalled();
    });
  }
});

describe('Confirmed Desk session lifecycle',()=>{
  let time:number,hidden:boolean;
  beforeEach(()=>{
    time=1900000000;hidden=false;
    spyOn(Date,'now').and.callFake(()=>time*1000);
    spyOnProperty(document,'hidden','get').and.callFake(()=>hidden);
    TestBed.configureTestingModule({imports:[ConfirmedAdmin,FounderDesk,MainnetHolderDesk],
      providers:[provideHttpClient(),provideHttpClientTesting(),provideRouter([])]});
  });
  function start(){
    const f=TestBed.createComponent(ConfirmedAdmin),c=f.componentInstance;
    const config={generation:fixture,daily:[key]};
    spyOn(c,'config').and.returnValue(config as any);
    spyOn(c.native,'assertDeskWallet');
    const s={key,wallet:owner,slot:0,token:'before-test',expires:time+900,remote:false};
    Object.assign(c,{session:s,valuation:{proposalId:fixture}});c.seat.set(1);
    c.activity.start(s.expires);
    return {f,c,s,config};
  }
  const a=()=>({jwt:'after-test',compressed_pubkey:key,authority_slot:0,expires_at:time+900});
  const v=()=>({owner,active:true,authority_slot:0});
  const act=(c:ConfirmedAdmin)=>{(c.activity as any).last=time;c.activity.tick();};
  it('renews only with the exact old credential, then checks the new one and updates the active holder in place',async()=>{
    const {s,c}=start(),http=TestBed.inject(HttpTestingController);
    time+=795;const sign=spyOn(c.native,'sign'),submit=spyOn(c.native,'signSunnymeadeLock');
    const first=c.renew();await c.renew();
    const url=environment.faucetApi+'/valuation/admin/auth/';
    const post=http.expectOne(url+'refresh');
    expect(post.request.method).toBe('POST');expect(post.request.headers.get('Authorization')).toBe('Bearer before-test');
    expect(post.request.body).toBeNull();post.flush(a());await new Promise(resolve=>setTimeout(resolve,0));
    const read=http.expectOne(url+'session');expect(read.request.method).toBe('GET');
    expect(read.request.headers.get('Authorization')).toBe('Bearer after-test');
    expect(c.holderSession()!.token).toBe('before-test');read.flush(v());await first;
    expect(c.holderSession()).toBe(s);expect(s.token).toBe('after-test');expect(s.expires).toBe(time+900);
    expect(data(sessionStorage)+data(localStorage)).not.toContain('after-test');
    expect(sign).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();http.verify();
  });
  it('uses actual short expiry and handles recent activity only while visible',async()=>{
    const {c,s}=start();s.expires=time+80;c.activity.start(s.expires);
    const calls=spyOn<any>(c,'request').and.callFake(async (m:string)=>m==='POST'?a():v());
    time+=59;act(c);expect(calls).not.toHaveBeenCalled();
    time++;hidden=true;c.activity.tick();expect(calls).not.toHaveBeenCalled();
    hidden=false;c.activity.tick();c.activity.tick();await Promise.resolve();await Promise.resolve();
    expect(calls).toHaveBeenCalledTimes(2);expect(s.token).toBe('after-test');
  });
  it('does not count synthetic events, a timer or an old interaction as activity',()=>{
    const {c}=start();const calls=spyOn<any>(c,'request');time+=100;act(c);time+=700;
    window.dispatchEvent(new Event('keydown'));c.activity.tick();expect(c.activity.warning()).toBe(time+100);
    expect(calls).not.toHaveBeenCalled();time+=101;c.activity.tick();expect(c.seat()).toBeNull();
    expect(c.error()).toContain('sign-in ended');expect(calls).not.toHaveBeenCalled();
  });
  it('does not renew or reopen after expiry on return from background',async()=>{
    const {c}=start();hidden=true;time+=901;const calls=spyOn<any>(c,'request');
    hidden=false;document.dispatchEvent(new Event('visibilitychange'));await c.renew();
    expect(c.holderSession()).toBeUndefined();expect(calls).not.toHaveBeenCalled();
  });
  it('keeps the prior expiry after an outage and prevents a refresh loop',async()=>{
    const {c,s}=start(),calls=spyOn<any>(c,'request').and.rejectWith({status:503});
    time+=801;act(c);await Promise.resolve();time+=45;c.activity.tick();
    expect(s.token).toBe('before-test');expect(s.expires).toBe(time+54);expect(c.activity.unavailable()).toBeTrue();
    expect(calls).toHaveBeenCalledTimes(1);time+=55;c.activity.tick();expect(c.holderSession()).toBeUndefined();
  });
  it('cannot extend beyond the original maximum even with activity',async()=>{
    const {c,s}=start();time+=43100;
    s.expires=c.activity.updated(time+500);expect(s.expires).toBe(time+100);
    const calls=spyOn<any>(c,'request');act(c);await c.renew();expect(calls).not.toHaveBeenCalled();
    time+=101;c.activity.tick();expect(c.holderSession()).toBeUndefined();
  });
  for(const fault of ['403','401','changed-key','changed-slot','expired','too-long','owner','inactive','second-slot','generation','wallet','logout','late','empty-token']){
    it('refuses renewal on '+fault,async()=>{
      const {c,s,config}=start();time+=805;
      const r=a(),i=v();
      if(fault==='changed-key')r.compressed_pubkey='0x'+'cd'.repeat(48);
      if(fault==='changed-slot')r.authority_slot=1;
      if(fault==='expired')r.expires_at=time-1;
      if(fault==='too-long')r.expires_at=time+43201;
      if(fault==='owner')i.owner=address;
      if(fault==='inactive')i.active=false;
      if(fault==='second-slot')i.authority_slot=2;
      if(fault==='empty-token')r.jwt='';
      spyOn<any>(c,'request').and.callFake(async (method:string)=>{
        if(fault==='401'||fault==='403')throw {status:Number(fault)};
        if(method==='POST')return r;
        if(fault==='generation')config.generation=other;
        if(fault==='wallet')(c.native.assertDeskWallet as jasmine.Spy).and.throwError('lost');
        if(fault==='logout')c.logout();
        if(fault==='late')time+=101;
        return i;
      });
      await c.renew();expect(c.holderSession()).toBeUndefined();expect(c.seat()).toBeNull();expect(s.token).toBe('');
    });
  }
  it('keeps one component and credentials between a public approval link and its committee, then logs out explicitly',async()=>{
    const original=location.href;
    try{
      history.replaceState(history.state,'',location.pathname+'?review='+fixture+'#approvals');
      const f=TestBed.createComponent(FounderDesk);f.detectChanges();
      const match=()=>f.debugElement.query(By.directive(ConfirmedAdmin)).componentInstance as ConfirmedAdmin;
      const c=match(),reset=spyOn(c.native,'reset').and.callThrough(),otherReset=spyOn(c.remote,'reset').and.callThrough();
      const s={wallet:owner,token:'local-test-only',expires:time+500,key,slot:0,remote:false};
      const item={packageId:fixture};Object.assign(c,{session:s});c.seat.set(1);c.chosen.set(item as any);
      const refresh=spyOn(c,'refresh').and.resolveTo();
      history.replaceState(history.state,'',location.pathname+'?review='+fixture+'&ballot='+other+'#approvals');
      c.openCommittee(new MouseEvent('click'),item as any);f.detectChanges();
      expect(match()).toBe(c);expect(c.seat()).toBe(1);expect(c.holderDesk()).toBeTrue();
      expect(c.chosen()).toBeNull();expect(c.linkedBallot).toBe(other);
      expect(c.holderSession()!.token).toBe('local-test-only');expect(s.token).toBe('');
      expect(()=> (c as any).selected(s)).toThrow();
      expect(f.componentInstance.currentPath).toContain('ballot='+other);
      history.replaceState(history.state,'',location.pathname+location.search+'#approvals');window.dispatchEvent(new HashChangeEvent('hashchange'));f.detectChanges();
      expect(match()).toBe(c);expect(c.seat()).toBe(1);expect(refresh).toHaveBeenCalledTimes(1);
      expect(reset).not.toHaveBeenCalled();expect(otherReset).not.toHaveBeenCalled();
      c.logout();expect(c.seat()).toBeNull();expect(reset).toHaveBeenCalledTimes(1);expect(otherReset).toHaveBeenCalledTimes(1);
      f.destroy();
    }finally{history.replaceState(history.state,'',original);}
  });
  it('returns through a new holder link using one pairing, fresh sign-ins and no silent authorization',async()=>{
    const original=location.href;
    const env=environment as any,old=[env.chiaNetwork,env.walletConnectProjectId,env.founderEnrollment];
    Object.assign(env,{chiaNetwork:'mainnet',walletConnectProjectId:'isolated-reentry',founderEnrollment:{ceremony:fixture,release:other}});
    const saved=new DeskPairing('sage'),cl=peer(native());
    saved.clear();
    const seen:string[]=[],logins:string[]=[],prompts:string[]=[];
    let stamp=0;
    try{
      for(const part of ['approvals','committee']){
        stamp++;
        const challenge='0x'+String(stamp).repeat(64);
        history.replaceState(history.state,'',location.pathname+'?review='+fixture+(part==='committee'?'&ballot='+other:'')+'#'+part);
        const w=sage(cl);
        const f=TestBed.createComponent(ConfirmedAdmin),c=f.componentInstance;
        Object.assign(c,{native:w,valuation:{proposalId:other,requestDigest:fixture,request:{feeCapMojos:0}}});
        spyOn(c,'config').and.returnValue({generation:fixture,preparation:other,anchor:fixture,daily:[key]} as any);
        spyOn<any>(c,'refreshRows').and.resolveTo();
        spyOn(w,'sign').and.callFake(async(_,review)=>{
          prompts.push(review.purpose);expect(review.wallet).toBe(owner);logins.push(review.nonce!);return 'simulated-login';
        });
        spyOn<any>(c,'request').and.callFake(async(method:string,url:string,body:any)=>{
          seen.push(method+' '+url);
          if(url==='/admin/auth/challenge')return {nonce:challenge,expires_at:time+60};
          if(url==='/admin/auth/login'){
            expect(body.nonce).toBe(challenge);expect(body.signature).toBe('simulated-login');
            return {owner,compressed_pubkey:key,authority_slot:0,expires_at:time+900,jwt:'fake-login-'+stamp};
          }
          throw Error('Unexpected route');
        });
        f.componentRef.setInput('holderDesk',part==='committee');
        f.detectChanges();
        const box=f.nativeElement.querySelector('input[type=checkbox]') as HTMLInputElement;
        expect(box.checked).toBe(part==='committee');
        expect(c.seat()).toBeNull();expect(prompts.length).toBe(stamp-1);
        if(part==='approvals')box.click();
        else{
          expect(c.linkedBallot).toBe(other);expect(c.savedWallet()).toBe('Sage');
          expect(f.nativeElement.textContent).toContain('Saved wallet · Sage');
        }
        await c.login();expect(c.seat()).toBe(1);expect(c.error()).toBe('');
        expect(saved.trusted()).toBeTrue();
        expect(data(localStorage)+data(sessionStorage)).not.toContain('fake-login');
        f.destroy();sessionStorage.removeItem((saved as any).key);
      }
      expect(seen).toEqual(['POST /admin/auth/challenge','POST /admin/auth/login','POST /admin/auth/challenge','POST /admin/auth/login']);
      expect(new Set(logins).size).toBe(2);
      expect(prompts).toEqual(['admin-sign-in','admin-sign-in']);
      expect(cl.connect).toHaveBeenCalledTimes(1);expect(cl.ping).toHaveBeenCalledTimes(1);
      expect(cl.disconnect).not.toHaveBeenCalled();
      expect(cl.request.calls.allArgs().every(p=>p[0].request.method==='chip0002_getPublicKeys')).toBeTrue();
    }finally{
      saved.clear();history.replaceState(history.state,'',original);
      [env.chiaNetwork,env.walletConnectProjectId,env.founderEnrollment]=old;
    }
  });
  it('prevents an outdated refresh from restoring or terminating a second login',async()=>{
    const {c,s}=start();time+=800;
    let done!:(response:any)=>void;
    const pending=new Promise(resolve=>{done=resolve;});
    const call=spyOn<any>(c,'request').and.returnValue(pending);
    const first=c.renew();
    const fresh={...s};c.logout();Object.assign(c,{session:fresh});c.seat.set(1);c.activity.start(fresh.expires);
    done(a());await first;
    expect(call).toHaveBeenCalledTimes(1);expect(c.seat()).toBe(1);expect(c.holderSession()).toBe(fresh);
    expect(fresh.token).toBe('before-test');
  });
  it('drops a late signature after a holder switches back to approvals',async()=>{
    const f=TestBed.createComponent(MainnetHolderDesk),c=f.componentInstance;
    const r=structuredClone(vector.review) as any;
    for(const h of r.holders)h.context.selection.snapshotProof=h.context.selection.snapshotProof.map((i:number)=>vector.branches[i]);
    const holder=r.holders[1].context.owner;
    time=r.createdAt+1;
    f.componentRef.setInput('session',{wallet:'chia_bls:'+holder.publicKey,key:holder.publicKey,token:'local-only',expires:time+500,remote:false});
    f.componentRef.setInput('scope',{publication:r.request.consentPackageId,proposal:r.proposalId,generation:r.generationId,feeCapMojos:r.request.feeCapMojos});
    f.componentRef.setInput('wallets',[]);f.detectChanges();
    const env=environment as any,old=[env.chiaNetwork,env.solslotProtocol.generationId];
    env.chiaNetwork='mainnet';env.solslotProtocol.generationId=r.generationId;
    try{
      c.review.set(r);
      const read=spyOn<any>(c,'call').and.resolveTo(r);
      let done!:(signature:string)=>void;
      const pending=new Promise<string>(resolve=>{done=resolve;});
      const remote=spyOn(TestBed.inject(NativeFounderWallet),'signSunnymeadeLock').and.returnValue(pending);
      const task=c.sign(1);
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(remote).toHaveBeenCalledTimes(1);
      f.destroy();done('delayed-response');await task;
      expect(read.calls.allArgs().map(v=>v[1])).toEqual(['GET']);
    }finally{[env.chiaNetwork,env.solslotProtocol.generationId]=old;}
  });
  it('reports recorded sponsorship separately from opening or casting a vote',()=>{
    const m=TestBed.createComponent(MainnetHolderDesk);
    const v=structuredClone(vector.review) as any;time=v.createdAt+1;
    v.stage='READY';v.signatures=v.holders.map((h:any)=>({coinId:h.request.sgtCoinId,signedAt:time}));
    m.componentRef.setInput('session',{wallet:owner,key,token:'fixture',expires:time+200,remote:false});
    m.componentRef.setInput('scope',{publication:v.request.consentPackageId,proposal:v.proposalId,generation:v.generationId,feeCapMojos:v.request.feeCapMojos});
    m.componentRef.setInput('wallets',[]);m.componentInstance.review.set(v);m.detectChanges();
    expect(m.nativeElement.textContent).toContain('Sponsorship recorded.');
    expect(m.nativeElement.textContent).toContain('Opening the vote on Chia is a separate step.');
    expect(m.nativeElement.textContent).not.toContain('Ready for operator review');
    expect(m.nativeElement.textContent).not.toContain('Review SGT lock');
  });
});
