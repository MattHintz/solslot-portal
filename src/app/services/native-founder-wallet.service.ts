import {DeskPairing} from './desk-pairing';
import {privatePairingQr} from '../utils/private-pairing-qr';
import { Injectable, signal } from '@angular/core';
import { concat, getBytes, hexlify, sha256, toUtf8Bytes } from 'ethers';
import {AugSchemeMPL,JacobianPoint} from 'chia-bls';
import type SignClient from '@walletconnect/sign-client';
import { MAINNET_AD } from '../utils/generation-consent-review';
import { executeGenerationSgtBls, GenerationSgtRequest, GenerationSgtContext } from '../utils/generation-sgt-review';
import { initializeVerifiedChiaRuntime, verifiedChiaRuntime } from '../utils/verified-chia-runtime';
import { environment } from '../../environments/environment';

export type NativeWalletApp = 'sage' | 'reference';
export type FounderPurpose = 'enroll' | 'founder-sign-in' | 'receive-founding-sgt' | 'admin-sign-in';
export interface NativeMessage {
  signerType: 'chia_bls'; wallet: string; message: string; messageHex: string; typedData: null;
}
export interface FounderMessageScope {
  wallet:string; generation:string; release:string; purpose:FounderPurpose;
  slot?:number; nonce?:string; expiresAt?:number; preparation?:string;
  allocation?: {preparationManifest:string; administratorSlot:number; receivingVault:string; recipientPuzzle:string; amountSGT:number};
}
export const mainnetDigest=(v:unknown):v is string=>typeof v==='string' && /^0x[0-9a-f]{64}$/.test(v) && !/^0x0+$/.test(v);
export const nativeWalletId=(v:unknown):v is `chia_bls:0x${string}`=>typeof v==='string' && /^chia_bls:0x[0-9a-f]{96}$/.test(v);
const abort=():never=>{throw new Error('This request no longer matches your mainnet review. Reopen it before signing.');};
const canonical=(v:unknown):string=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v && typeof v==='object'
  ? '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v);
const sameKeys=(v:object, fields:string[])=>JSON.stringify(Object.keys(v).sort())===JSON.stringify(fields.sort());

/** Compare the actual UTF-8 wallet payload to the action the holder opened. */
export function reviewedFounderMessage(value:unknown, scope:FounderMessageScope, now=Math.floor(Date.now()/1000)):NativeMessage {
  const v=value as NativeMessage;
  if (!v || v.signerType!=='chia_bls' || v.typedData!==null || !nativeWalletId(scope.wallet) || v.wallet!==scope.wallet ||
      !mainnetDigest(scope.generation) || !mainnetDigest(scope.release) || typeof v.message!=='string' || v.message.length>4096 ||
      hexlify(toUtf8Bytes(v.message))!==v.messageHex) return abort();
  const [header,text,...extra]=v.message.split('\n');
  if(extra.length || header!=='Solslot administrator | Chia mainnet | '+scope.purpose) return abort();
  const b=JSON.parse(text);
  if (!b || canonical(b)!==text || !sameKeys(b,['protocol','schema','purpose','origin','network','slot','generation','commitment','signer','details']) ||
      b.protocol!=='Solslot' || b.schema!==1 || b.purpose!==scope.purpose || b.origin!=='https://solslot.com' || b.network!=='mainnet' ||
      ![1,2,3].includes(b.slot) || (scope.slot!==undefined && b.slot!==scope.slot) || b.generation!==scope.generation ||
      b.signer!==scope.wallet || !b.details || typeof b.details!=='object') return abort();
  const d=b.details;
  if (scope.purpose==='receive-founding-sgt') {
    const a=scope.allocation;
    if (!a || !sameKeys(d,['preparationManifest','network','administratorSlot','identityAuthority','recipientVault','recipientPuzzle','amount']) ||
      !mainnetDigest(a.preparationManifest) || !mainnetDigest(a.receivingVault) || !mainnetDigest(a.recipientPuzzle) ||
      !mainnetDigest(d.identityAuthority) || d.identityAuthority===a.receivingVault || b.commitment!==a.preparationManifest || d.preparationManifest!==a.preparationManifest ||
      d.network!=='mainnet'|| d.administratorSlot!==a.administratorSlot || b.slot!==a.administratorSlot ||
      d.recipientVault!==a.receivingVault || d.recipientPuzzle!==a.recipientPuzzle || d.amount!==10000 || a.amountSGT!==10000) return abort();
  } else if(scope.purpose==='admin-sign-in'){
    if(!sameKeys(d,['preparationManifest','nonce','issuedAt','expiresAt']) || !mainnetDigest(scope.preparation) || d.preparationManifest!==scope.preparation ||
      !mainnetDigest(d.nonce)|| d.nonce!==scope.nonce || b.commitment!==scope.release || !Number.isSafeInteger(d.issuedAt) || d.issuedAt>now+15 ||
      !Number.isSafeInteger(d.expiresAt) || d.expiresAt!==scope.expiresAt || d.expiresAt<=now || d.expiresAt<=d.issuedAt || d.expiresAt-d.issuedAt>600)return abort();
  } else if (!sameKeys(d,scope.purpose==='enroll'?['ceremony','nonce','expiresAt','release']:['ceremony','nonce','expiresAt']) ||
    (scope.purpose==='enroll' && (typeof d.release!=='string' || !/^[a-zA-Z0-9_.-]{1,160}$/.test(d.release))) ||
    b.commitment!==scope.release || d.ceremony!==scope.generation || !mainnetDigest(d.nonce) || (scope.nonce && d.nonce!==scope.nonce) ||
    !Number.isSafeInteger(d.expiresAt) || d.expiresAt!==scope.expiresAt || d.expiresAt<=now) return abort();
  return v;
}

