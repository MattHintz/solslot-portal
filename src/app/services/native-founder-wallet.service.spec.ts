import {AugSchemeMPL,PrivateKey} from 'chia-bls';
import {concat,getBytes,hexlify,sha256,toUtf8Bytes} from 'ethers';
import {environment} from '../../environments/environment';
import {FounderMessageScope,NativeFounderWallet,reviewedFounderMessage,verifyChipMessage} from './native-founder-wallet.service';

const h=(n:number)=>'0x'+n.toString(16).padStart(2,'0').repeat(32);
const canonical=(v:any):string=>v && typeof v==='object' ? '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}' : JSON.stringify(v);
const sk=PrivateKey.fromBigInt(7n);
const key=hexlify(sk.getG1().toBytes());
const wallet='chia_bls:'+key,addr='xch1'+'q'.repeat(58);
const chipSig=(m:string)=>hexlify(AugSchemeMPL.sign(sk,getBytes(sha256(concat(['0x02',sha256(concat(['0x01',toUtf8Bytes('Chia Signed Message')])),sha256(concat(['0x01',m]))])))).toBytes());
function fixture(purpose:'founder-sign-in'|'enroll'='founder-sign-in'){
  const now=Math.floor(Date.now()/1000),expiresAt=now+100;
  const scope:FounderMessageScope={purpose,wallet,generation:h(1),release:h(2),slot:1,nonce:h(3),expiresAt};
  const details={ceremony:h(1),nonce:h(3),expiresAt,...(purpose==='enroll'?{release:'solslot-1'}:{})};
  const b={protocol:'Solslot',schema:1,purpose,network:'mainnet',origin:'https://solslot.com',slot:1,generation:h(1),commitment:h(2),signer:wallet,details};
  const message='Solslot administrator | Chia mainnet | '+purpose+'\n'+canonical(b);
  return {scope,v:{wallet,signerType:'chia_bls',typedData:null,message,messageHex:hexlify(toUtf8Bytes(message))}};
}
describe('Chia mainnet founder wallet',()=>{
  const config=environment as any;let old:any, service:NativeFounderWallet, client:any, ns:any,calls:any[];
  beforeEach(()=>{old=[config.chiaNetwork,config.walletConnectProjectId];config.chiaNetwork='mainnet';config.walletConnectProjectId='test-project';
    calls=[];service=new NativeFounderWallet();ns={chia:{accounts:['chia:mainnet:42'],methods:['chip0002_getPublicKeys','chip0002_signMessage','chia_getCurrentAddress','chia_signMessageByAddress','chip0002_signCoinSpends'],events:[]}};
    const s={topic:'unit-only',namespaces:ns,expiry:Math.floor(Date.now()/1000)+350};
    client={session:{get:()=>s},disconnect:async()=>{},connect:jasmine.createSpy().and.resolveTo({uri:'wc:unit-only',approval:async()=>s}),
      request:async(r:any)=>{calls.push(r);return r.request.method==='chip0002_getPublicKeys'?[key]:r.request.method==='chip0002_signMessage'?chipSig(r.request.params.message):r.request.method==='chia_signMessageByAddress'?{data:{pubkey:key,signature:chipSig('0x'+r.request.params.message)}}:{data:addr};}};
    spyOn<any>(service,'transport').and.callFake(async()=>{(service as any).client=client;return client;});});
  afterEach(()=>{service.reset();[config.chiaNetwork,config.walletConnectProjectId]=old;});
  for(const app of ['sage','reference'] as const)it(app+' pairs only mainnet, reads the derived signing key and verifies the signed enrollment',async()=>{
    expect(await service.connect(app)).toBe(wallet);
    const f=fixture('enroll');
    expect(await service.sign(f.v,f.scope)).toBe(chipSig(f.v.messageHex));
    const opts=client.connect.calls.first().args[0];expect(opts.requiredNamespaces.chia.chains).toEqual(['chia:mainnet']);
    const signed=calls.filter(x=>x.request.method===(app==='sage'?'chip0002_signMessage':'chia_signMessageByAddress'));
    expect(signed.length).toBe(app==='sage'?1:2);
    const params=signed[signed.length-1].request.params;
    if(app==='sage'){expect(params).toEqual({message:f.v.messageHex,publicKey:key});expect(calls.some(c=>c.request.method==='chia_getAddress')).toBeFalse();}
    else {expect(params).toEqual({message:f.v.messageHex.slice(2),address:addr,is_hex:true});}
    expect(calls.every(c=>c.chainId==='chia:mainnet')).toBeTrue();
  });
  it('generates the Sage QR locally, offers private paste and clears both on approval',async()=>{
    let reply!:(value:any)=>void;
    const approved=new Promise<any>(r=>reply=r);
    client.connect.and.resolveTo({uri:'wc:unit-private',approval:()=>approved});
    const connecting=service.connect('sage');
    for(let i=0;i<200&&!service.qr();i++)await new Promise(r=>setTimeout(r,10));
    expect(service.pairing()).toBe('wc:unit-private');expect(service.qr()).toMatch(/^data:image\/png;base64,/);
    reply(client.session.get('unit-only'));await connecting;
    expect(service.pairing()).toBeNull();expect(service.qr()).toBe('');
  });
  it('cancels an unanswered pairing immediately and drops a late session',async()=>{
    let reply!:(value:any)=>void;const hold=new Promise(r=>reply=r);
    client.connect.and.resolveTo({uri:'wc:unit-cancel',approval:()=>hold});
    const work=service.connect('sage');for(let i=0;i<100&&!service.pairing();i++)await new Promise(r=>setTimeout(r,5));
    service.reset();await expectAsync(work).toBeRejectedWithError(/cancelled/);
    expect(service.pairing()).toBeNull();expect(service.qr()).toBe('');reply(client.session.get('unit-only'));
    await new Promise(r=>setTimeout(r,0));expect(calls).toEqual([]);
  });
  it('rejects stale and unrelated messages, even when their envelope is well formed',()=>{
    const {v,scope}=fixture();expect(reviewedFounderMessage(v,scope)).toBe(v as any);
    for(const mutation of [{wallet:'chia_bls:0x'+'44'.repeat(48)},{slot:3},{release:h(10)},{nonce:h(9)},{generation:h(12)},{purpose:'enroll'}])
      expect(()=>reviewedFounderMessage(v,{...scope,...mutation} as any)).toThrow();
    expect(()=>reviewedFounderMessage(v,scope,scope.expiresAt)).toThrow();
    expect(()=>reviewedFounderMessage({...v,messageHex:'0x01'},scope)).toThrow();
    expect(()=>reviewedFounderMessage({...v,typedData:{}},scope)).toThrow();
  });
  it('uses the previously enrolled reference address after a normal receive address change',async()=>{
    const previous='xch1'+'p'.repeat(58);expect(await service.connect('reference',previous)).toBe(wallet);
    const f=fixture();await service.sign(f.v,f.scope);expect(calls.filter(c=>c.request.method==='chia_signMessageByAddress').every(c=>c.request.params.address===previous)).toBeTrue();
    expect(calls.some(c=>c.request.method==='chia_getCurrentAddress')).toBeFalse();
  });
  it('refuses another Sage derived key even when the display fingerprint is unchanged',async()=>{
    const f=fixture();await service.connect('sage');const old=client.request;
    client.request=async(r:any)=>r.request.method==='chip0002_getPublicKeys'?[hexlify(PrivateKey.fromBigInt(27n).getG1().toBytes())]:old(r);
    await expectAsync(service.sign(f.v,f.scope)).toBeRejected();expect(calls.some(c=>c.request.method==='chip0002_signMessage')).toBeFalse();
  });
  it('refuses a reply signed for another message',async()=>{const f=fixture();await expectAsync(verifyChipMessage(key,f.v.messageHex,chipSig('0x00'))).toBeRejected();});
  it('detects in-place namespace mutation before another signature',async()=>{await service.connect('sage');ns.chia.accounts[0]='chia:mainnet:43';
    const f=fixture();const n=calls.length;await expectAsync(service.sign(f.v,f.scope)).toBeRejected();expect(calls.length).toBe(n);});
  it('refuses testnet with no wallet request',async()=>{config.chiaNetwork='testnet11';await expectAsync(service.connect('sage')).toBeRejected();expect(calls).toEqual([]);});
});
