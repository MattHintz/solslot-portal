import { HttpClient,HttpErrorResponse,HttpHeaders } from '@angular/common/http';
import { Injectable,inject } from '@angular/core';
import { firstValueFrom,timeout } from 'rxjs';
import { computeAddress,sha256,toUtf8Bytes } from 'ethers';
import { environment } from '../../environments/environment';
import { Eip712TypedData } from './solslot-api.service';
import { AdminSessionService } from './admin-session.service';
import { EvmWalletService } from './evm-wallet.service';
import { GovernedAction,MaintenanceRequest,GenerationOperationStatus,GenerationGovernanceService } from './generation-governance.service';
import { canonicalConsent,validateGenerationConsent } from '../utils/generation-consent-review';
import { snapshotGenerationReview } from '../utils/generation-sgt-review';
import { deploymentGeneration } from '../utils/deployment-generation';
import { GenerationMintReview } from '../utils/generation-mint-review';

type Coin={parent_coin_info:string;puzzle_hash:string;amount:number};
export interface GenerationConsentReview {
  generationId:string;network:'testnet11';packageId:string;requestKey:string;requestDigest:string;
  kind:'PUBLICATION_APPROVAL'|'PAUSE_NEW_OPERATIONS';stage:'AWAITING_APPROVALS'|'READY'|'EXPIRED';
  request:GenerationConsentRequest;
  createdAt:number;issuedAt:number;expiresAt:number;feeCapMojos:string;coadministratorSlot:number;
  authorityLauncherId:string;authorityCoinId:string;authorityCoin:Coin;authorityPuzzleHash:string;authorityInnerHash:string;
  sourceManifestHash:string;authorityVersion:number;authorityDelegatedHash:string;targetPuzzleHash:string;
  identityLauncherIds:string[];identityCoins:Coin[];identityCustodies:string[];identityPuzzles:string[];
  governanceNonce:number;proposalId:string|null;proposal:(Omit<GovernedAction,'proposalId'>)|null;billHash:string|null;
  eligibleSupply:number;eligibleTotal:number;requiredVotes:number|null;holdingsRoot:string;pauseEpoch:number;scope:number|null;
  expectedInputs:MaintenanceRequest['expectedInputs'];
  mintSource?:GenerationMintReview;
  signatures:Array<{slot:number;signedAt:number}>;
  challenges:Array<{slot:number;coinId:string;delegatedPuzzleHash:string;digest:string;publicKey:string;typedData:Eip712TypedData}>;
  pollAfterSeconds:number;
}
export interface GenerationConsentRequest extends Omit<MaintenanceRequest,'kind'> {
  kind:'PUBLICATION_APPROVAL'|'PAUSE_NEW_OPERATIONS';coadministratorSlot:number;
  proposalKind?:'UPGRADE'|'PARAMETERS'|'STATUTES'|'REOPEN'|'MINT_TEST_ONLY'|'FUND_REDEMPTION'|'GRANT';
  grant?:import('../utils/generation-governed-bill').GrantIntent;
  mintReviewId?:string;
}

/** Only these local, fixed messages are safe to show instead of the generic receipt-recovery notice. */
export class GenerationConsentSigningError extends Error {
  constructor(readonly reason:'WALLET_PENDING'|'WALLET_REJECTED'|'WALLET_UNAVAILABLE'|'WRONG_ACCOUNT'|'REVIEW_CHANGED'|'SIGNING_FAILED',expectedAddress?:string) {
    const messages={
      WALLET_PENDING:'A wallet request is already waiting. Open your administrator wallet and finish or dismiss it, then retry this saved review.',
      WALLET_REJECTED:'You declined the wallet request. Your saved review is unchanged. Choose its approval button again when you are ready.',
      WALLET_UNAVAILABLE:'Reconnect your administrator wallet through Vault Connect, then return to this saved review without reloading the page.',
      WRONG_ACCOUNT:'Switch to the administrator account assigned to this review, then choose its approval button again.',
      REVIEW_CHANGED:'The administrator session, generation or approval window changed. Refresh this saved review and sign in again if requested.',
      SIGNING_FAILED:'The wallet could not finish this approval. Open your administrator wallet, check its pending requests and requested signing network, then retry this saved review.',
    };
    super(messages[reason]+(reason==='WRONG_ACCOUNT' && expectedAddress ? ` Expected account: ${expectedAddress}.` : ''));
    this.name='GenerationConsentSigningError';
  }
}

function consentWalletFailure(error:unknown,connecting:boolean):GenerationConsentSigningError {
  const value=error as {code?:unknown;error?:{code?:unknown};info?:{error?:{code?:unknown}};cause?:{code?:unknown}}|null;
  const codes=[value?.code,value?.error?.code,value?.info?.error?.code,value?.cause?.code];
  if(codes.some(code=>code===4001 || code==='4001' || code==='ACTION_REJECTED'))return new GenerationConsentSigningError('WALLET_REJECTED');
  if(codes.some(code=>code===-32002 || code==='-32002'))return new GenerationConsentSigningError('WALLET_PENDING');
  return new GenerationConsentSigningError(connecting?'WALLET_UNAVAILABLE':'SIGNING_FAILED');
}

