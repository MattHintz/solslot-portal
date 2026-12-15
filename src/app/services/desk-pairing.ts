import {id} from 'ethers';
import {environment} from '../../environments/environment';

type Pairing = {match:string; owner:string; until:number};
type Link = {topic:string; namespaces:unknown; expiry:number};
const digest=(parts:unknown[])=>id(JSON.stringify(parts));
const clock=()=>Math.floor(Date.now()/1000);
const valid=(s:unknown)=>typeof s==='string' && /^0x[0-9a-f]{64}$/.test(s);

// A lookup hint only. WalletConnect still owns its session and the Desk still
// requires its signed login challenge. Never put an account or bearer here.
export class DeskPairing {
  constructor(private readonly kind:'sage'|'base') {}
  private get scope(){
    const e=environment;
    return digest(['confirmed-admin.v1',location.origin,e.chiaNetwork,e.walletConnectProjectId,
      e.founderEnrollment.ceremony,e.founderEnrollment.release,this.kind]);
  }
  private get key(){return 'solslot.desk.pair.'+this.scope;}
  private store(browser:boolean){return browser?localStorage:sessionStorage;}
  private remove(browser:boolean){try{this.store(browser).removeItem(this.key);}catch{}}
  private read(browser:boolean):Pairing|undefined{
    try{
      const value=this.store(browser).getItem(this.key);
      if(!value)return;
      const m=JSON.parse(value);
      if(valid(m?.match)&&valid(m.owner)&&Number.isSafeInteger(m.until)&&m.until>clock()&&m.until<=clock()+86400)return m;
      this.remove(browser);
    }catch{}
    return;
  }
  saved(){return this.read(false)??this.read(true);}
  trusted(){const m=this.read(true);return !!m&&m.match===this.saved()?.match;}
  private fingerprint(s:Link){return digest([this.scope,s.topic,s.namespaces]);}
  matches(m:Pairing,s:Link){
    return m.until>clock() && Number.isSafeInteger(s.expiry) && s.expiry>clock() &&
      this.fingerprint(s)===m.match && this.saved()?.match===m.match;
  }
  verifies(m:Pairing,s:Link,owner:string){
    return this.matches(m,s) && digest([m.match,owner])===m.owner && this.saved()?.owner===m.owner;
  }
  private write(browser:boolean,m:Pairing){
    try{this.store(browser).setItem(this.key,JSON.stringify(m));return this.read(browser)?.match===m.match;}
    catch{return false;}
  }
  save(s:Link,owner:string,trust:boolean){
    if(!owner||!s.topic||!Number.isSafeInteger(s.expiry)||s.expiry<=clock())return false;
    const match=this.fingerprint(s);
    const m={match,owner:digest([match,owner]),until:Math.min(clock()+86400,s.expiry)};
    const tab=this.write(false,m);
    if(trust){
      if(this.write(true,m))return true;
      this.remove(true);
      return false;
    }
    this.remove(true);
    return tab;
  }
  clear(){this.remove(false);this.remove(true);}
}
