import { committeeDecision } from './committee-agenda';
/** Independently bind whole-coin wallet effects to the displayed proposal. */
import { getBytes,sha256,toUtf8Bytes } from 'ethers';
import { environment } from '../../environments/environment';
import type { GenerationBallotReview,HolderCatalog } from '../services/generation-ballot.service';
import { atom,list,uintAtom } from './strict-clvm';
import { deploymentGeneration } from './deployment-generation';
import { canonicalConsent } from './generation-consent-review';
import { inspectGenerationSgt,snapshotGenerationReview } from './generation-sgt-review';
import { reconstructGovernedBill } from './generation-governed-bill';

const hash=(v:unknown):v is string=>typeof v==='string' && /^0x[0-9a-f]{64}$/.test(v) && !/^0x0+$/.test(v);
const uint=(v:unknown):v is number=>Number.isSafeInteger(v) && (v as number)>=0;
const check=(v:unknown)=>{if(!v)throw new Error('The holder review differs from the selected proposal.');};
const a=(v:string)=>atom(getBytes(v)),t=(v:string)=>atom(toUtf8Bytes(v)),n=(v:number)=>{check(uint(v));return atom(uintAtom(BigInt(v)));};

export function validateHolderCatalog(source:HolderCatalog):HolderCatalog {
  const c=snapshotGenerationReview(source);
  check(c.generationId===deploymentGeneration() && c.network==='testnet11' && c.scope==='FROZEN_GENESIS_ROSTER' && uint(c.checkedAt) && c.checkedAt>0 &&
    hash(c.snapshotRoot) && uint(c.eligibleSupply) && c.eligibleSupply>0 && c.eligibleSupply<=1_000_000 && typeof c.truncated==='boolean' &&
    Array.isArray(c.holdings) && c.holdings.length<=96 && ['registry','governance','holdings'].every(k=>hash(c.expectedInputs[k as 'registry'])) &&
    (c.proposalId===null?c.votingClosesAt===null:hash(c.proposalId) && (c.votingClosesAt===null || uint(c.votingClosesAt))) &&
    new Set(c.holdings.map(r=>r.coinId)).size===c.holdings.length);
  for(const r of c.holdings)check([r.coinId,r.vaultLauncherId,r.ownerPuzzleHash].every(hash) && typeof r.name==='string' && r.name.length>0 && r.name.length<=100 &&
    uint(r.amount) && r.amount>0 && r.amount<=1_000_000);
  if(c.openingSponsorship!==undefined){
    const s=c.openingSponsorship;
    check(s && Object.keys(s).length===6 && [s.consentPackageId,s.proposalId,s.coinId,s.vaultLauncherId].every(hash) &&
      c.proposalId===null && s.maximumFeeMojos==='1000000000' && uint(s.expiresAt) && s.expiresAt>0 &&
      c.holdings.some(h=>h.coinId===s.coinId && h.vaultLauncherId===s.vaultLauncherId && h.amount===10_000));
  }
  if(c.openingSponsorshipGroup!==undefined){
    const group=c.openingSponsorshipGroup;
    check(group && Object.keys(group).length===5 && c.openingSponsorship===undefined && c.proposalId===null &&
      [group.consentPackageId,group.proposalId].every(hash) && group.maximumFeeMojos==='1000000000' &&
      uint(group.expiresAt) && group.expiresAt>0 && Array.isArray(group.selected) && group.selected.length===2);
    for(const row of group.selected){
      check(row && Object.keys(row).length===2 && hash(row.coinId) && hash(row.vaultLauncherId) &&
        c.holdings.some(h=>h.coinId===row.coinId && h.vaultLauncherId===row.vaultLauncherId && h.amount===10_000));
    }
    const [first,second]=group.selected;
    check(first.coinId<second.coinId && first.vaultLauncherId!==second.vaultLauncherId);
  }
  if(c.voteSponsorship!==undefined){
    const s=c.voteSponsorship;
    check(s && Object.keys(s).length===5 && [s.proposalId,s.coinId,s.vaultLauncherId].every(hash) &&
      s.proposalId===c.proposalId && !!c.votingClosesAt && s.maximumFeeMojos==='1000000000' &&
      uint(s.expiresAt) && s.expiresAt>0 &&
      c.holdings.some(h=>h.coinId===s.coinId && h.vaultLauncherId===s.vaultLauncherId && h.amount===10_000));
  }
  return c;
}

import {ballotFee, openingSponsor} from "./sunnymeade-opening-sponsor";

