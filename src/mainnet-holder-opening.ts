import { selectedCommitteeBill } from './app/utils/committee-agenda';
import type {GenerationConsentReview} from './app/services/generation-consent.service';

const stages = [
  'AWAITING_APPROVALS', 'APPROVAL_EXPIRED', 'READY_FOR_SPONSOR', 'OTHER_VOTE_ACTIVE',
  'INPUTS_CHANGED', 'OPENING_BLOCKED', 'CONFIRMING_OPENING', 'VOTING', 'AWAITING_FINALIZATION', 'CLOSED',
] as const;
type OpeningStage = typeof stages[number];
type SponsorHandoff = {
  kind: 'OPEN_PROPOSAL';
  consentPackageId: string;
  generationId: string;
  proposalId: string;
  expectedInputs: {registry: string; governance: string; holdings: string; components: Record<string, never>};
  minimumEligibleSgt: number;
  feeCapMojos: string;
};
export type MainnetOpeningStatus = {
  network: 'mainnet'; generationId: string; packageId: string; requestDigest: string; proposalId: string;
  checkedAt: number; approvalStage: GenerationConsentReview['stage']; stage: OpeningStage;
  openedAt: number|null; votingClosesAt: number|null; votingSeconds: number|null;
  yesWeight: number|null; requiredVotes: number|null; eligibleSupply: number|null;
  approved: boolean|null; sponsorHandoff: SponsorHandoff|null;
};

function requireMatch(value: unknown): asserts value {
  if (!value) throw new Error('The Mainnet opening record differs from the selected valuation.');
}
const uint = (n: unknown): n is number => typeof n==='number' && Number.isSafeInteger(n) && n>=0;

/** The caller has already reconstructed the bill and validated the administrator review. */
export function validateOpeningStatus(raw: unknown, review: GenerationConsentReview, now: number): MainnetOpeningStatus {
  const result=raw as MainnetOpeningStatus;
  const duration=(review as GenerationConsentReview & {votingSeconds?: number}).votingSeconds;
  requireMatch(result && result.network==='mainnet' && (review.network as string)==='mainnet' && selectedCommitteeBill(review.proposal,review.generationId) &&
    result.generationId===review.generationId && result.packageId===review.packageId &&
    result.requestDigest===review.requestDigest && !!review.proposalId && result.proposalId===review.proposalId &&
    stages.includes(result.stage) && ['AWAITING_APPROVALS','EXPIRED','READY'].includes(result.approvalStage) &&
    uint(result.checkedAt) && Math.abs(result.checkedAt-now)<=120 && uint(duration) && duration===72*3600);
  requireMatch(result.votingSeconds===duration);
  if(result.stage==='AWAITING_APPROVALS')requireMatch(result.approvalStage==='AWAITING_APPROVALS');
  if(result.stage==='APPROVAL_EXPIRED')requireMatch(result.approvalStage==='EXPIRED');
  if(['READY_FOR_SPONSOR','INPUTS_CHANGED','OPENING_BLOCKED'].includes(result.stage))requireMatch(result.approvalStage==='READY');
  const hasVotes=['CONFIRMING_OPENING','VOTING','AWAITING_FINALIZATION','CLOSED'].includes(result.stage);
  requireMatch((result.yesWeight!==null)===hasVotes);
  if (result.openedAt===null) {
    requireMatch(result.votingClosesAt===null && result.stage!=='VOTING' && result.stage!=='AWAITING_FINALIZATION');
  } else {
    requireMatch(['VOTING','AWAITING_FINALIZATION','CLOSED'].includes(result.stage) &&
      uint(result.openedAt) && result.openedAt>0 && result.openedAt<=result.checkedAt &&
      result.votingSeconds===duration && result.votingClosesAt===result.openedAt+duration);
    if (result.stage==='VOTING') requireMatch(result.checkedAt<result.votingClosesAt);
    if (result.stage==='AWAITING_FINALIZATION') requireMatch(result.checkedAt>=result.votingClosesAt);
  }
  if (result.yesWeight!==null) {
    requireMatch(uint(result.yesWeight) && uint(result.eligibleSupply) && result.eligibleSupply===review.eligibleSupply &&
      result.requiredVotes===review.requiredVotes && uint(result.requiredVotes) && result.yesWeight<=result.eligibleSupply);
  } else {
    requireMatch(result.eligibleSupply===null && result.requiredVotes===null);
  }
  requireMatch(result.stage==='CLOSED' ? typeof result.approved==='boolean' : result.approved===null);
  if (result.stage==='READY_FOR_SPONSOR') {
    const h=result.sponsorHandoff, inputs=h?.expectedInputs;
    requireMatch(result.approvalStage==='READY' && h && h.kind==='OPEN_PROPOSAL' &&
      h.consentPackageId===review.packageId && h.generationId===review.generationId && h.proposalId===review.proposalId &&
      h.minimumEligibleSgt===10000 && h.feeCapMojos===review.feeCapMojos && inputs &&
      inputs.registry===review.expectedInputs.registry && inputs.governance===review.expectedInputs.governance &&
      inputs.holdings===review.expectedInputs.holdings && inputs.components && !Array.isArray(inputs.components) &&
      Object.getPrototypeOf(inputs.components)===Object.prototype && Object.keys(inputs.components).length===0 &&
      Object.keys(inputs).sort().join(',')==='components,governance,holdings,registry' &&
      Object.keys(h).sort().join(',')==='consentPackageId,expectedInputs,feeCapMojos,generationId,kind,minimumEligibleSgt,proposalId');
  } else {
    requireMatch(result.sponsorHandoff===null);
  }
  return result;
}
