import {Wallet,getBytes,hexlify,sha256,toUtf8Bytes} from 'ethers';
import {AugSchemeMPL} from 'chia-bls';
import {MainnetBaseWalletConnect} from './app/services/mainnet-base-walletconnect.service';
import {EvmWalletService} from './app/services/evm-wallet.service';
import {MAINNET_AD,canonicalConsent} from './app/utils/generation-consent-review';
import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController,provideHttpClientTesting} from '@angular/common/http/testing';
import {environment} from './environments/environment';
import {MainnetHolderDesk,validateSunnymeadeHoldings} from './mainnet-holder-desk.component';
import {validateGenerationBallot} from './app/utils/generation-ballot-review';
import {GenerationBallotReview} from './app/services/generation-ballot.service';
import {executeGenerationSgtBls} from './app/utils/generation-sgt-review';
import {NativeFounderWallet} from './app/services/native-founder-wallet.service';
import {initializeVerifiedChiaRuntime,verifiedChiaRuntime} from './app/utils/verified-chia-runtime';
import vector from './mainnet-sunnymeade-holder.fixture.json';

function review(source:typeof vector.review|typeof vector.cast=vector.review){
  const r=structuredClone(source) as any;
  for(const h of r.holders)h.context.selection.snapshotProof=h.context.selection.snapshotProof.map((i:number)=>vector.branches[i]);
  return r as GenerationBallotReview;
}
describe('Sunnymeade Mainnet holder wallet review',()=>{
  const v=review(),scope={generation:v.generationId,proposal:v.proposalId,publication:v.request.consentPackageId!,feeCapMojos:v.request.feeCapMojos};
  const runtime=environment.solslotProtocol as typeof environment.solslotProtocol & {generationId?:string};
  let network:any,generation:string|undefined;
  beforeEach(()=>{
    network=environment.chiaNetwork;generation=runtime.generationId;
    Object.assign(environment,{chiaNetwork:'mainnet'});runtime.generationId=v.generationId;
    spyOn(Date,'now').and.returnValue(v.createdAt*1000+1000);
    TestBed.configureTestingModule({imports:[MainnetHolderDesk],providers:[provideHttpClient(),provideHttpClientTesting()]});
  });
  afterEach(()=>{Object.assign(environment,{chiaNetwork:network});if(generation===undefined)delete runtime.generationId;else runtime.generationId=generation;});
  it('reconstructs the simulator proposal, both owner effects and the Sage CLVM spend',async()=>{
    const checked=validateGenerationBallot(review(),scope);
    expect(checked.selectedWeight).toBe(20000);expect(checked.requiredVotes).toBe(15000);
    const [evm,bls]=checked.holders;
    expect(evm.request.typedData.domain.chainId).toBe(1);
    await initializeVerifiedChiaRuntime();
    expect(executeGenerationSgtBls(bls.request,bls.context,verifiedChiaRuntime(),checked.createdAt,'mainnet').sgtAmount).toBe(10000);
  });
  it('accepts the confirmed CAST_VOTE with the shorter wallet expiry inside the 72-hour voting window',()=>{
    const cast=review(vector.cast);
    const validated=validateGenerationBallot(cast,{...scope,proposal:cast.proposalId});
    expect(validated.kind).toBe('CAST_VOTE');expect(validated.request.consentPackageId).toBeNull();
    expect(validated.expiresAt-validated.createdAt).toBe(86400);
    expect(validated.expiresAt).toBeLessThan(validated.votingClosesAt!);
    expect(validated.selectedWeight).toBe(10000);
    expect(()=>validateGenerationBallot({...cast,votingClosesAt:cast.expiresAt-1},{...scope,proposal:cast.proposalId})).toThrow();
  });
  it('uses the simulator EVM owner to sign the exact Ethereum Mainnet custody message',async()=>{
    const row=v.holders[0],evm=TestBed.inject(EvmWalletService),account=new Wallet('0x'+'01'.repeat(32));
    let chain='0x2105',signed=0;
    const provider={request:async({method,params}:any)=>{
      if(['eth_accounts','eth_requestAccounts'].includes(method))return [account.address];
      if(method==='eth_chainId')return chain;
      if(method==='wallet_switchEthereumChain'){expect(params[0].chainId).toBe('0x1');chain='0x1';return null;}
      expect(method).toBe('eth_signTypedData_v4');const typed=JSON.parse(params[1]);const {EIP712Domain,...types}=typed.types;
      expect(Number(typed.domain.chainId)).toBe(1);expect(typed.message).toEqual(row.request.typedData.message);
      signed++;return account.signTypedData(typed.domain,types,typed.message);
    }};
    await evm.connectInjected(provider);const check=jasmine.createSpy().and.resolveTo(undefined);
    const signature=await evm.signGenerationSgt(row.request,row.context,check,'mainnet');
    expect(signature.length).toBe(132);expect(check.calls.count()).toBe(2);expect(signed).toBe(1);
  });
  it('asks Sage to sign only the verified Mainnet vault spend and verifies the Mainnet BLS domain',async()=>{
    const row=v.holders[1],native=TestBed.inject(NativeFounderWallet),owner=row.context.owner.publicKey;
    const key=AugSchemeMPL.keyGen(new Uint8Array(32).fill(73));
    const message=row.authorizationHash+row.request.vaultCoinId.slice(2)+MAINNET_AD.slice(2);
    const signature=hexlify(AugSchemeMPL.sign(key,getBytes(message)).toBytes());
    const cs={topic:'local-only',expiry:v.expiresAt,namespaces:{chia:{accounts:['chia:mainnet:42'],
      methods:['chip0002_getPublicKeys','chip0002_signMessage','chip0002_signCoinSpends'],events:[]}}};
    const client={session:{get:()=>cs},connect:async()=>({uri:'wc:synthetic-local-only',approval:async()=>cs}),disconnect:async()=>undefined,
      request:async({request,chainId}:any)=>{
        expect(chainId).toBe('chia:mainnet');if(request.method==='chip0002_getPublicKeys')return [owner.slice(2)];
        expect(request.method).toBe('chip0002_signCoinSpends');const spend=row.request.vaultCoinSpend!;
        expect(request.params).toEqual({coinSpends:[{coin:{parent_coin_info:spend.coin.parentCoinInfo,puzzle_hash:spend.coin.puzzleHash,
          amount:1},puzzle_reveal:spend.puzzleReveal,solution:spend.solution}],partialSign:false});return signature.slice(2);
      }};
    spyOn<any>(native,'transport').and.callFake(async()=>{(native as any).client=client;return client;});
    const wallet=await native.connect('sage','',true);
    expect(await native.signSunnymeadeLock(wallet,row.request,row.context,async()=>{})).toBe(signature);
    native.reset();
  });
  it('rejects a different published proposal, custody domain, holding, duration or fee',()=>{
    for(const change of [
      (r:GenerationBallotReview)=>r.holders[0].request.typedData.domain.chainId=8453,
      (r:GenerationBallotReview)=>r.holders[0].context.network='testnet11',
      (r:GenerationBallotReview)=>r.holders[1].request.outputs[0].amount--,
      (r:GenerationBallotReview)=>r.votingSeconds=3600,
      (r:GenerationBallotReview)=>r.request.feeCapMojos++,
    ]){const r=review();change(r);expect(()=>validateGenerationBallot(r,scope)).toThrow();}
    expect(()=>validateGenerationBallot(review(),{...scope,proposal:scope.publication})).toThrow();
  });
  function start(){
    const f=TestBed.createComponent(MainnetHolderDesk),c=f.componentInstance,owner=v.holders[1].context.owner;
    f.componentRef.setInput('scope',scope);f.componentRef.setInput('session',{wallet:'chia_bls:'+owner.publicKey,key:owner.publicKey,expires:v.expiresAt,token:'test-holder-session',remote:false});
    f.componentRef.setInput('wallets',[]);f.componentRef.setInput('linkedBallot',v.packageId);
    f.detectChanges();
    const http=TestBed.inject(HttpTestingController),url=environment.faucetApi+'/valuation/admin/generation/consents/'+scope.publication+'/holder-ballots/'+v.packageId;
    return {f,c,http,url};
  }
  async function until(predicate:()=>boolean){for(let i=0;i<100&&!predicate();i++)await new Promise(r=>setTimeout(r,5));expect(predicate()).toBeTrue();}
  function pairedHolder(installed=true){
    const f=TestBed.createComponent(MainnetHolderDesk),c=f.componentInstance;
    const row=v.holders[0],owner=row.context.owner;
    const session={wallet:owner.address!,key:owner.publicKey,expires:v.expiresAt,token:'synthetic-holder',remote:true};
    f.componentRef.setInput('scope',scope);f.componentRef.setInput('session',session);
    const extension=jasmine.createSpy('extension');
    f.componentRef.setInput('wallets',installed?['Rabby Wallet','Coinbase Wallet','MetaMask'].map(label=>({label,provider:{request:extension}})):[]);
    f.componentRef.setInput('linkedBallot',v.packageId);
    const http=TestBed.inject(HttpTestingController),url=environment.faucetApi+'/valuation/admin/generation/consents/'+scope.publication+'/holder-ballots/'+v.packageId;
    const wallet=TestBed.inject(MainnetBaseWalletConnect);
    const access=spyOn(wallet,'holderAccess').and.returnValue('ready');
    const sign=spyOn(wallet,'signHolderLock').and.callFake(async (_owner,_raw,_ctx,check)=>{
      await check();await check();return '0x'+'34'.repeat(65);
    });
    const allow=spyOn(wallet,'enableEthereum').and.resolveTo(true);
    f.detectChanges();http.expectOne(url).flush(review());
    return {f,c,http,url,wallet,access,sign,allow,extension,session};
  }
  for(const installed of [true,false])it('uses the signed-in WalletConnect owner with '+(installed?'three injected wallets':'no extensions'),async()=>{
    const {f,c,http,url,sign,allow,extension,session}=pairedHolder(installed);
    await until(()=>!c.busy());f.detectChanges();
    expect(f.nativeElement.textContent).not.toMatch(/Rabby|MetaMask|Coinbase|extension to approve/);
    expect(sign).not.toHaveBeenCalled();expect(allow).not.toHaveBeenCalled();
    const button=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Review SGT lock in WalletConnect');
    expect(button).toBeTruthy();button.click();
    http.expectOne(url).flush(review());await until(()=>sign.calls.count()>0);
    expect(sign.calls.mostRecent().args[0]).toBe(session.wallet);
    for(let i=0;i<2;i++){
      http.expectOne(url+'/check-inputs').flush({packageId:v.packageId,generationId:v.generationId,unchanged:true});
      await new Promise(r=>setTimeout(r,5));
    }
    const write=http.expectOne(url+'/sign'),coinId=v.holders[0].request.sgtCoinId;
    expect(write.request.body).toEqual({coinId,signature:'0x'+'34'.repeat(65)});
    write.flush({...review(),signatures:[{coinId,signedAt:v.createdAt+1}]});await until(()=>!c.busy());
    expect(extension).not.toHaveBeenCalled();expect(c.review()?.signatures[0].coinId).toBe(coinId);
    http.verify();f.destroy();
  });
  it('separates the Ethereum permission step from reviewing or signing the lock',async()=>{
    const {f,c,http,access,sign,allow,extension}=pairedHolder();
    access.and.returnValue('permission');await until(()=>!c.busy());f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('Review SGT lock in');
    const button=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Allow Ethereum in WalletConnect');
    button.click();await until(()=>!c.busy());
    expect(allow).toHaveBeenCalledOnceWith(v.holders[0].context.owner.address!,false);
    expect(sign).not.toHaveBeenCalled();expect(extension).not.toHaveBeenCalled();
    expect(c.review()?.packageId).toBe(v.packageId);http.verify();f.destroy();
  });
  it('does not switch away from WalletConnect when the session changes',async()=>{
    const {f,c,http,url,access,sign,extension}=pairedHolder();
    await until(()=>!c.busy());access.and.returnValue('disconnected');f.detectChanges();
    expect(f.nativeElement.textContent).not.toMatch(/Review SGT lock in|Rabby|MetaMask|Coinbase/);
    const action=c.sign(0,c.wallets()[0]);http.expectOne(url).flush(review());await action;
    expect(sign).not.toHaveBeenCalled();expect(extension).not.toHaveBeenCalled();http.verify();f.destroy();
  });
  it('reconstructs the exact lock on chain 1 through an already paired Desk session',async()=>{
    const cfg:any=environment, prior=[cfg.eip712ChainId,cfg.walletConnectProjectId];
    const remote=TestBed.inject(MainnetBaseWalletConnect);
    const owner=new Wallet('0x'+'01'.repeat(32)),row=v.holders[0],chains=['eip155:8453','eip155:1'];
    const active={topic:'local-simulation',expiry:v.expiresAt,namespaces:{eip155:{
      chains,methods:['eth_signTypedData_v4'],accounts:chains.map(c=>c+':'+owner.address),events:[]}}};
    const peer={connect:jasmine.createSpy().and.resolveTo({uri:'wc:synthetic',approval:async()=>active}),session:{get:()=>active},
      disconnect:jasmine.createSpy().and.resolveTo(),on:()=>{},request:jasmine.createSpy().and.callFake(async(q:any)=>{
        expect(q.topic).toBe(active.topic);expect(q.chainId).toBe(chains[1]);expect(q.request.method).toBe('eth_signTypedData_v4');
        const t=JSON.parse(q.request.params[1]);expect(t).toEqual(row.request.typedData);
        const {EIP712Domain:_,...types}=t.types;return owner.signTypedData(t.domain,types,t.message);
      })};
    try{
      cfg.eip712ChainId=8453;cfg.walletConnectProjectId='synthetic-local';remote.deskPairing.clear();
      spyOn<any>(remote,'createClient').and.resolveTo(peer);
      await remote.connect(true);
      const check=jasmine.createSpy().and.resolveTo();
      const signature=await remote.signHolderLock(owner.address,row.request,row.context,check);
      expect(signature.length).toBe(132);expect(check).toHaveBeenCalledTimes(2);
      const bad=review().holders[0];bad.request.typedData.domain.chainId=8453;
      await expectAsync(remote.signHolderLock(owner.address,bad.request,bad.context,check)).toBeRejected();
      expect(peer.request).toHaveBeenCalledTimes(1);expect(peer.connect).toHaveBeenCalledTimes(1);
    }finally{remote.reset();[cfg.eip712ChainId,cfg.walletConnectProjectId]=prior;}
  });
  it('restores the exact review without prompting and records only the explicitly chosen owner’s SGT',async()=>{
    const native=TestBed.inject(NativeFounderWallet);
    const sign=spyOn(native,'signSunnymeadeLock').and.callFake(async (_wallet,_request,_context,recheck)=>{await recheck();return '0x'+'12'.repeat(96);});
    const {f,c,http,url}=start(),load=http.expectOne(url);expect(load.request.headers.get('Authorization')).toBe('Bearer test-holder-session');
    load.flush(review());await until(()=>!c.busy());f.detectChanges();
    expect(sign).not.toHaveBeenCalled();expect(f.nativeElement.querySelector('solslot-holder-authorization-row')).toBeTruthy();
    expect(f.nativeElement.querySelector('solslot-generation-asset-intent').textContent).toContain('Proposed terms');
    const button=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Review SGT lock in Sage');button.click();
    http.expectOne(url).flush(review());await until(()=>sign.calls.count()>0);
    http.expectOne(url+'/check-inputs').flush({packageId:v.packageId,generationId:v.generationId,unchanged:true});
    await new Promise(r=>setTimeout(r,5));
    const write=http.expectOne(url+'/sign'),coinId=v.holders[1].request.sgtCoinId;
    expect(write.request.body).toEqual({coinId,signature:'0x'+'12'.repeat(96)});
    write.flush({...review(),signatures:[{coinId,signedAt:v.createdAt+1}]});await until(()=>!c.busy());
    expect(c.review()?.signatures[0].coinId).toBe(coinId);http.verify();
  });
  it('prepares only the explicitly selected complete coins and saves a resumable, token-free URL',async()=>{
    const {f,c,http,url}=start();
    http.expectOne(url).flush(review());await until(()=>!c.busy());const base=url.slice(0,url.lastIndexOf('/'));
    const loading=c.load();
    const holdings=v.holders.map((row,i)=>({name:'Fixture '+i,coinId:row.request.sgtCoinId,vaultLauncherId:row.context.vault.launcherId,
      ownerPuzzleHash:row.request.outputs[0].owner,amount:row.context.holding.current.coin.amount}));
    http.expectOne(base+'/holdings').flush({generationId:v.generationId,network:'mainnet',checkedAt:v.createdAt,kind:v.kind,
      expectedInputs:v.request.expectedInputs,scope:'FROZEN_GENESIS_ROSTER',truncated:false,proposalId:v.proposalId,
      consentPackageId:scope.publication,snapshotRoot:v.snapshotRoot,eligibleSupply:v.eligibleSupply,votingClosesAt:null,
      feeCapMojos:v.request.feeCapMojos,holdings});await loading;
    expect(c.canPrepare()).toBeFalse();for(const h of holdings)c.toggle(h.coinId,true);expect(c.weight()).toBe(20000);
    const replace=spyOn(history,'replaceState'),preparing=c.prepare(),write=http.expectOne(base+'/prepare');
    const request=write.request.body;expect(request.selected).toEqual(v.request.selected);expect(request.feeCapMojos).toBe(v.request.feeCapMojos);
    write.flush({...review(),request,requestDigest:sha256(toUtf8Bytes(canonicalConsent(request)))});
    await preparing;expect(c.review()?.packageId).toBe(v.packageId);
    const link=String(replace.calls.mostRecent().args[2]);expect(link).toContain('ballot='+v.packageId+'#committee');
    expect(link).not.toContain('test-holder-session');http.verify();f.destroy();
  });
  it('drops a saved response after the authenticated session changes',async()=>{
    const {f,c,http,url}=start();
    f.componentRef.setInput('session',{...c.session(),token:'different-session'});f.detectChanges();
    http.expectOne(url).flush(review());await until(()=>!c.busy());
    expect(c.review()).toBeNull();expect(c.error()).toBeTruthy();http.verify();
  });
  it('checks catalog network, clock, scoped booking and fee before selection',()=>{
    const c={network:'mainnet',generationId:v.generationId,proposalId:v.proposalId,scope:'FROZEN_GENESIS_ROSTER',kind:'OPEN_PROPOSAL',
      checkedAt:v.createdAt,consentPackageId:scope.publication,snapshotRoot:v.snapshotRoot,eligibleSupply:v.eligibleSupply,votingClosesAt:null,
      expectedInputs:v.request.expectedInputs,feeCapMojos:v.request.feeCapMojos,holdings:[],truncated:false} as const;
    expect(validateSunnymeadeHoldings(c as any,scope,v.createdAt).kind).toBe('OPEN_PROPOSAL');
    for(const invalid of [{...c,feeCapMojos:-1},{...c,proposalId:scope.publication},{...c,network:'testnet11'},{...c,checkedAt:v.createdAt-200}])
      expect(()=>validateSunnymeadeHoldings(invalid as any,scope,v.createdAt)).toThrow();
  });
  function available(){
    const holdings=v.holders.map((row,i)=>({name:'Fixture '+i,coinId:row.request.sgtCoinId,vaultLauncherId:row.context.vault.launcherId,
      ownerPuzzleHash:row.request.outputs[0].owner,amount:row.context.holding.current.coin.amount}));
    return {generationId:v.generationId,network:'mainnet' as const,checkedAt:v.createdAt,kind:v.kind,
      expectedInputs:v.request.expectedInputs,scope:'FROZEN_GENESIS_ROSTER' as const,truncated:false,proposalId:v.proposalId,
      consentPackageId:scope.publication,snapshotRoot:v.snapshotRoot,eligibleSupply:v.eligibleSupply,votingClosesAt:null,
      feeCapMojos:v.request.feeCapMojos,holdings};
  }
  it('selects all whole holdings in one action without preparing, signing or submitting',async()=>{
    const {f,c,http,url}=start();http.expectOne(url).flush(review());await until(()=>!c.busy());
    const reading=c.load();http.expectOne(url.slice(0,url.lastIndexOf('/'))+'/holdings').flush(available());
    await reading;f.detectChanges();
    expect(c.coins()).toEqual([]);
    const button=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Select all 2 opening holdings');
    button.click();f.detectChanges();
    expect(c.coins().length).toBe(2);expect(c.weight()).toBe(20000);expect(c.canPrepare()).toBeTrue();
    const clear=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Clear selection');
    clear.click();expect(c.coins()).toEqual([]);http.verify();f.destroy();
  });
  it('refuses partial, repeated-vault, stale, oversized and excess-weight groups',async()=>{
    const {f,c,http,url}=start();http.expectOne(url).flush(review());await until(()=>!c.busy());
    const a=available(),[first,second]=a.holdings;
    for(const row of [{...a,truncated:true},{...a,holdings:[first,{...second,vaultLauncherId:first.vaultLauncherId}]},
      {...a,checkedAt:v.createdAt-100},{...a,holdings:Array(33).fill(first)},{...a,eligibleSupply:15000}]){
      c.catalog.set(row);c.selectGroup();expect(c.coins()).toEqual([]);
    }
    c.catalog.set({...a,kind:'CAST_VOTE',votingClosesAt:v.createdAt+300,consentPackageId:null});
    f.detectChanges();expect(c.groupAvailable()).toBeFalse();c.selectGroup();expect(c.coins()).toEqual([]);
    expect(f.nativeElement.textContent).toContain('All eligible SGT holders');
    expect(f.nativeElement.textContent).not.toContain('Select all');
    c.catalog.set(a);c.busy.set(true);c.selectGroup();expect(c.coins()).toEqual([]);
    http.verify();f.destroy();
  });
  it('moves focus to this wallet without calling it and accepts a concurrent co-holder receipt for review only',async()=>{
    const sign=spyOn(TestBed.inject(NativeFounderWallet),'signSunnymeadeLock');
    const {f,c,http,url}=start();http.expectOne(url).flush(review());await until(()=>!c.busy());f.detectChanges();
    expect(c.pending(c.review()!)).toBe(1);
    const button=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Find my next holding');
    button.click();expect(document.activeElement?.id).toBe('holding-'+v.packageId+'-1');
    const action=c.sign(1);
    http.expectOne(url).flush({...review(),signatures:[{coinId:v.holders[0].request.sgtCoinId,signedAt:v.createdAt+1}]});
    await action;expect(c.review()?.signatures.length).toBe(1);expect(c.message()).toContain('New signatures');
    expect(sign).not.toHaveBeenCalled();http.verify();f.destroy();
  });
  it('rejects a different saved package even if it adds a signature',async()=>{
    const sign=spyOn(TestBed.inject(NativeFounderWallet),'signSunnymeadeLock');
    const {f,c,http,url}=start();http.expectOne(url).flush(review());await until(()=>!c.busy());
    const action=c.sign(1);http.expectOne(url).flush({...review(),packageId:v.requestDigest,
      signatures:[{coinId:v.holders[0].request.sgtCoinId,signedAt:v.createdAt+1}]});
    await action;expect(c.error()).toBeTruthy();expect(c.review()?.signatures.length).toBe(0);
    expect(sign).not.toHaveBeenCalled();http.verify();f.destroy();
  });
  it('recovers from changed inputs without losing the saved review on a failed refresh',async()=>{
    const {f,c,http,url}=start();http.expectOne(url).flush(review());await until(()=>!c.busy());f.detectChanges();
    const button=[...f.nativeElement.querySelectorAll('button')].find(b=>b.textContent.trim()==='Start a fresh holdings check');
    const path=url.slice(0,url.lastIndexOf('/'))+'/holdings';
    button.click();http.expectOne(path).flush({}, {status:409,statusText:'Changed'});await until(()=>!c.busy());
    expect(c.review()?.packageId).toBe(v.packageId);
    f.detectChanges();button.click();http.expectOne(path).flush(available());await until(()=>!c.busy());
    expect(c.review()).toBeNull();expect(c.catalog()?.holdings.length).toBe(2);
    expect(c.coins().length).toBe(0);http.verify();f.destroy();
  });
});