@Injectable({providedIn:'root'})
export class GenerationConsentService {
  private readonly http=inject(HttpClient);
  private readonly session=inject(AdminSessionService);
  private readonly wallet=inject(EvmWalletService);
  private readonly governance=inject(GenerationGovernanceService);
  private readonly base=environment.faucetApi+'/admin/generation/consents';
  private headers(){return new HttpHeaders({Authorization:`Bearer ${this.session.requireJwt()}`});}
  async list(linkedPackage?:string):Promise<GenerationConsentReview[]> {
    const headers=this.headers();
    const value=await firstValueFrom(this.http.get<{generationId:string;network:string;reviews:GenerationConsentReview[]}>(this.base,{headers}).pipe(timeout(20_000)));
    if(value.generationId!==deploymentGeneration() || value.network!=='testnet11' || !Array.isArray(value.reviews) || value.reviews.length>50)
      throw new Error('Approval history belongs to another generation.');
    const reviews=value.reviews.map(validateGenerationConsent);
    if(!linkedPackage || !/^0x[0-9a-f]{64}$/.test(linkedPackage) || reviews.some(r=>r.packageId===linkedPackage))return reviews;
    // The recent history can roll past a review while its recipient is away.
    try {
      const saved=await firstValueFrom(this.http.get<GenerationConsentReview>(`${this.base}/${linkedPackage}`,{headers}).pipe(timeout(20_000)));
      const review=validateGenerationConsent(saved);
      if(review.packageId!==linkedPackage || review.network!==value.network || review.generationId!==value.generationId)
        throw new Error('The response belongs to a different administrator review.');
      return [review,...reviews];
    } catch(error) {
      if(error instanceof HttpErrorResponse && (error.status===403 || error.status===404))return reviews;
      throw error;
    }
  }
  async prepare(request:GenerationConsentRequest,reviewedCollection=false):Promise<GenerationConsentReview> {
    request=snapshotGenerationReview(request);
    const expected={generationId:request.generationId,requestKey:request.requestKey,kind:request.kind,
      coadministratorSlot:request.coadministratorSlot,expectedInputs:{...request.expectedInputs,components:request.expectedInputs.components??{}},
      feeCapMojos:request.feeCapMojos,proposalKind:request.proposalKind??null,upgrade:request.upgrade??null,
      parameters:request.parameters??null,scope:request.scope??null,
      ...(request.grant ? {grant:request.grant} : {}),
      ...(request.statutes ? {statutes:request.statutes} : {}),
      ...(request.redemption ? {redemption:request.redemption} : {}),
      ...(request.mintReviewId ? {mintReviewId:request.mintReviewId} : {})};
    const path=reviewedCollection?'/collection-valuation/prepare':'/prepare';
    const review=validateGenerationConsent(await firstValueFrom(this.http.post<GenerationConsentReview>(this.base+path,request,
      {headers:this.headers()}).pipe(timeout(65_000))));
    if(review.requestKey!==request.requestKey || review.kind!==request.kind || review.coadministratorSlot!==request.coadministratorSlot ||
      review.requestDigest!==sha256(toUtf8Bytes(canonicalConsent(expected))) ||
      Number(review.feeCapMojos)!==request.feeCapMojos || ['registry','governance','holdings'].some(k=>
        review.expectedInputs[k as 'registry']!==request.expectedInputs[k as 'registry']) ||
      JSON.stringify(review.expectedInputs.components??{})!==JSON.stringify(request.expectedInputs.components??{}))
      throw new Error('Prepared approval differs from your selected action.');
    return review;
  }
  async sign(source:GenerationConsentReview):Promise<GenerationConsentReview> {
    const review=validateGenerationConsent(source),slot=this.session.authoritySlot(),key=this.session.pubkey();
    const challenge=review.challenges.find(c=>c.slot===slot);
    if(!challenge || challenge.publicKey!==key || deploymentGeneration()!==review.generationId ||
      review.stage==='EXPIRED' || review.expiresAt<=Math.floor(Date.now()/1000) || review.signatures.some(s=>s.slot===slot))
      throw new GenerationConsentSigningError('REVIEW_CHANGED');
    const expectedAddress=computeAddress(challenge.publicKey);
    const assertCurrent=()=>{
      if(this.session.authoritySlot()!==slot || this.session.pubkey()!==key || deploymentGeneration()!==review.generationId ||
        review.expiresAt<=Math.floor(Date.now()/1000))throw new GenerationConsentSigningError('REVIEW_CHANGED');
      if(this.wallet.address()?.toLowerCase()!==expectedAddress.toLowerCase())
        throw new GenerationConsentSigningError('WRONG_ACCOUNT',expectedAddress);
    };
    // The authenticated session survives reload; the provider connection does not.
    // Reconnect only from this explicit sign action, never from status polling.
    if(!this.wallet.address()){
      if(!this.wallet.hasInjectedProvider())throw new GenerationConsentSigningError('WALLET_UNAVAILABLE');
      try{await this.wallet.connectInjected();}catch(error){throw consentWalletFailure(error,true);}
    }
    assertCurrent();
    let signature:string;
    try{signature=await this.wallet.signAuthorityV3ChiaAction(challenge.typedData,{coinId:challenge.coinId,
      delegatedPuzzleHash:challenge.delegatedPuzzleHash,compressedPubkey:challenge.publicKey});}
    catch(error){throw consentWalletFailure(error,false);}
    assertCurrent();
    const value=validateGenerationConsent(await firstValueFrom(this.http.post<GenerationConsentReview>(
      `${this.base}/${review.packageId}/sign`,{signature},{headers:this.headers()}).pipe(timeout(25_000))));
    if(value.packageId!==review.packageId)throw new Error('Returned approval differs from the saved review.');
    return value;
  }
  async preparePause(review:GenerationConsentReview):Promise<GenerationOperationStatus> {
    validateGenerationConsent(review);
    const op=await firstValueFrom(this.http.post<GenerationOperationStatus>(`${this.base}/${review.packageId}/prepare-pause`,{},
      {headers:this.headers()}).pipe(timeout(45_000)));
    // Shared operation validation and identity-preserving receipt checks.
    return this.governance.validateReceipt(op);
  }
}
