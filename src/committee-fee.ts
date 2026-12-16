import {bech32m} from '@scure/base';
import {concat, getBytes, hexlify, sha256} from 'ethers';
import type {GenerationBallotReview} from './app/services/generation-ballot.service';
import {coinId} from './app/utils/chia-hash';
import {MAINNET_AD} from './app/utils/generation-consent-review';
import {asAtom, atom, list, pair, parseClvm, serializeClvmData, strictHex, uintAtom, uncurry} from './app/utils/strict-clvm';

type Spend={coin:{amount:number; parent_coin_info:string; puzzle_hash:string};puzzle_reveal:string;solution:string};
export type FeePlan={
  action:string;network:'mainnet';holderPackage:string;wallet:string;publicKey:string;coinSpends:[Spend];
  grant:{feeMojos:number;changeMojos:number;sourceAmountMojos:number;sourceCoin:string;changeAddress:string;
    governanceCoin:string;sgtCoin:string;transition:string;billHash:string;proposalId:string;weight:number;expiresAt:number;
    maxCost:number;inputs:string[];voteBundle:string;nextGovernance:string}
};
const standard='0xe9aaa49f45bad5c889b86ee3341550c155cfdd10c3a6757de618d20612fffd52';
const positive=(v:number)=>Number.isSafeInteger(v)&&v>0;
const n=(value:number)=>atom(uintAtom(BigInt(value)));
const b=(hex:string)=>atom(getBytes(strictHex(hex,32)));
function check(value:unknown):asserts value{
  if(!value)throw new Error('The fee no longer matches this vote.');
}
export function xch(mojos:number){
  const value=BigInt(mojos);
  return (value/1000000000000n).toString()+'.'+(value%1000000000000n).toString().padStart(12,'0').replace(/0+$/,'')+' XCH';
}

// Reconstruct the whole fee solution. Send only that one spend to Sage.
export function checkedFee(plan:FeePlan,r:GenerationBallotReview,now:number){
  const g=plan.grant, row=r.holders[0], inputs=r.request.expectedInputs;
  check(r.kind==='CAST_VOTE' && r.network==='mainnet' && r.stage==='READY' && r.feeCapMojos==='0' &&
    r.holders.length===1 && r.signatures.length===1 && r.signatures[0].coinId===row.request.sgtCoinId &&
    row.request.action==='LOCK' && plan.network==='mainnet' && plan.holderPackage===r.packageId &&
    /^[A-Za-z0-9 -]{1,48}$/.test(plan.wallet) && /^ACT-[A-Z0-9-]{4,100}$/.test(plan.action) &&
    g.proposalId===r.proposalId && g.billHash===r.proposal.billHash && g.weight===r.selectedWeight &&
    g.transition===row.transitionDigest && g.sgtCoin===row.request.sgtCoinId &&
    g.governanceCoin===inputs.governance && positive(g.expiresAt) && g.expiresAt<=r.expiresAt &&
    !!r.votingClosesAt && now<g.expiresAt && now<r.votingClosesAt &&
    positive(g.feeMojos) && g.feeMojos<=20000000000 && positive(g.changeMojos) && positive(g.sourceAmountMojos) &&
    g.sourceAmountMojos-g.changeMojos===g.feeMojos && positive(g.maxCost) && plan.coinSpends.length===1);
  strictHex(g.voteBundle,32);strictHex(g.nextGovernance,32);
  const all=[g.sourceCoin,g.governanceCoin,g.sgtCoin,inputs.holdings,row.request.vaultCoinId];
  check(g.inputs.length===5 && new Set(all).size===5 && all.every(id=>g.inputs.includes(strictHex(id,32))));
  const {coin,puzzle_reveal,solution}=plan.coinSpends[0];
  const amount=coin.amount,parent_coin_info=strictHex(coin.parent_coin_info,32),puzzle_hash=strictHex(coin.puzzle_hash,32);
  check(amount===g.sourceAmountMojos && coinId(parent_coin_info,puzzle_hash,amount)===g.sourceCoin &&
    bech32m.encode('xch',bech32m.toWords(getBytes(puzzle_hash)))===g.changeAddress &&
    puzzle_reveal.length<=2048 && solution.length<=2048);
  const puzzle=parseClvm(puzzle_reveal), curry=uncurry(puzzle);
  check(puzzle.hash===puzzle_hash && curry.module.hash===standard && curry.args.length===1 &&
    hexlify(asAtom(curry.args[0]))===strictHex(plan.publicKey,48));
  const announcement=sha256(concat([g.sgtCoin,g.transition]));
  const delegated=pair(n(1),list([
    list([n(51),b(puzzle_hash),n(g.changeMojos)]),list([n(52),n(g.feeMojos)]),
    list([n(61),b(announcement)]),list([n(64),b(g.governanceCoin)]),list([n(85),n(g.expiresAt)])
  ]));
  check(solution===hexlify(serializeClvmData(list([list([]),delegated,list([])]))));
  return {spend:{coin:{amount,parent_coin_info,puzzle_hash},puzzle_reveal,solution},
    message:concat([delegated.hash,g.sourceCoin,MAINNET_AD])};
}
