import {GenerationSgtContext,GenerationSgtRequest,inspectGenerationSgt,snapshotGenerationReview} from '../utils/generation-sgt-review';
import {deploymentGeneration} from '../utils/deployment-generation';
import {DeskPairing} from './desk-pairing';
import {privatePairingQr} from '../utils/private-pairing-qr';
import {Injectable,signal} from '@angular/core';
import {getAddress,id,verifyTypedData} from 'ethers';
import type SignClient from '@walletconnect/sign-client';
import type {InjectedEthereum} from './browser-wallets';
import {environment} from '../../environments/environment';
import {CHIA_MAINNET_GENESIS} from '../utils/mainnet-founder-enrollment';

const chain='eip155:8453',ethereum='eip155:1',method='eth_signTypedData_v4';
type Session=Awaited<ReturnType<Awaited<ReturnType<SignClient['connect']>>['approval']>>;
type EventFn=(...args:unknown[])=>void;
export class DeskError extends Error {}
function rejected(error:unknown){
  return [4001,5000,5001,'ACTION_REJECTED'].includes((error as {code?:number|string})?.code??'');
}
function safeError(error:unknown){
  if(error instanceof DeskError)return error;
  const code=(error as {code?:number})?.code;
  if(code===4001||code===5000||code===5001)return new DeskError('You declined the wallet request. No approval was submitted.');
  if(code===5100||code===5101||code===4200||code===-32601)return new DeskError('This wallet cannot sign readable typed messages on Base mainnet. Choose another compatible app for the enrolled account.');
  return new DeskError('The Base wallet did not complete the request. Reopen your saved review and pair again.');
}
const changed=()=>new DeskError('The Base wallet connection changed or expired. Pair again and reopen the review.');
const clock=()=>Math.floor(Date.now()/1000);
function requireMainnet(){
  if(environment.chiaNetwork!=='mainnet'||environment.eip712ChainId!==8453||!environment.walletConnectProjectId)
    throw new DeskError('Base mainnet pairing is unavailable for this desk.');
}
function accountOf(s:Session,ns=s.namespaces):string{
  if(!s.topic||!Number.isSafeInteger(s.expiry)||s.expiry<=clock())throw changed();
  const entries=Object.entries(ns).filter(([name])=>name==='eip155'||name===chain);
  if(entries.length!==1)throw changed();
  const n=entries[0][1];
  if(!n?.methods.includes(method)||!!n.chains?.length&&!n.chains.includes(chain))throw new DeskError('Choose a wallet that supports Base mainnet and typed-data v4 signatures.');
  const a=n.accounts.filter(x=>x.startsWith(chain+':'));
  if(a.length!==1 || !/^eip155:8453:0x[0-9a-fA-F]{40}$/.test(a[0]))throw new DeskError('Select one administrator account on Base mainnet, then pair again.');
  const addr=getAddress(a[0].split(':')[2]);if(/^0x0+$/i.test(addr))throw changed();return addr;
}
// Base access does not imply Ethereum access. Only the same single owner may use both.
function permitsEthereum(s:Session,owner:string,ns=s.namespaces){
  const choices=Object.entries(ns).filter(([name])=>name==='eip155'||name===ethereum);
  if(choices.length!==1)return false;
  const n=choices[0][1];
  const accounts=n.accounts.filter(a=>a.startsWith(ethereum+':'));
  return !!n.methods?.includes(method) && (!n.chains?.length || n.chains.includes(ethereum)) &&
    accounts.length===1 && accounts[0].toLowerCase()===ethereum+':'+owner.toLowerCase();
}
function timebound<T>(work:Promise<T>,abort:AbortSignal,ms:number):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const clean=()=>{clearTimeout(timer);abort.removeEventListener('abort',stop);};
    const stop=()=>{clean();reject(changed());};
    const timer=setTimeout(()=>{clean();reject(new DeskError('The wallet didn’t respond in time. Open your wallet and try again.'));},ms);
    abort.addEventListener('abort',stop,{once:true});
    work.then(v=>{clean();resolve(v);},err=>{clean();reject(err);});
    if(abort.aborted)stop();
  });
}
// These are the five messages the two mainnet screens independently reconstruct before signing.
function readablePayload(json:unknown){
  if(typeof json!=='string'||json.length>16384)throw changed();
  const t=JSON.parse(json),d=t?.domain||{},type=t?.primaryType;
  const protocol=['SolslotMainnetFounderEnrollment','SolslotAdminLogin'].includes(type)
    && Number(d.chainId)===8453 && d.name==='Solslot Protocol'&&d.version==='2';
  const resume=type==='SolslotLaunchResume'&&Number(d.chainId)===8453&&d.name==='Solslot Alpha Launch'&&d.version==='21'&&d.salt===environment.founderEnrollment.ceremony;
  const recipient=type==='SolslotSGTRecipient'&&d.chainId===undefined&&d.name==='Solslot SGT recipient'&&d.version==='1'
    &&d.salt===environment.founderEnrollment.ceremony&&t.message?.network==='mainnet';
  const spend=type==='ChiaCoinSpend'&&d.chainId===undefined&&d.name==='Chia Coin Spend'&&d.version==='1'&&d.salt===CHIA_MAINNET_GENESIS;
  if(!(protocol||resume||recipient||spend)||!t.types?.[type]||!t.message)throw new DeskError('This message does not match a reviewed mainnet action.');
  return t;
}

