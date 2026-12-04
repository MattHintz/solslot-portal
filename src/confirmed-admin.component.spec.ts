import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {AugSchemeMPL} from 'chia-bls';
import {concat,getBytes,hexlify,sha256,toUtf8Bytes} from 'ethers';
import {ConfirmedAdmin} from './confirmed-admin.component';
import {NativeFounderWallet} from './app/services/native-founder-wallet.service';
import {EvmWalletService} from './app/services/evm-wallet.service';
import {canonicalConsent} from './app/utils/generation-consent-review';
import {environment} from './environments/environment';
import v from './app/utils/native-admin-review.fixture.json';

describe('Mainnet administrator browser',()=>{
  const h='0x'+'99'.repeat(32),nonce='0x'+'25'.repeat(32),p={generation:v.generationId,anchor:h,preparation:h,
    source:v.sourceManifestHash,authority:v.authorityLauncherId,identities:v.identityLauncherIds,daily:[...v.challenges.map(c=>c.publicKey),'0x'+'aa'.repeat(48)]};
  const clock=v.createdAt+30,c=v.challenges[0],wallet='chia_bls:'+c.publicKey;
  // Public simulation fixture corresponding to test_generation_genesis_core, founder seat 1. No live key or credential.
  const k=AugSchemeMPL.keyGen(new Uint8Array(32).fill(72));
  async function next<T>(f:()=>T){for(let i=0;i<200;i++){const result=f();if(result)return result;await new Promise(r=>setTimeout(r,10));}throw new Error('Expected browser action did not finish');}
  let old:any,config=environment as any;
  beforeEach(()=>{old=[config.chiaNetwork,config.walletConnectProjectId];config.chiaNetwork='mainnet';config.walletConnectProjectId='test';});
  afterEach(()=>{[config.chiaNetwork,config.walletConnectProjectId]=old;});
  it('shows why approvals are closed before genesis without prompting a wallet',()=>{
    TestBed.configureTestingModule({imports:[ConfirmedAdmin],providers:[provideHttpClient(),{provide:EvmWalletService,useValue:{}}]});
    const f=TestBed.createComponent(ConfirmedAdmin);spyOn(f.componentInstance,'config').and.returnValue(null);f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Approvals open after genesis confirms');expect(f.nativeElement.querySelector('button')).toBeNull();
  });
  it('uses Sign Message for login and Sign Transaction for the one reviewed on-chain spend',async()=>{
    TestBed.configureTestingModule({imports:[ConfirmedAdmin],providers:[provideHttpClient(),{provide:EvmWalletService,useValue:{}}]});
    const f=TestBed.createComponent(ConfirmedAdmin),comp=f.componentInstance;
    spyOn(Date,'now').and.returnValue(clock*1000);spyOn(comp,'config').and.returnValue(p);
    const native=TestBed.inject(NativeFounderWallet),methods:string[]=[];
    const cs={topic:'local-only',expiry:clock+600,namespaces:{chia:{accounts:['chia:mainnet:42'],methods:['chip0002_getPublicKeys','chip0002_signMessage','chip0002_signCoinSpends'],events:[]}}};
    const client={session:{get:()=>cs},connect:async()=>({uri:'wc:local-only',approval:async()=>cs}),disconnect:async()=>{},
      request:async({request:r,chainId}:any)=>{expect(chainId).toBe('chia:mainnet');methods.push(r.method);
      if(r.method==='chip0002_getPublicKeys')return [c.publicKey.slice(2)];
      const signed=(msg:string)=>hexlify(AugSchemeMPL.sign(k,getBytes(msg)).toBytes()).slice(2);
      if(r.method==='chip0002_signMessage'){const m=r.params.message;return signed(sha256(concat(['0x02',sha256(concat(['0x01',toUtf8Bytes('Chia Signed Message')])),sha256(concat(['0x01',m]))])));}
      expect(r.method).toBe('chip0002_signCoinSpends');expect(r.params).toEqual({coinSpends:c.coinSpends,partialSign:false});return signed(c.signingMessage);}};
    spyOn<any>(native,'transport').and.callFake(async()=>{(native as any).client=client;return client;});
    const seen:string[]=[],signatures:{slot:number;signedAt:number}[]=[];
    const calls=async(method:string,url:string,body:any)=>{seen.push(method+' '+url);
      if(url==='/admin/auth/challenge'){
        expect(body).toEqual({auth_type:'chia_bls',owner:wallet});
        const o={protocol:'Solslot',schema:1,purpose:'admin-sign-in',origin:'https://solslot.com',network:'mainnet',slot:1,generation:p.generation,
          commitment:p.anchor,signer:wallet,details:{preparationManifest:p.preparation,nonce,issuedAt:clock,expiresAt:clock+120}};
        const message='Solslot administrator | Chia mainnet | admin-sign-in\n'+canonicalConsent(o);
        return {wallet,nonce,expires_at:clock+120,signerType:'chia_bls',message,messageHex:hexlify(toUtf8Bytes(message)),typed_data:null};
      }
      if(url==='/admin/auth/login'){expect(body.signature.length).toBe(194);return {owner:wallet,authority_slot:0,compressed_pubkey:c.publicKey,jwt:'local-test-only',expires_at:clock+1800};}
      if(url==='/admin/generation/consents')return {network:'mainnet',generationId:p.generation,reviews:[v]};
      if(url.endsWith('/sign')){expect(body.signature).toBe(hexlify(AugSchemeMPL.sign(k,getBytes(c.signingMessage)).toBytes()));signatures.push({slot:0,signedAt:clock});}
      return {...v,signatures:[...signatures]};};
    spyOn<any>(comp,'request').and.callFake((...args:any[])=>calls(args[0],args[1],args[2]));
    const button=(name:string):HTMLButtonElement=>[...f.nativeElement.querySelectorAll('button')].find((b:any)=>b.textContent.trim()===name);
    f.detectChanges();button('Sign in with Sage').click();await next(()=>!comp.busy());f.detectChanges();
    expect(comp.error()).toBe('');expect(comp.seat()).toBe(1);button('Review this action').click();f.detectChanges();
    button('Review transaction in Sage').click();await next(()=>!comp.busy());f.detectChanges();
    expect(comp.error()).toBe('');expect(f.nativeElement.textContent).toContain('Your approval was recorded.');
    expect(seen.slice(-2)).toEqual(['GET /admin/generation/consents/'+v.packageId,'POST /admin/generation/consents/'+v.packageId+'/sign']);
    expect(methods.filter(m=>m.includes('sign'))).toEqual(['chip0002_signMessage','chip0002_signCoinSpends']);
    expect(button('Review transaction in Sage')).toBeUndefined();
  },20000);
});
