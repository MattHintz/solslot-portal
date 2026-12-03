import {statuteReviewBill} from './generation-governed-bill';
import type {GenerationOperationStatus} from '../services/generation-governance.service';

export const jointZeroFeeRound = Object.freeze({
  generationId: '0x2219d1e2dba64ceb4df84e70ce14b6b2d8d94b0e99350664dd3371c2f3234d57',
  proposalId: '0xa3923c342e9f09544452cbf3cb8d726bcc051647b282e939955ea8e9b6932ab6',
  holderPackageId: '0x3f8aaa5335449b495248cace4a68077cc017e5c42999f828a880bdd6b02cbca5',
  billHash: '0xe59f6656f09126f331f485b4e8f38fe4b646ff118374b7bc76d5ca8864edf396',
  openingEnds: 1796252400,
  ends: 1796256000,
  closeoutEnds: 1796258700,
});

export type ZeroFeeMaintenance = 'ANCHOR_VOTE'|'FINALIZE_VOTE'|'APPLY_STATUTES'|'UNLOCK_STAKES';
interface RoundAuthority {proposalId:string;holderPackageId:string;feeMojos:'0';expiresAt:number;}
export interface ZeroFeePreparation extends RoundAuthority {
  kind:ZeroFeeMaintenance;governanceCoinId:string;requestKey:string;
}
export interface ZeroFeeSubmission extends RoundAuthority {operationId:string;intentHash:string;}
const hash=(value:string)=>/^0x[0-9a-f]{64}$/.test(value);
const uuid=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const holderCoins=new Set([
  '0x5fd22f61f7760ebc13fcb9d51900644d8a5a8f7adebb591dcdc4de99d479dcc3',
  '0xe729af94ba5a273aa08ce9fadf94395bba529814ef4ebba3e4825508803b3dea',
]);
const maintenance=new Set(['ANCHOR_VOTE','FINALIZE_VOTE','APPLY_STATUTES','UNLOCK_STAKES']);

const closeoutRequestKeys = new Map<string,string>([
  ['FINALIZE_VOTE','3bf53192-b89c-4d39-bf5c-df6dea2efbfa'],
  ['APPLY_STATUTES','1f4642af-2f52-490e-a899-9c91b7e8499f'],
  ['UNLOCK_STAKES','d9faccf3-a3f6-4078-bd30-b0e48dc264a4'],
]);

function matchesRound(a:RoundAuthority,generation:string,kind:string,requestKey?:string):boolean {
  return !!a && generation===jointZeroFeeRound.generationId && a.proposalId===jointZeroFeeRound.proposalId &&
    a.holderPackageId===jointZeroFeeRound.holderPackageId && a.feeMojos==='0' &&
    Number.isSafeInteger(a.expiresAt) && a.expiresAt>0 && (a.expiresAt<=jointZeroFeeRound.ends ||
      (a.expiresAt===jointZeroFeeRound.closeoutEnds && typeof requestKey==='string' && closeoutRequestKeys.get(kind)===requestKey));
}

export function isZeroFeePreparation(a:ZeroFeePreparation,generation:string):boolean {
  return !!a && matchesRound(a,generation,a.kind,a.requestKey) && Object.keys(a).length===7 && maintenance.has(a.kind) &&
    hash(a.governanceCoinId) && uuid(a.requestKey);
}

export function isZeroFeeSubmission(a:ZeroFeeSubmission,op:GenerationOperationStatus):boolean {
  if (!matchesRound(a,op.generationId,op.kind,op.review?.requestKey) || Object.keys(a).length!==6 || op.network!=='testnet11' ||
      op.stage!=='PREPARED' || op.transactionId!==null || op.sponsoredSubmission!==undefined ||
      a.operationId!==op.operationId || a.intentHash!==op.intentHash || !hash(a.operationId) || !hash(a.intentHash)) return false;
  const r=op.review;
  if (!r || r.generationId!==op.generationId || r.kind!==op.kind || String(r.feeCapMojos)!==op.feeCapMojos) return false;
  if (r.kind==='OPEN_PROPOSAL') return r.packageId===a.holderPackageId && r.proposalId===a.proposalId &&
    op.feeCapMojos==='1000000000' && Array.isArray(r.selected) && r.selected.length===2 &&
    r.selected.every(h=>h && holderCoins.has(h.coinId)) && new Set(r.selected.map(h=>h.coinId)).size===2 && r.selectedWeight===20000 &&
    r.requiredVotes===15000 && r.eligibleSupply===30000;
  if (!maintenance.has(r.kind) || !('expectedInputs' in r) || !r.expectedInputs ||
      ![r.expectedInputs.registry,r.expectedInputs.governance,r.expectedInputs.holdings].every(hash) || op.feeCapMojos!=='0' || !uuid(r.requestKey)) return false;
  if (r.kind==='APPLY_STATUTES') return r.proposalId===a.proposalId && !!r.statutes && statuteReviewBill(r.statutes).hash===jointZeroFeeRound.billHash;
  if (r.kind==='UNLOCK_STAKES') return Array.isArray(r.stakes?.coinIds) && r.stakes!.coinIds.length===2 && new Set(r.stakes!.coinIds).size===2 && r.stakes!.coinIds.every(hash);
  return true;
}

export function canUseZeroFee(kind:string,expires:number,nowMs:number):boolean {
  if (expires>jointZeroFeeRound.ends) {
    return expires===jointZeroFeeRound.closeoutEnds && closeoutRequestKeys.has(kind) &&
      nowMs>=jointZeroFeeRound.ends*1000 && nowMs<expires*1000;
  }
  const deadline=kind==='OPEN_PROPOSAL'?Math.min(expires,jointZeroFeeRound.openingEnds):expires;
  return nowMs>=0 && nowMs<deadline*1000;
}
