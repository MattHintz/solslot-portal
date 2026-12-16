import {Injectable,OnDestroy,signal} from '@angular/core';
import {sha256,toUtf8Bytes} from 'ethers';
import type SignClient from '@walletconnect/sign-client';
import {privatePairingQr} from './app/utils/private-pairing-qr';
import {environment} from './environments/environment';
import {verifyBls} from './app/services/native-founder-wallet.service';
import type {checkedFee} from './committee-fee';

type Session=Awaited<ReturnType<Awaited<ReturnType<SignClient['connect']>>['approval']>>;
export class CommitteeError extends Error {}
export function requireReview(ok: unknown):asserts ok {
  if(!ok)throw new CommitteeError('The account or review changed. Check the saved vote before continuing.');
}
export function votedAccount(s:Session,chain:string,method:string){
  const ns=s.namespaces[chain]??s.namespaces[chain.split(':')[0]];
  const accounts=ns?.accounts.filter(v=>v.startsWith(chain+':'));
  requireReview(s.expiry>Date.now()/1000 && ns?.methods.includes(method) && (!ns.chains?.length || ns.chains.includes(chain)) &&
    Object.keys(s.namespaces).length===1 && ns.accounts.length===1 && accounts?.length===1 && accounts[0].split(':').length===3);
  return accounts[0].split(':')[2];
}

// This pairing is deliberately separate from administrator authentication on Base.
// Keep the WalletConnect session in memory and remove it on completion or cancellation.
@Injectable()
export class CommitteeSigning implements OnDestroy {
  readonly qr=signal('');readonly link=signal('');readonly status=signal('');
  private controller?:AbortController;
  private client?:Promise<SignClient>;
  private async create(){
    const {default:Client}=await import('@walletconnect/sign-client');
    const store=new Map<string,any>();
    return Client.init({projectId:environment.walletConnectProjectId,logger:'silent',telemetryEnabled:false,
      storage:{getKeys:async()=>[...store.keys()],getEntries:async()=>[...store.entries()] as any,
        getItem:async k=>store.get(k),setItem:async(k,v)=>{store.set(k,v);},removeItem:async k=>{store.delete(k);}},
      metadata:{name:'Solslot Committee',description:'Sign one reviewed holder action',url:location.origin,icons:[location.origin+'/favicon.ico']}});
  }
  ngOnDestroy(){this.cancel();}
  cancel(){this.controller?.abort();this.clear();}
  private clear(){this.qr.set('');this.link.set('');this.status.set('');}
  async copy(){try{await navigator.clipboard.writeText(this.link());}catch{this.status.set('Scan the QR code with your wallet.');}}
  async sage(fee:ReturnType<typeof checkedFee>,key:string,accountDigest:string,verify:()=>Promise<void>){
    const chain='chia:mainnet', method='chip0002_signCoinSpends', params={coinSpends:[fee.spend],partialSign:false};
    requireReview(!this.controller && environment.chiaNetwork==='mainnet' && environment.walletConnectProjectId);
    const ctl=this.controller=new AbortController();
    const canceled=new Promise<never>((_,reject)=>ctl.signal.addEventListener('abort',()=>reject(new CommitteeError('Wallet review ended. Check the saved status before retrying.')),{once:true}));
    const time=window.setTimeout(()=>ctl.abort(),300000);
    const wait=<T>(v:Promise<T>)=>Promise.race([v,canceled]);
    let current:Session|undefined, client:SignClient|undefined;

    const change=(ev:{topic:string})=>{if(ev.topic===current?.topic)ctl.abort();};
    const release=(topic:string)=>void client?.disconnect({topic,reason:{code:6000,message:'Review ended'}}).catch(()=>{});
    try{
      this.status.set('Checking your saved review…');
      await wait(verify());
      client=await wait(this.client??=this.create());
      const proposal=await wait(client.connect({requiredNamespaces:{chia:{chains:[chain],methods:[method],events:[]}}}));
      const uri=proposal.uri;
      requireReview(uri?.startsWith('wc:') && uri.length<=2048);
      const approved=proposal.approval().then(s=>{if(ctl.signal.aborted)release(s.topic);return s;});
      this.link.set(uri!);this.status.set('Scan with Sage on Chia Mainnet using the wallet that owns the fee coin.');
      void privatePairingQr(uri!).then(q=>{if(!ctl.signal.aborted&&this.link()===uri)this.qr.set(q);}).catch(()=>{});
      current=await wait(approved);
      this.clear();
      for(const name of ['session_event','session_delete','session_update','session_expire'] as const)client.on(name,change);
      const account=votedAccount(current,chain,method);
      requireReview(sha256(toUtf8Bytes(chain+':'+account))===accountDigest);
      const guard=()=>requireReview(!ctl.signal.aborted && votedAccount(client!.session.get(current!.topic),chain,method)===account);
      this.status.set('Checking current inputs…');
      guard();await wait(verify());guard();
      this.status.set('Review this single network fee in Sage.');
      const reply=await wait(client.request<any>({topic:current.topic,chainId:chain,request:{method,params},expiry:300}));
      guard();await wait(verify());guard();
      const signature=typeof reply==='string'?reply:reply?.data;
      requireReview(typeof signature==='string' && /^(0x)?[A-Fa-f0-9]{192}$/.test(signature));
      const result='0x'+signature.replace(/^0x/,'').toLowerCase();
      verifyBls(key,fee.message,result);
      return result;
    }finally{
      window.clearTimeout(time);
      if(client && current){
        for(const name of ['session_event','session_delete','session_update','session_expire'] as const)client.off(name,change);
        release(current.topic);
      }
      this.controller=undefined;this.clear();
    }
  }
}