const CHAIN='chia:mainnet';
const signMethod=(app:NativeWalletApp)=>app==='sage'?'chip0002_signMessage':'chia_signMessageByAddress';
const addressMethod=(app:NativeWalletApp)=>app==='sage'?'chip0002_getPublicKeys':'chia_getCurrentAddress';
const addrOk=(a:unknown):a is string=>typeof a==='string' && /^xch1[02-9ac-hj-np-z]{58}$/.test(a);
type WsSession=Awaited<ReturnType<Awaited<ReturnType<SignClient['connect']>>['approval']>>;
export async function verifyChipMessage(publicKey:string,messageHex:string,signature:string) {
  if(!/^0x[0-9a-f]{96}$/.test(publicKey)||!/^0x[0-9a-f]{192}$/.test(signature)) return abort();
  const digest=sha256(concat(['0x02',sha256(concat(['0x01',toUtf8Bytes('Chia Signed Message')])),sha256(concat(['0x01',messageHex]))]));
  return verifyBls(publicKey,digest,signature);
}
export function verifyBls(publicKey:string,digest:string,signature:string) {
  if(!/^0x[0-9a-f]{96}$/.test(publicKey)||!/^0x[0-9a-f]{192}$/.test(signature))return abort();
  const pk=JacobianPoint.fromBytesG1(getBytes(publicKey)), sig=JacobianPoint.fromBytesG2(getBytes(signature));
  if(pk.isInfinity || sig.isInfinity || !pk.isValid() || !sig.isValid() || !AugSchemeMPL.verify(pk,getBytes(digest),sig))
    throw new Error('The Chia signature did not verify for the selected wallet and message.');
}
function timed<T>(p:Promise<T>,ms:number,signal:AbortSignal):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const stop=()=>{clean();reject(new Error('Chia wallet pairing cancelled. Choose your wallet to try again.'));};
    const clean=()=>{clearTimeout(id);signal.removeEventListener('abort',stop);};
    const id=setTimeout(()=>{clean();reject(new Error('The wallet request expired. Close the old wallet prompt and retry.'));},ms);
    signal.addEventListener('abort',stop,{once:true});
    p.then(v=>{clean();resolve(v);},e=>{clean();reject(e);});
    if(signal.aborted)stop();
  });
}
const hex=(s:unknown)=>typeof s==='string'?'0x'+s.replace(/^0x/i,'').toLowerCase():'';

