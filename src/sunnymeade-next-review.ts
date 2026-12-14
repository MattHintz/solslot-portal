import {check,collection,digest,expiresAt,generation,valuationBill} from './mainnet-edition-check';
import type {Readiness} from './sunnymeade-readiness';

const valuationId='0x8f8fce99c53d9ee8c57eb8af7ca1f4c2cc9c008a8fee0c9c835e5b42b2a824ec';
const valuationClose=1797288057;
const stages={
  FINISH_VALUATION:{title:'Close the valuation vote',kind:'FINALIZE_VOTE',inputs:1,outputs:1},
  APPLY_VALUATION:{title:'Apply the recorded valuation',kind:'APPLY_STATUTES',inputs:2,outputs:2},
  ANCHOR_ISSUANCE:{title:'Confirm the issuance clock',kind:'ANCHOR_VOTE',inputs:2,outputs:1},
  FINISH_ISSUANCE:{title:'Close the issuance vote',kind:'FINALIZE_VOTE',inputs:1,outputs:1},
} as const;
interface Review {
  schema:string;readOnly:boolean;stage:keyof typeof stages;kind:string;network:string;
  generationId:string;collectionId:string;proposalId:string;billHash:string;
  yesWeight:number;requiredVotes:number;openedAt:number;closesAt:number;checkedAt:number;
  peakHeight:number;peakHeader:string;transactionHeight:number;transactionTimestamp:number;
  nativeCost:number;protocolCommitment:string;inputIds:string[];outputIds:string[];
  newProtocolSignatures:number;feeIncluded:boolean;
}
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
export function currentReview(r:Review,observed:number,now:number){
  return [r.checkedAt,observed].every(t=>positive(t)&&t<=now&&now-t<=30) &&
    positive(r.transactionTimestamp)&&r.transactionTimestamp<=now&&now-r.transactionTimestamp<=600 &&
    (r.stage==='FINISH_VALUATION'||now<expiresAt);
}

// Compare the server's read model with the independently returned ballot summary.
// The browser does not run the protocol or authenticate a blockchain tip.
export function reviewStep(raw:unknown,status:Readiness,now:number){
  const r=raw as Review;
  check(r && typeof r==='object' && !Array.isArray(r) && r.schema==='solslot.sunnymeade.governance-review.v1' &&
    typeof r.stage==='string' && Object.hasOwn(stages,r.stage) && r.readOnly===true &&
    r.network==='mainnet' && r.generationId===generation && r.collectionId===collection &&
    r.newProtocolSignatures===0 && r.feeIncluded===false && currentReview(r,status.checkedAt,now));
  const step=stages[r.stage];
  check(r.kind===step.kind && positive(r.peakHeight) && positive(r.transactionHeight) &&
    r.transactionHeight<=r.peakHeight && positive(r.nativeCost) && r.nativeCost<=11000000000 &&
    positive(r.openedAt) && r.openedAt<=r.transactionTimestamp && r.closesAt===r.openedAt+259200 &&
    (r.stage==='ANCHOR_ISSUANCE' || r.transactionTimestamp>=r.closesAt));
  check(Array.isArray(r.inputIds)&&r.inputIds.length===step.inputs &&
    Array.isArray(r.outputIds)&&r.outputIds.length===step.outputs);
  const ids=[r.proposalId,r.billHash,r.peakHeader,r.protocolCommitment,...r.inputIds,...r.outputIds];
  check(ids.every(digest)&&new Set(ids).size===ids.length);
  const anchor=r.stage==='ANCHOR_ISSUANCE', apply=r.stage==='APPLY_VALUATION';
  const valuation=apply||r.stage==='FINISH_VALUATION';
  check(status.issuedCount===0 && !status.routes.some(route=>route.active) && status.issuanceReview==null &&
    status.valuationApplied===!valuation && status.statutesRevision===(valuation?0:1) &&
    Number.isSafeInteger(r.yesWeight)&&r.yesWeight>=0 && positive(r.requiredVotes) &&
    (anchor||r.yesWeight>=r.requiredVotes));
  if(valuation){
    check(r.proposalId===valuationId && r.billHash===valuationBill && r.closesAt===valuationClose &&
      r.requiredVotes===15000 && r.yesWeight<=30000);
  }else{
    check(r.proposalId!==valuationId && r.billHash!==valuationBill && r.openedAt>=valuationClose && r.closesAt<expiresAt);
  }
  const vote=status.vote;
  if(apply)check(vote===null);
  else check(vote && vote.kind===(valuation?'VALUATION':'ISSUANCE') && vote.proposalId===r.proposalId &&
    vote.closesAt===(anchor?null:r.closesAt) && vote.yesWeight===r.yesWeight &&
    vote.requiredVotes===r.requiredVotes && (!valuation||vote.eligibleSupply===30000));
  return {...r,title:step.title};
}
