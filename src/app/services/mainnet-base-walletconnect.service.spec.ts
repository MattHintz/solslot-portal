import {Wallet} from 'ethers';
import {MainnetBaseWalletConnect} from './mainnet-base-walletconnect.service';
import {EvmWalletService} from './evm-wallet.service';
import {environment} from '../../environments/environment';
import {CHIA_MAINNET_GENESIS} from '../utils/mainnet-founder-enrollment';
import {expectedBaseRecipient} from '../utils/founder-allocation-review';

describe('Base mainnet administrator WalletConnect',()=>{
  const h=(v:number)=>'0x'+v.toString(16).padStart(2,'0').repeat(32);
  const gen=h(16),release=h(17),publicPeer=Wallet.createRandom(),other=Wallet.createRandom(),config=environment as any;
  const addr=publicPeer.address,chain='eip155:8453',method='eth_signTypedData_v4';
  let previous:any,svc:MainnetBaseWalletConnect,evm:EvmWalletService,peer:any,s:any,listeners:Record<string,Function>,capture:any[];
  let approval:()=>Promise<any>,reply:(p:any)=>Promise<any>;
  beforeEach(()=>{
    previous=[config.chiaNetwork,config.walletConnectProjectId,config.eip712ChainId,config.founderEnrollment,config.solslotProtocol.generationId];
    Object.assign(config,{chiaNetwork:'mainnet',walletConnectProjectId:'public-project-test',eip712ChainId:8453,founderEnrollment:{ceremony:gen,release}});config.solslotProtocol.generationId=gen;
    svc=new MainnetBaseWalletConnect();evm=new EvmWalletService();listeners={};capture=[];
    s={topic:'synthetic-session',expiry:Math.floor(Date.now()/1000)+900,namespaces:{eip155:{chains:[chain],methods:[method],events:['chainChanged','accountsChanged'],accounts:[chain+':'+addr]}}};
    approval=async()=>s;
    reply=async p=>{const t=JSON.parse(p[1]);delete t.types.EIP712Domain;return publicPeer.signTypedData(t.domain,t.types,t.message);};
    peer={connect:jasmine.createSpy('connect').and.callFake(async()=>({uri:'wc:synthetic@2?relay-protocol=irn',approval:()=>approval()})),session:{get:()=>s},
      disconnect:jasmine.createSpy('disconnect').and.resolveTo(),on:(n:string,cb:Function)=>listeners[n]=cb,request:async(q:any)=>{capture.push(q);return reply(q.request.params);}};
    spyOn<any>(svc,'createClient').and.resolveTo(peer);
  });
  afterEach(()=>{svc.reset();[config.chiaNetwork,config.walletConnectProjectId,config.eip712ChainId,config.founderEnrollment,config.solslotProtocol.generationId]=previous;});
  const fields=(a:string[])=>a.map(x=>{const [name,type]=x.split(' ');return {name,type};});
  const typed=(type:string,domain:any,dfields:string[],f:string[],message:any)=>({primaryType:type,domain,types:{EIP712Domain:fields(dfields),[type]:fields(f)},message});
  const normal=['name string','version string','chainId uint256'],salted=[...normal,'salt bytes32'],pure=['name string','version string','salt bytes32'];
  function login(){
    return typed('SolslotAdminLogin',{name:'Solslot Protocol',version:'2',chainId:8453},normal,
        ['owner address','nonce bytes32','issuedAt uint256','authType string','scope string','generationId bytes32'],
        {owner:addr,nonce:h(4),issuedAt:Math.floor(Date.now()/1000),authType:'evm',scope:'admin',generationId:gen});
  }
  it('preserves the signed-in account and pairing on a declined Desk request',async()=>{
    svc.deskPairing.clear();const provider=await svc.connect(true);
    svc.rememberDesk(true);reply=async()=>{throw {code:4001};};
    await expectAsync(provider.request({method,params:[addr,JSON.stringify(login())]})).toBeRejectedWithError(/declined/);
    expect(svc.deskPairing.trusted()).toBeTrue();expect(svc.holderAccess(addr)).toBe('permission');
    expect(peer.disconnect).not.toHaveBeenCalled();expect(await svc.connect(true)).toBe(provider);
    expect(peer.connect).toHaveBeenCalledTimes(1);
  });
  it('signs all five founder and post-genesis actions through Base v4; requests no transfer, gas, browser extension or blind-sign RPC',async()=>{
    const p=await svc.connect();expect(await evm.connectMainnetPairedProvider(p)).toBe(addr);expect(evm.connectionKind()).toBe('paired-base');
    expect(peer.connect).toHaveBeenCalledOnceWith({requiredNamespaces:{eip155:{chains:[chain],methods:[method],events:['chainChanged','accountsChanged']}}});
    expect(await svc.connect()).toBe(p);
    const expiresAt=Math.floor(Date.now()/1000)+500,nonce=h(4),binding={ceremonyId:gen,evmChainId:8453,generationId:gen} as any;
    const enroll=typed('SolslotMainnetFounderEnrollment',{name:'Solslot Protocol',version:'2',chainId:8453,salt:gen},salted,
      ['ceremonyId bytes32','slot uint8','wallet address','nonce bytes32','expiresAt uint64','network string','chiaGenesisChallenge bytes32','releaseHash bytes32'],
      {ceremonyId:gen,slot:1,wallet:addr,nonce,expiresAt,network:'mainnet',chiaGenesisChallenge:CHIA_MAINNET_GENESIS,releaseHash:release});
    const resume=typed('SolslotLaunchResume',{name:'Solslot Alpha Launch',version:'21',chainId:8453,salt:gen},salted,
      ['ceremonyId bytes32','slot uint8','wallet address','nonce bytes32','expiresAt uint64'],{ceremonyId:gen,slot:1,wallet:addr,nonce,expiresAt});
    const a:any={status:'proposed_destination',preparationHash:h(5),network:'mainnet',administratorSlot:1,proposedReceivingVault:h(6),proposedRecipientPuzzle:h(7),plannedAllocationSGT:10000,
      totalPlannedSGT:1000000,plannedReserveSGT:970000,generationId:gen,enrolledWallet:addr.toLowerCase(),releaseHash:release};
    const r:any={preparationManifest:h(5),genesisAuthorized:false,administratorSlot:1,receivingVault:h(6),recipientPuzzle:h(7),amountSGT:10000,confirmedHeight:10,
      allocation:{totalSGT:1000000,reserve:{amountSGT:970000,recipientPuzzle:h(13)},recipients:[1,2,3].map((slot,i)=>({slot,amountSGT:10000,receivingVault:h(6+i*2),recipientPuzzle:h(7+i*2)}))}};
    const recipient=expectedBaseRecipient(a,r,h(20));
    const spend=typed('ChiaCoinSpend',{name:'Chia Coin Spend',version:'1',salt:CHIA_MAINNET_GENESIS},pure,
      ['coin_id bytes32','delegated_puzzle_hash bytes32'],{coin_id:h(11),delegated_puzzle_hash:h(12)});
    await evm.signLaunchCeremony(enroll as any,binding,1);
    await evm.signLaunchAction(resume as any,binding);
    await evm.signFounderAllocation(recipient,a,r);
    await evm.signTypedData(login() as any);
    await evm.signAuthorityV3ChiaAction(spend as any,{coinId:h(11),delegatedPuzzleHash:h(12),compressedPubkey:publicPeer.signingKey.compressedPublicKey});
    expect(capture.map(q=>JSON.parse(q.request.params[1]).primaryType)).toEqual([enroll.primaryType,resume.primaryType,recipient.primaryType,'SolslotAdminLogin',spend.primaryType]);
    expect(capture.every(q=>q.chainId===chain&&q.topic===s.topic&&q.expiry===300&&q.request.method===method&&q.request.params[0].toLowerCase()===addr.toLowerCase())).toBeTrue();
  });
  for(const mode of ['valid','dead','expired','changed-account','other-topic','signed-out','no-marker'])it('handles a reopened desk with '+mode+' pairing',async()=>{
    peer.session.getAll=()=>[s];
    peer.ping=jasmine.createSpy().and.resolveTo();
    if(mode!=='no-marker')await svc.connect();
    if(mode==='signed-out')svc.reset();
    if(mode==='dead')peer.ping.and.rejectWith(Error('offline'));
    if(mode==='expired'||mode==='changed-account'||mode==='other-topic'){
      const stale=structuredClone(s);
      if(mode==='expired')stale.expiry=1;
      if(mode==='changed-account')stale.namespaces.eip155.accounts=[chain+':'+other.address];
      if(mode==='other-topic')stale.topic='another-session';
      peer.session.getAll=()=>[stale];
    }
    // Reload recreates the service while keeping the tab's previously approved transport.
    const next=new MainnetBaseWalletConnect();spyOn<any>(next,'createClient').and.resolveTo(peer);
    peer.connect.calls.reset();
    const provider=await next.connect();
    expect(peer.connect.calls.count()).toBe(mode==='valid'?0:1);
    expect(peer.ping.calls.count()).toBe(mode==='valid'||mode==='dead'?1:0);
    expect(await provider.request({method:'eth_accounts'})).toEqual([addr]);
    expect(capture).toEqual([]);expect(next.uri()).toBe('');
    next.reset();
  });
  it('cancels a reconnect check without opening a replacement QR',async()=>{
    peer.session.getAll=()=>[s];await svc.connect();
    let started!:()=>void;const pingStarted=new Promise<void>(yes=>started=yes);
    peer.ping=()=>{started();return new Promise(()=>{});};
    const next=new MainnetBaseWalletConnect();spyOn<any>(next,'createClient').and.resolveTo(peer);
    peer.connect.calls.reset();const run=next.connect();await pingStarted;next.reset();
    await expectAsync(run).toBeRejected();expect(peer.connect).not.toHaveBeenCalled();expect(capture).toEqual([]);
  });
  for(const mode of ['missing-v4','wrong-chain','two-accounts','expired','staging'])it('refuses '+mode+' before requesting a signature',async()=>{
    const ns=s.namespaces.eip155;
    if(mode==='missing-v4')ns.methods=['eth_signTypedData'];if(mode==='wrong-chain')ns.chains=['eip155:1'];
    if(mode==='two-accounts')ns.accounts.push(chain+':'+other.address);if(mode==='expired')s.expiry=1;if(mode==='staging')config.chiaNetwork='testnet11';
    await expectAsync(svc.connect()).toBeRejected();expect(capture).toEqual([]);expect(svc.uri()).toBe('');expect(svc.qr()).toBe('');
  });
  for(const event of ['session_update','session_expire','session_delete','chainChanged','accountsChanged'])it('rejects late signatures after '+event,async()=>{
    const p=await svc.connect();await evm.connectMainnetPairedProvider(p);
    let started!:()=>void,release!:()=>void;const sent=new Promise<void>(r=>started=r),hold=new Promise<void>(r=>release=r),orig=reply;reply=async params=>{started();await hold;return orig(params);};
    const t=login(),pending=p.request({method,params:[addr,JSON.stringify(t)]});await sent;
    if(event==='session_update'){listeners[event]({topic:s.topic,params:{namespaces:{eip155:{...s.namespaces.eip155,accounts:[chain+':'+other.address]}}}});}
    else if(event.startsWith('session_'))listeners[event]({topic:s.topic});
    else listeners['session_event']({topic:s.topic,params:{event:{name:event,data:event==='chainChanged'?'0x1':[other.address]}}});
    release();await expectAsync(pending).toBeRejected();expect(evm.address()).toBeNull();expect(capture.length).toBe(1);
  });
  it('shows only local pairing data and cancels before approval without retaining a late session',async()=>{
    let release!:()=>void;approval=()=>new Promise(r=>release=()=>r(s));const pending=svc.connect();
    for(let i=0;i<100&&!svc.qr();i++)await new Promise(r=>setTimeout(r,10));
    expect(svc.qr().startsWith('data:image/png;base64,')).toBeTrue();expect(svc.uri()).toContain('wc:');svc.reset();release();
    await expectAsync(pending).toBeRejected();expect(svc.uri()).toBe('');expect(svc.qr()).toBe('');expect(peer.disconnect).toHaveBeenCalled();expect(capture).toEqual([]);
    approval=async()=>s;expect(await (await svc.connect()).request({method:'eth_chainId'})).toBe('0x2105');
  });
  it('never forwards arbitrary methods, unapproved domains or signing for a second account',async()=>{
    const p=await svc.connect(),t=login();for(const m of ['eth_sendTransaction','eth_sign','eth_signTypedData','personal_sign','wallet_switchEthereumChain'])await expectAsync(p.request({method:m})).toBeRejected();
    await expectAsync(p.request({method,params:[other.address,JSON.stringify(t)]})).toBeRejected();
    await expectAsync(p.request({method,params:[addr,JSON.stringify({...t,domain:{...t.domain,chainId:1}})]})).toBeRejected();
    expect(capture).toEqual([]);
  });
  for(const mode of ['rejected','wrong-signer','no-v4'])it('stops without fallback on '+mode,async()=>{
    const p=await svc.connect(),t=login();reply=async params=>{if(mode==='wrong-signer'){const q=JSON.parse(params[1]);delete q.types.EIP712Domain;return other.signTypedData(q.domain,q.types,q.message);}throw Object.assign(Error('Wallet declined'),{code:mode==='rejected'?4001:-32601});};
    await expectAsync(p.request({method,params:[addr,JSON.stringify(t)]})).toBeRejected();expect(capture.map(c=>c.request.method)).toEqual([method]);expect(()=>svc.assertAccount(addr)).toThrow();
  });
});