@Injectable({providedIn:'root'})
export class MainnetBaseWalletConnect {
  readonly uri=signal('');readonly qr=signal('');readonly status=signal('');
  private client?:SignClient;private initializing?:Promise<SignClient>;private session?:Session;private selected='';
  private provider?:InjectedEthereum;private epoch=new AbortController();private onDisconnect=new Set<EventFn>();private busy=false;
  readonly authorizing=signal(false);
  readonly accessQr=signal('');
  readonly accessUri=signal('');
  private access?:AbortController;
  private reviewing=false;
  private readonly deskLost=new Set<()=>void>();
  onDeskLost(fn:()=>void){this.deskLost.add(fn);return ()=>this.deskLost.delete(fn);}
  private revoked(){
    const desk=this.deskSession;
    this.reset();
    if(desk)for(const fn of this.deskLost)fn();
  }
  readonly deskPairing=new DeskPairing('base');
  private deskSession=false;
  rememberDesk(trust:boolean){
    return this.deskSession && this.deskPairing.save(this.guard(this.epoch.signal),this.selected,trust);
  }
  private async resumeDesk(cl:SignClient,e:AbortSignal){
    const hint=this.deskPairing.saved();
    if(!hint)return;
    this.status.set('Checking your saved Base connection…');
    try{
      const matches=cl.session.getAll().filter(s=>this.deskPairing.matches(hint,s));
      if(matches.length!==1)throw changed();
      const {topic}=matches[0];
      await timebound(cl.ping({topic}),e,6500);
      const s=cl.session.get(topic);
      if(e.aborted||s.topic!==topic||!this.deskPairing.verifies(hint,s,accountOf(s)))throw changed();
      return s;
    }catch{
      throw new DeskError('Could not verify your saved connection. Open your wallet and try again, or use a new pairing link.');
    }
  }
  private async createClient():Promise<SignClient>{
    const {default:Client}=await import('@walletconnect/sign-client');
    return Client.init({projectId:environment.walletConnectProjectId,logger:'silent',metadata:{name:'Solslot administrator',description:'Base administrator sign-in and reviewed Ethereum Mainnet holder messages',url:'https://solslot.com',icons:['https://solslot.com/favicon.ico']}});
  }
  private async transport():Promise<SignClient>{
    if(!this.initializing)this.initializing=(async()=>{
      const cl=await this.createClient();
      const deleted=({topic}:{topic:string})=>{if(topic===this.session?.topic)this.revoked();};
      cl.on('session_delete',deleted);
      cl.on('session_expire',deleted);
      cl.on('session_update',({topic,params})=>{
        if(topic!==this.session?.topic)return;
        try{
          const live=cl.session.get(topic);
          if(!this.session || live.topic!==topic || accountOf(live)!==this.selected ||
              accountOf(live,params.namespaces)!==this.selected ||
              (this.reviewing && (!permitsEthereum(live,this.selected) ||
                !permitsEthereum(live,this.selected,params.namespaces))))throw changed();
          if(this.deskSession)this.deskPairing.updateSession(this.session,live,this.selected);
          this.session=live;
        }catch{this.revoked();}
      });
      cl.on('session_event',({topic,params})=>{
        if(topic!==this.session?.topic)return;
        const {name,data}=params.event;
        if(name==='chainChanged'){
          if(data===chain||Number(data)===8453)return;
          if(this.deskSession && (data===ethereum||Number(data)===1) && this.holderAccess(this.selected)==='ready')return;
          this.revoked();
        }
        if(name==='accountsChanged' && (!Array.isArray(data) || data.length!==1 ||
           String(data[0]).toLowerCase()!==this.selected.toLowerCase()))this.revoked();
      });
      return this.client=cl;
    })().catch(e=>{this.initializing=undefined;throw e;});return this.initializing;
  }
  private guard(e:AbortSignal){
    requireMainnet();
    if(e.aborted||this.epoch.signal!==e||!this.client||!this.session||!this.selected)throw changed();
    let current;try{current=this.client.session.get(this.session.topic);}catch{throw changed();}
    if(current.topic!==this.session.topic||accountOf(current)!==this.selected)throw changed();
    return current;
  }
  assertAccount(address:string){this.guard(this.epoch.signal);if(getAddress(address)!==this.selected)throw changed();}
  private release(topic:string){void this.client?.disconnect({topic,reason:{code:6000,message:'Administrator session ended'}}).catch(()=>{});}
  reset(leavingPage=false){
    this.cancelAccess();
    const hint=leavingPage && this.deskSession && this.deskPairing.saved();
    const retained=hint && this.session && this.deskPairing.verifies(hint,this.session,this.selected);
    if(!retained && this.deskSession && this.session)this.deskPairing.forgetSession(this.session);
    this.deskSession=false;
    this.remember();const topic=this.session?.topic;this.session=undefined;this.epoch.abort();this.epoch=new AbortController();
    this.selected='';this.provider=undefined;this.busy=false;this.uri.set('');this.qr.set('');this.status.set('');
    for(const f of [...this.onDisconnect])f();this.onDisconnect.clear();if(topic && !retained)this.release(topic);
  }
  // Remember only a digest for the session chosen on this tab and launch.
  // A remembered transport never replaces the desk's signed login challenge.
  private get markerKey(){return 'solslot.founders.base.session.'+environment.founderEnrollment.ceremony;}
  hasSavedPairing(){try{return !!sessionStorage.getItem(this.markerKey);}catch{return false;}}
  private sessionDigest(s:Session){return id(JSON.stringify([s.topic,accountOf(s),chain,environment.founderEnrollment.release]));}
  private remember(s?:Session){try{if(s)sessionStorage.setItem(this.markerKey,this.sessionDigest(s));else sessionStorage.removeItem(this.markerKey);}catch{}}
  private async resume(cl:SignClient,e:AbortSignal):Promise<Session|undefined>{
    try{
      const mark=sessionStorage.getItem(this.markerKey);if(!mark)return;
      const matches=cl.session.getAll().filter(s=>{try{return this.sessionDigest(s)===mark;}catch{return false;}});
      if(matches.length!==1)throw changed();
      const {topic}=matches[0];
      this.status.set('Checking the Base wallet you paired in this tab…');
      await timebound(cl.ping({topic}),e,4500);
      const live=cl.session.get(topic);
      if(e.aborted||live.topic!==topic||this.sessionDigest(live)!==mark)throw changed();
      return live;
    }catch{if(!e.aborted)this.remember();return;}
  }
  holderAccess(owner:string):'ready'|'permission'|'disconnected'{
    try{
      if(!this.deskSession)return 'disconnected';
      this.assertAccount(owner);
      return permitsEthereum(this.guard(this.epoch.signal),owner)?'ready':'permission';
    }catch{return 'disconnected';}
  }
  cancelAccess(){
    this.access?.abort();this.access=undefined;this.authorizing.set(false);this.accessUri.set('');this.accessQr.set('');
  }
  // Negotiate the second chain separately for an existing Base-only session.
  // Matching both accounts is mandatory. No signature is requested here.
  async enableEthereum(owner:string, freshLink=false){
    if(this.busy||this.access||this.reviewing||this.holderAccess(owner)!=='permission')throw changed();
    const epoch=this.epoch.signal,base=this.guard(epoch),cl=this.client!;
    const request=this.access=new AbortController(),signal=request.signal;
    const trusted=this.deskPairing.trusted();
    let next:Session|undefined;
    this.authorizing.set(true);
    try{
      const proposal=await timebound(cl.connect({
        ...(!freshLink && base.pairingTopic?{pairingTopic:base.pairingTopic}:{}),
        requiredNamespaces:{eip155:{chains:[chain,ethereum],methods:[method],events:['chainChanged','accountsChanged']}}
      }),signal,20000);
      if(proposal.uri && !signal.aborted){
        const uri=proposal.uri;
        if(!uri.startsWith('wc:')||uri.length>2048)throw changed();
        this.accessUri.set(uri);
        void privatePairingQr(uri).then(png=>{if(!signal.aborted && this.accessUri()===uri)this.accessQr.set(png);}).catch(()=>{});
      }
      const pending=proposal.approval().then(s=>{
        if(signal.aborted){if(s.topic!==base.topic)this.release(s.topic);throw changed();}
        return s;
      });
      next=await timebound(pending,signal,125000);
      const current=cl.session.get(next.topic);
      if(signal.aborted || next.topic===base.topic || this.guard(epoch).topic!==base.topic || current.topic!==next.topic)throw changed();
      if(accountOf(next)!==this.selected || accountOf(current)!==this.selected ||
         !permitsEthereum(next,this.selected)||!permitsEthereum(current,this.selected))
        throw new DeskError('Select the same enrolled account on Base and Ethereum Mainnet. Your previous connection is unchanged.');
      this.session=current;
      const saved=this.rememberDesk(trusted);
      next=undefined;
      return saved;
    }catch(error){
      if(next && next.topic!==base.topic && next.topic!==this.session?.topic)this.release(next.topic);
      if(signal.aborted||rejected(error))throw new DeskError('Connection request canceled. Your saved review is unchanged.');
      if(error instanceof DeskError)throw error;
      throw new DeskError('Could not add Ethereum to this connection. Use a new WalletConnect link for the same account.');
    }finally{if(this.access===request)this.cancelAccess();}
  }
  // The Base provider remains Base-only. Rebuild the exact reviewed LOCK, never accept arbitrary typed data.
  async signHolderLock(owner:string,raw:GenerationSgtRequest,context:GenerationSgtContext,recheck:()=>Promise<void>){
    if(this.busy||this.access||this.reviewing||this.holderAccess(owner)!=='ready')throw changed();
    raw=snapshotGenerationReview(raw);context=snapshotGenerationReview(context);
    const epoch=this.epoch.signal,cl=this.client!,topic=this.guard(epoch).topic,addr=this.selected,generation=deploymentGeneration();
    const validate=()=>{
      if(this.guard(epoch).topic!==topic || generation!==deploymentGeneration() || this.holderAccess(addr)!=='ready' ||
          raw.action!=='LOCK'||context.owner.authType!==3||context.owner.address!==addr.toLowerCase())throw changed();
      const typed=inspectGenerationSgt(raw,context,undefined,'mainnet').vaultTypedData;
      if(!typed||typed.primaryType!=='SolslotVaultSpend'||typed.domain.name!=='Solslot Vault'||
          typed.domain.version!=='2'||typed.domain.chainId!==1)throw changed();
      return typed;
    };
    this.reviewing=true;
    try{
      validate();await recheck();const t=validate();
      const signature=await timebound(cl.request<string>({topic,chainId:ethereum,
        request:{method,params:[addr,JSON.stringify(t)]},expiry:300}),epoch,115000);
      validate();await recheck();validate();
      const {EIP712Domain:_,...types}=t.types;
      if(!/^0x[0-9a-f]{130}$/i.test(signature)||getAddress(verifyTypedData(t.domain,types,t.message,signature))!==addr)throw changed();
      return signature;
    }catch(error){
      if(rejected(error))throw new DeskError('You declined the lock. Your review is saved. No signature was submitted.');
      throw error;
    }finally{this.reviewing=false;}
  }
  async connect(desk=false,fresh=false):Promise<InjectedEthereum>{
    requireMainnet();
    if(fresh && (!desk||this.busy))throw changed();
    if(this.provider && (desk!==this.deskSession || fresh))this.reset(true);
    if(this.provider){try{this.guard(this.epoch.signal);return this.provider;}catch{this.reset();}}
    if(this.busy)throw new DeskError('Finish the current wallet request or cancel pairing first.');
    this.busy=true;this.deskSession=desk;const e=this.epoch.signal;this.status.set('Preparing a private Base WalletConnect link…');
    try{
      const cl=await timebound(this.transport(),e,20_000);if(e.aborted)throw changed();
      let s=desk?(fresh?undefined:await this.resumeDesk(cl,e)):await this.resume(cl,e);
      if(e.aborted)throw changed();
      if(!s){
        const proposal=await timebound(cl.connect({
          ...(desk?{optionalNamespaces:{eip155:{chains:[ethereum],methods:[method],events:['chainChanged','accountsChanged']}}}:{}),
          requiredNamespaces:{eip155:{chains:[chain],methods:[method],events:['chainChanged','accountsChanged']}}}),e,20_000);
        if(e.aborted||!proposal.uri?.startsWith('wc:')||proposal.uri.length>2048)throw changed();
        this.uri.set(proposal.uri);this.status.set('Scan the QR in your wallet, or copy the private link. Select your enrolled Base account.');
        const qrUri=proposal.uri;
        void privatePairingQr(qrUri).then(png=>{if(!e.aborted&&this.uri()===qrUri)this.qr.set(png);}).catch(()=>{});
        const pending=proposal.approval().then(s=>{if(e.aborted){this.release(s.topic);throw changed();}this.session=s;return s;});
        s=await timebound(pending,e,125_000);
      }
      this.session=s;this.selected=accountOf(s);this.guard(e);if(!desk)this.remember(s);
      this.status.set('Base wallet connected. Review the readable message when requested.');
      const provider:InjectedEthereum={
        on:(event,f)=>{if(event==='disconnect'&&!e.aborted)this.onDisconnect.add(f);},
        removeListener:(event,f)=>{if(event==='disconnect')this.onDisconnect.delete(f);},
        request:async({method:m,params=[]})=>{
          const current=this.guard(e);
          if(m==='eth_accounts'||m==='eth_requestAccounts')return [this.selected];
          if(m==='eth_chainId')return '0x2105';
          if(m!==method||!Array.isArray(params)||params.length!==2||String(params[0]).toLowerCase()!==this.selected.toLowerCase())throw new DeskError('This connection can only sign reviewed Base typed data.');
          const t=readablePayload(params[1]),addr=this.selected;
          this.status.set('Review the typed message in your wallet. A hardware wallet may also ask for confirmation on the device.');
          let signature;
          try{
            signature=await timebound(cl.request<string>({topic:current.topic,chainId:chain,request:{method,params},expiry:300}),e,115_000);
            this.assertAccount(addr);this.guard(e);
            const {EIP712Domain:_,...types}=t.types;
            if(!/^0x[0-9a-f]{130}$/i.test(signature)||getAddress(verifyTypedData(t.domain,types,t.message,signature))!==addr)throw changed();
            return signature;
          }catch(error){
            // Declining a single request is not a session deletion.
            if(this.epoch.signal===e && !(this.deskSession && rejected(error)))this.revoked();
            throw safeError(error);
          }
          finally{if(!e.aborted)this.status.set('');}
        }
      };return this.provider=provider;
    }catch(error){
      if(this.epoch.signal===e)this.reset();
      throw safeError(error);
    }
    finally{if(!e.aborted){this.busy=false;this.uri.set('');this.qr.set('');}}
  }
}