@Injectable({providedIn:'root'})
export class NativeFounderWallet {
  readonly pairing=signal<string|null>(null);readonly qr=signal('');
  readonly stage=signal('');
  private client?:SignClient; private clientInit?:Promise<SignClient>;
  private pending=new AbortController();private session?:WsSession; private app?:NativeWalletApp; private revision=0; private binding=''; private address=''; private key=''; private pinnedAddress='';
  readonly deskPairing=new DeskPairing('sage');
  private deskSession=false;
  private readonly deskLost=new Set<()=>void>();
  onDeskLost(fn:()=>void){this.deskLost.add(fn);return ()=>this.deskLost.delete(fn);}
  private lost(topic:string){
    if(!this.deskSession||this.session?.topic!==topic)return;
    this.reset();
    for(const fn of this.deskLost)fn();
  }
  private supportsDesk(s:WsSession){
    const n=s.namespaces?.['chia'];
    return !!n && Object.keys(s.namespaces).length===1 && n.accounts?.length===1 &&
      /^chia:mainnet:[^:]+$/.test(n.accounts[0]) && (!n.chains || n.chains.length===1&&n.chains[0]===CHAIN) &&
      [addressMethod('sage'),signMethod('sage'),'chip0002_signCoinSpends'].every(m=>n.methods?.includes(m));
  }
  assertDeskWallet(wallet:string){
    if(!this.deskSession || !this.key || wallet!=='chia_bls:'+this.key || !this.supportsDesk(this.guard(this.revision)))return abort();
  }
  rememberDesk(trust:boolean){
    if(!this.deskSession||!this.key)return false;
    const s=this.guard(this.revision);
    return this.supportsDesk(s)&&this.deskPairing.save(s,this.key,trust);
  }
  private async resumeDesk(client:SignClient,rev:number){
    const hint=this.deskPairing.saved();
    if(!hint)return;
    this.stage.set('Checking your saved Sage connection…');
    try{
      const matches=client.session.getAll().filter(s=>this.deskPairing.matches(hint,s)&&this.supportsDesk(s));
      if(matches.length!==1) return abort();
      const {topic}=matches[0];
      await timed(client.ping({topic}),6500,this.pending.signal);
      if(rev!==this.revision)return abort();
      const s=client.session.get(topic);
      if(s.topic!==topic||!this.deskPairing.matches(hint,s)||!this.supportsDesk(s))return abort();
      this.session=s;this.binding=JSON.stringify(s.namespaces);
      const key=await this.currentAddress(rev);
      if(!this.deskPairing.verifies(hint,this.guard(rev),key))return abort();
      this.key=this.address=key;
      this.stage.set('Review the administrator message in Sage.');
      return 'chia_bls:'+key;
    }catch{
      if(rev!==this.revision)return abort();
      // Do not disconnect, sign with or silently replace a saved session on a failed probe.
      this.session=undefined;
      throw new Error('Could not verify your saved connection. Open Sage and try again, or use a new pairing link.');
    }
  }
  private async transport():Promise<SignClient> {
    if(!this.clientInit) this.clientInit=(async()=>{
      const {default:Client}=await import('@walletconnect/sign-client');
      const client=await Client.init({projectId:environment.walletConnectProjectId,logger:'silent',metadata:{
        name:'Solslot administrator',description:'Chia mainnet founder desk',url:'https://solslot.com',
        icons:['https://solslot.com/favicon.ico']}});
      client.on('session_delete',e=>this.lost(e.topic));
      client.on('session_expire',e=>this.lost(e.topic));
      client.on('session_update',e=>{if(JSON.stringify(e.params.namespaces)!==this.binding)this.lost(e.topic);});
      return this.client=client;
    })().catch(e=>{this.clientInit=undefined;throw e;});
    return this.clientInit;
  }
  private guard(revision:number) {
    if(revision!==this.revision || !this.client || !this.session || !this.app) return abort();
    const current=this.client.session.get(this.session.topic);
    const ns=current.namespaces['chia'];
    if(current.topic!==this.session.topic || !Number.isSafeInteger(current.expiry) || current.expiry<=Date.now()/1000 || !ns || JSON.stringify(current.namespaces)!==this.binding ||
      ns.accounts.length!==1 || !/^chia:mainnet:[^:]+$/.test(ns.accounts[0]) ||
      ![signMethod(this.app),addressMethod(this.app)].every(m=>ns.methods.includes(m))) return abort();
    return current;
  }
  private async rpc(rev:number,method:string,params:Record<string,unknown>,ms=90_000):Promise<any> {
    const s=this.guard(rev);
    const result=await timed(this.client!.request({topic:s.topic,chainId:CHAIN,request:{method,params}}),ms,this.pending.signal);
    this.guard(rev);return result;
  }
  private async currentAddress(rev:number):Promise<string>{
    if(this.app==='sage') {
      // Fixed unhardened derivation 0 survives receive-address rotation in Sage.
      const r=await this.rpc(rev,'chip0002_getPublicKeys',{offset:0,limit:1,hardened:false},15_000);
      const keys=Array.isArray(r)?r:r?.data??r?.publicKeys;
      const k=Array.isArray(keys)&&keys.length===1?hex(keys[0]):'';
      if(!nativeWalletId('chia_bls:'+k))return abort();
      return k;
    }
    if(this.pinnedAddress){this.guard(rev);return this.pinnedAddress;}
    const r=await this.rpc(rev,'chia_getCurrentAddress',{walletId:1},15_000);
    const a=r?.data?.address??r?.address??r?.data??r;
    if(!addrOk(a)) throw new Error('Select a Chia mainnet wallet, then pair again.');
    return a;
  }
  get referenceAddress(){return this.app==='reference'?this.address:'';}
  private async signed(rev:number,msg:string,address:string) {
    const sage=this.app==='sage';
    const r=await this.rpc(rev,signMethod(this.app!),sage?{message:msg,publicKey:address}:{message:msg.slice(2),address,is_hex:true});
    const p=r?.data??r, key=sage?address:hex(p?.pubkey??p?.publicKey??p?.public_key),sig=hex(typeof p==='string'?p:p?.signature);
    await verifyChipMessage(key,msg,sig);
    if(await this.currentAddress(rev)!==address) return abort();
    return {key,sig};
  }
  async connect(app:NativeWalletApp,referenceAddress='',spends=false,allowDeskResume=false,fresh=false):Promise<string>{
    if (environment.chiaNetwork!=='mainnet' || !environment.walletConnectProjectId) throw new Error('Mainnet wallet pairing is unavailable.');
    if(referenceAddress && (app!=='reference' || !addrOk(referenceAddress)))throw new Error('Enter the original Chia mainnet address for this administrator.');
    const desk=app==='sage'&&spends&&allowDeskResume;
    if(fresh && !desk)return abort();
    if(!fresh && this.app===app && this.deskSession===desk && this.key && this.pinnedAddress===referenceAddress && (!spends || this.session?.namespaces['chia']?.methods.includes('chip0002_signCoinSpends'))){const revision=this.revision;
      try{if(await this.currentAddress(revision)===this.address)return 'chia_bls:'+this.key;}catch{}
      if(revision!==this.revision)return abort();
      if(desk)throw new Error('The Sage wallet changed or is unavailable. Check your wallet or use a new pairing link.');
    }
    this.reset(true); const rev=this.revision; this.app=app;this.deskSession=desk;this.pinnedAddress=referenceAddress;this.stage.set('Preparing a Chia mainnet pairing link…');
    try{
      const client=await timed(this.transport(),15_000,this.pending.signal);if(rev!==this.revision)return abort();
      if(desk && !fresh){
        const restored=await this.resumeDesk(client,rev);
        if(rev!==this.revision)return abort();
        if(restored)return restored;
      }
      const methods=[addressMethod(app),signMethod(app),...(spends?['chip0002_signCoinSpends']:[])];
      const {uri,approval}=await timed(client.connect({requiredNamespaces:{chia:{chains:[CHAIN],methods,events:[]}}}),15_000,this.pending.signal);
      if(rev!==this.revision)return abort();
      if(!uri?.startsWith('wc:')||uri.length>2048)throw new Error('The wallet relay did not return a new pairing link. Try again.');
      this.pairing.set(uri);void privatePairingQr(uri).then(png=>{if(rev===this.revision&&this.pairing()===uri)this.qr.set(png);}).catch(()=>{});this.stage.set('Approve the connection in your Chia wallet.');
      const session=await timed(approval().then(s=>{if(rev!==this.revision){void client.disconnect({topic:s.topic,reason:{code:6000,message:'Pairing expired'}}).catch(()=>{});return abort();}return s;}),120_000,this.pending.signal);
      if(rev!==this.revision){void client.disconnect({topic:session.topic,reason:{code:6000,message:'Pairing cancelled'}}).catch(()=>{});return abort();}
      this.session=session;this.binding=JSON.stringify(session.namespaces);this.guard(rev);if(desk&&!this.supportsDesk(session))return abort();this.pairing.set(null);this.qr.set('');
      this.address=await this.currentAddress(rev);
      if(app==='sage'){this.key=this.address;this.stage.set('Review the administrator message in Sage.');return 'chia_bls:'+this.key;}
      this.stage.set('Sign the address check, then the administrator message. Both cost zero XCH.');
      // A fresh local challenge discovers the derived key that signs for this address, never the master fingerprint.
      const salt=hexlify(crypto.getRandomValues(new Uint8Array(32)));
      const msg=hexlify(toUtf8Bytes('Solslot Chia mainnet administrator address check\n'+this.address+'\n'+salt+'\nThis message identifies this wallet only.'));
      const {key}=await this.signed(rev,msg,this.address);this.key=key;this.stage.set('Review the administrator message in your wallet.');
      return 'chia_bls:'+key;
    }catch(e){if(rev===this.revision)this.reset();throw e;}
  }
  async sign(message:unknown,scope:FounderMessageScope):Promise<string>{
    const rev=this.revision, address=this.address;
    if(scope.wallet!=='chia_bls:'+this.key || !this.key || await this.currentAddress(rev)!==address)return abort();
    const m=reviewedFounderMessage(message,scope);this.stage.set('Review the administrator message in your Chia wallet.');
    try {const {key,sig}=await this.signed(rev,m.messageHex,address);
      if(key!==this.key || reviewedFounderMessage(message,scope).messageHex!==m.messageHex)return abort();
      return sig;
    }finally{this.stage.set('');}
  }
  async signIdentitySpend(wallet:string, spend:import('../utils/mainnet-identity-spend').VerifiedIdentitySpend):Promise<string> {
    return this.signReviewedSpend(wallet,spend,'Review Sign Transaction in Sage. Only your administrator identity is being spent.');
  }
  async signSunnymeadeLock(wallet:string,row:GenerationSgtRequest,context:GenerationSgtContext,recheck:()=>Promise<void>){
    const rev=this.revision;
    await initializeVerifiedChiaRuntime();
    const intent=executeGenerationSgtBls(row,context,verifiedChiaRuntime(),undefined,'mainnet');
    const s=intent.signingCoinSpends[0];
    await recheck();
    if(rev!==this.revision || wallet!=='chia_bls:'+context.owner.publicKey)return abort();
    const coinSpend={coin:{parent_coin_info:s.coin.parentCoinInfo,puzzle_hash:s.coin.puzzleHash,amount:s.coin.amount},
      puzzle_reveal:s.puzzleReveal,solution:s.solution};
    const signingMessage=intent.authorizationHash+intent.vaultCoinId.slice(2)+MAINNET_AD.slice(2);
    return this.signReviewedSpend(wallet,{publicKey:context.owner.publicKey,signingMessage,coinSpend},
      'Review the Sunnymeade SGT lock in Sage. The vault returns to the same owner.');
  }
  private async signReviewedSpend(wallet:string,spend:Pick<import('../utils/mainnet-identity-spend').VerifiedIdentitySpend,
    'publicKey'|'signingMessage'|'coinSpend'>,description:string){
    const rev=this.revision;
    if(this.app!=='sage' || !this.guard(rev).namespaces['chia'].methods.includes('chip0002_signCoinSpends') ||
      wallet!=='chia_bls:'+spend.publicKey || wallet!=='chia_bls:'+this.key || await this.currentAddress(rev)!==this.address)return abort();
    this.stage.set(description);
    try{
      const result=await this.rpc(rev,'chip0002_signCoinSpends',{coinSpends:[spend.coinSpend],partialSign:false});
      const sig=hex(result?.data??result);
      verifyBls(spend.publicKey,spend.signingMessage,sig);
      if(await this.currentAddress(rev)!==this.address)return abort();
      return sig;
    }finally{this.stage.set('');}
  }
  reset(leavingPage=false):void {
    const hint=leavingPage && this.deskSession && this.deskPairing.saved();
    const retained=hint && this.session && this.deskPairing.verifies(hint,this.session,this.key);
    if(!retained && this.deskSession && this.session)this.deskPairing.forgetSession(this.session);
    this.deskSession=false;++this.revision;this.pending.abort();this.pending=new AbortController(); const old=this.session; this.session=undefined;this.binding='';this.app=undefined;this.key='';this.address='';this.pinnedAddress='';
    this.pairing.set(null);this.qr.set('');this.stage.set('');
    if(old && !retained && this.client)void this.client.disconnect({topic:old.topic,reason:{code:6000,message:'Closed founder desk connection'}}).catch(()=>{});
  }
}
