import {NativeFounderWallet} from './app/services/native-founder-wallet.service';
import {DeskPairing} from './app/services/desk-pairing';
import {environment} from './environments/environment';

describe('Observed Sage return in two page instances',()=>{
  it('reuses the same live approved administrator transport on a second sign-in',async()=>{
    const e=environment as any, prev=[e.chiaNetwork,e.walletConnectProjectId,e.founderEnrollment];
    e.chiaNetwork='mainnet'; e.walletConnectProjectId='lab';e.founderEnrollment={ceremony:'0x'+'11'.repeat(32),release:'0x'+'22'.repeat(32)};
    const s={topic:'a'.repeat(64),expiry:Math.floor(Date.now()/1000)+500,namespaces:{chia:{accounts:['chia:mainnet:1234'],methods:['chip0002_signMessage','chip0002_getPublicKeys','chip0002_signCoinSpends'],events:[]}}};
    const client={session:{get:()=>s,getAll:()=>[s]},connect:jasmine.createSpy().and.resolveTo({uri:'wc:unit-only',approval:async()=>s}),request:async()=>['da'.repeat(48)],disconnect:async()=>{},ping:async()=>{}};
    const hint=new DeskPairing('sage');hint.clear();
    try{
      for(let i=0;i<2;i++){
        const service=new NativeFounderWallet();
        spyOn<any>(service,'transport').and.callFake(async()=>{(service as any).client=client;return client;});
        await service.connect('sage','',true,true);
        service.rememberDesk(false);
      }
      expect(client.connect.calls.count()).toBe(1);
    }finally{hint.clear();[e.chiaNetwork,e.walletConnectProjectId,e.founderEnrollment]=prev;}
  });
});
