import {getBytes,hexlify} from 'ethers';
import {atom,list,uintAtom,parseClvm,asList} from './strict-clvm';
import {coinId} from './chia-hash';
import {MAINNET_AD,canonicalConsent} from './generation-consent-review';
import {snapshotGenerationReview} from './generation-sgt-review';

type Coin={parent_coin_info:string;puzzle_hash:string;amount:number};
type WireSpend={coin:Coin;puzzle_reveal:string;solution:string};
export interface NativeIdentityChallenge {slot:number;publicKey:string;coinId:string;delegatedPuzzleHash:string;signingMessage:string;
  signerType:'chia_bls';typedData:null;digest:null;coinSpends:WireSpend[];}
const safe=(x:unknown)=>{if(!x)throw new Error('The wallet spend differs from the reviewed administrator action. No signature was requested.');};
const a=(v:string)=>atom(getBytes(v)),n=(v:number)=>atom(uintAtom(BigInt(v)));
const digest=(s:string)=>/^0x[0-9a-f]{64}$/.test(s);
export type VerifiedIdentitySpend=ReturnType<typeof verifyIdentitySpend>;
/** Execute the exact serialized coin spend, including its singleton wrapper, before handing it to Sage. */
export function verifyIdentitySpend(challenge:NativeIdentityChallenge,expected:Coin,authority:string,action:string,sdk:Record<string,any>){
  const c=snapshotGenerationReview(challenge);
  safe(c.signerType==='chia_bls' && c.digest===null && c.typedData===null && /^0x[0-9a-f]{96}$/.test(c.publicKey)
    && [authority,action,c.coinId,c.delegatedPuzzleHash].every(digest) && [0,1,2].includes(c.slot) && c.coinSpends.length===1);
  const s=c.coinSpends[0];
  safe(Object.keys(s).sort().join()==='coin,puzzle_reveal,solution' && canonicalConsent(s.coin)===canonicalConsent(expected) &&
    s.coin.amount===2*c.slot+3 && coinId(s.coin.parent_coin_info,s.coin.puzzle_hash,s.coin.amount)===c.coinId &&
    parseClvm(s.puzzle_reveal).hash===s.coin.puzzle_hash && c.signingMessage===c.delegatedPuzzleHash+c.coinId.slice(2)+MAINNET_AD.slice(2));
  parseClvm(s.solution);
  const clvm=new sdk['Clvm']();let puzzle:any,solution:any,out:any,v:any;
  try{
    puzzle=clvm.deserialize(getBytes(s.puzzle_reveal));solution=clvm.deserialize(getBytes(s.solution));out=puzzle.run(solution,100000000n,true);v=out.value;
    safe(out.cost>0n && out.cost<=100000000n);
    const actual=asList(parseClvm(hexlify(v.serialize())),16).map(x=>x.hash).sort();
    const cond=(...args:ReturnType<typeof atom>[])=>list(args).hash;
    const want=[cond(n(73),n(expected.amount)),cond(n(71),a(expected.parent_coin_info)),cond(n(50),a(c.publicKey),a(c.delegatedPuzzleHash)),
      cond(n(67),n(18),a(c.delegatedPuzzleHash),a(authority)),cond(n(51),a(expected.puzzle_hash),n(expected.amount)),
      cond(n(66),n(18),a(action),a(authority)),cond(n(70),a(c.coinId)),cond(n(72),a(expected.puzzle_hash)),cond(n(73),n(expected.amount))].sort();
    safe(canonicalConsent(actual)===canonicalConsent(want));
    Object.freeze(s.coin);Object.freeze(s);
    return Object.freeze({publicKey:c.publicKey,signingMessage:c.signingMessage,coinSpend:s});
  }finally{v?.free();out?.free();solution?.free();puzzle?.free();clvm.free();}
}
