import {reviewStep} from './sunnymeade-next-review';
import {check,collection,digest,expiresAt,generation,inspectEdition} from './mainnet-edition-check';

export const assets=[
  {label:'Base USDC',assetId:'0xfa4a180ac326e67ea289b869e3448256f6af05721f7cf934cb9901baa6b7a99d'},
  {label:'Ethereum USDC',assetId:'0xbbb51b246fbec1da1305be31dcf17151ccd0b8231a1ec306d7ce9f5b8c742b9e'},
  {label:'Ethereum USDT',assetId:'0x634f9f0de1a6c39a2189948b8e61b6852fbf774f73b0e36e143e841c49a0798c'},
] as const;
export interface Readiness {
  schema:1;network:'mainnet';generationId:string;collectionId:string;checkedAt:number;readOnly:true;
  valuationApplied:boolean;statutesRevision:number;issuedCount:number;
  vote:null|{proposalId:string;kind:'VALUATION'|'ISSUANCE'|'ROUTE'|'OTHER';closesAt:number|null;
             yesWeight:number;requiredVotes:number;eligibleSupply:number};
  routes:{assetId:string;active:boolean}[];
  issuanceReview?:unknown;
  nextReview?:unknown;
}
const uint=(x:unknown):x is number=>typeof x==='number' && Number.isSafeInteger(x) && x>=0;
export const fresh=(checked:number, at:number)=>uint(checked) && checked>0 && checked<=at && at-checked<120;
// The V1 server review has a shorter validity period than a general status read.
export function validIssuanceTime(checked:number,at:number){
  return checked>=1797288057 && checked<=at && at-checked<=30 && at<expiresAt-259200;
}
export function verifyReadiness(raw:unknown, at:number){
  const v=raw as Readiness;
  check(v && v.schema===1 && v.network==='mainnet' && v.generationId===generation && v.collectionId===collection &&
    v.readOnly===true && fresh(v.checkedAt,at) && typeof v.valuationApplied==='boolean' &&
    uint(v.statutesRevision) && (!v.valuationApplied || v.statutesRevision>0) &&
    uint(v.issuedCount) && v.issuedCount<=100 && Array.isArray(v.routes) && v.routes.length===assets.length);
  const routes=assets.map(asset=>{
    const r=v.routes.find(x=>x?.assetId===asset.assetId);
    check(r && typeof r.active==='boolean');
    return {...asset,active:r.active};
  });
  const vote=v.vote;
  if(vote!==null){
    check(vote && digest(vote.proposalId) && ['VALUATION','ISSUANCE','ROUTE','OTHER'].includes(vote.kind) &&
      uint(vote.eligibleSupply) && vote.eligibleSupply>0 && vote.eligibleSupply<=1000000 &&
      uint(vote.yesWeight) && vote.yesWeight<=vote.eligibleSupply && vote.requiredVotes===Math.ceil(vote.eligibleSupply/2) &&
      (vote.closesAt===null || uint(vote.closesAt) && vote.closesAt>0 && vote.closesAt<=v.checkedAt+259200));
  }
  const issuance=v.issuanceReview==null?null:inspectEdition(v.issuanceReview);
  if(issuance)check(issuance.wrapped && !issuance.simulation && issuance.hashes &&
    validIssuanceTime(v.checkedAt,at) && !vote && v.valuationApplied && v.statutesRevision===1 &&
    v.issuedCount===0 && routes.every(r=>!r.active));
  const nextReview=v.nextReview==null?null:reviewStep(v.nextReview,v,at);
  return {nextReview,vote,checkedAt:v.checkedAt,issuedCount:v.issuedCount,valuationApplied:v.valuationApplied,
    statutesRevision:v.statutesRevision,routes,issuance};
}