export interface MainnetBallotScope {publicationDigest?:string; generation:string; proposal:string; publication:string; feeCapMojos:number;}
export function validateGenerationBallot(source:GenerationBallotReview, main?:MainnetBallotScope):GenerationBallotReview {
  // Validate each proof separately; 32 legitimate sparse proofs exceed the
  // per-object node budget and must not make an unbounded aggregate clone.
  check(source && Array.isArray(source.holders) && source.holders.length>0 && source.holders.length<=32);
  const {holders,...metadata}=source;
  const r={...snapshotGenerationReview(metadata),holders:holders.map(row=>snapshotGenerationReview(row))};
  const req=r.request;
  check(r.generationId===deploymentGeneration() && r.network===(main?'mainnet':'testnet11') && hash(r.packageId) && hash(r.requestDigest) &&
    ['OPEN_PROPOSAL','CAST_VOTE'].includes(r.kind) && ['AWAITING_HOLDER_SIGNATURES','READY','EXPIRED'].includes(r.stage) &&
    uint(r.createdAt) && r.createdAt>0 && uint(r.expiresAt) && r.expiresAt>r.createdAt && r.expiresAt<=r.createdAt+86400 &&
    hash(r.proposalId) && hash(r.snapshotRoot) && uint(r.proposalNonce) && uint(r.eligibleSupply) && r.eligibleSupply>0 && r.eligibleSupply<=1_000_000 &&
    r.requiredVotes===Math.ceil(r.eligibleSupply/2) && uint(r.selectedWeight) && r.selectedWeight>0 && r.selectedWeight<=r.eligibleSupply &&
    ((/^\d{1,10}$/.test(r.feeCapMojos) && BigInt(r.feeCapMojos)<=1_000_000_000n) || (main && ballotFee(main,r.kind)===openingSponsor.fee && r.feeCapMojos===String(openingSponsor.fee) && req?.selected?.length===1 && req.selected[0].coinId===openingSponsor.holding)) && req && req.kind===r.kind &&
    req.generationId===r.generationId && req.proposalId===r.proposalId && String(req.feeCapMojos)===r.feeCapMojos &&
    /^[a-zA-Z0-9_:-]{1,128}$/.test(req.requestKey) && sha256(toUtf8Bytes(canonicalConsent(req)))===r.requestDigest &&
    Object.keys(req.expectedInputs.components??{}).length===0 && ['registry','governance','holdings'].every(k=>hash(req.expectedInputs[k as 'registry'])) &&
    Array.isArray(req.selected) && req.selected.length===r.holders.length && new Set(req.selected.map(v=>v.coinId)).size===req.selected.length &&
    new Set(req.selected.map(v=>v.vaultLauncherId)).size===req.selected.length &&
    (r.kind==='OPEN_PROPOSAL'?hash(req.consentPackageId) && r.votingClosesAt===null && r.selectedWeight>=10000:
      req.consentPackageId===null && uint(r.votingClosesAt) && (main?r.expiresAt<=r.votingClosesAt:r.expiresAt===r.votingClosesAt)));
  if(main)check(environment.chiaNetwork==='mainnet' && main.generation===r.generationId && main.proposal===r.proposalId &&
    hash(main.publication) && ((r.proposal.kind==='STATUTES' && r.proposal.statutes?.recordKind==='COLLECTION' &&
    r.proposal.statutes.record[1]===87_000_000_000 && r.proposal.statutes.record[2]===87_000_000_000) ||
      (hash(main.publicationDigest) && main.feeCapMojos===0 && !!committeeDecision(r.proposal,r.generationId))) && r.votingSeconds===259200 &&
    (r.kind!=='OPEN_PROPOSAL' || req.consentPackageId===main.publication) && uint(main.feeCapMojos) && req.feeCapMojos===ballotFee(main,r.kind));
  const p=r.proposal,bill=reconstructGovernedBill(p,environment.solslotProtocol.generationHolderBindings.reserveOwner);
  check(bill.hash===p.billHash && list([t(main?'HOLDER_PROPOSAL_V2':'HOLDER_PROPOSAL_V1'),a(r.generationId),n(r.proposalNonce),bill,
    list([a(r.snapshotRoot),n(r.eligibleSupply),n(1_000_000)]),...(main?[n(r.votingSeconds!)]:[])]).hash===r.proposalId);
  const frozen=environment.solslotProtocol.generationHolderBindings;
  if(!main)check(environment.solslotProtocol.generationBindingsVerified && Object.keys(frozen).length===6 && Object.values(frozen).every(hash));
  let weight=0;
  r.holders.forEach((row,i)=>{
    const c=row.context,w=row.request,selected=req.selected[i];
    // Mainnet rebuilds every selected coin, custody puzzle and 256-level membership proof
    // against the snapshot committed to the build-pinned 72-hour proposal above.
    check((main?c.network==='mainnet':canonicalConsent(c.bindings)===canonicalConsent(frozen)) && c.selection.action==='LOCK' && c.selection.proposalId===r.proposalId &&
      c.selection.snapshotRoot===r.snapshotRoot && c.selection.eligibleSupply===r.eligibleSupply && c.selection.votingClosesAt===r.votingClosesAt &&
      w.sgtCoinId===selected.coinId && c.vault.launcherId===selected.vaultLauncherId && w.expiresAt===r.expiresAt);
    const intent=inspectGenerationSgt(w,c,r.createdAt,main?'mainnet':'testnet11');
    check(intent.authorizationHash===row.authorizationHash && intent.transitionDigest===row.transitionDigest);
    weight+=c.holding.current.coin.amount;
  });
  check(weight===r.selectedWeight && Array.isArray(r.signatures) && r.signatures.length<=r.holders.length &&
    new Set(r.signatures.map(s=>s.coinId)).size===r.signatures.length && r.signatures.every(s=>req.selected.some(v=>v.coinId===s.coinId) &&
      uint(s.signedAt) && s.signedAt>=r.createdAt && s.signedAt<r.expiresAt) &&
    (r.stage==='EXPIRED' || (r.stage==='READY')===(r.signatures.length===r.holders.length)));
  return r;
}
