import {sha256,toUtf8Bytes} from 'ethers';
import {pins} from '../../environments/founder-build-pins';

type OpeningGrant = {generation:string; proposalId:string; holderCoin:string; feeMojos:number;
  changeMojos:number; sourceAmountMojos:number; expiresAt:number; changeAddress:string};
type PrivateValuation = {requestDigest:string; sponsorship?:OpeningGrant};
const selected = (pins as {valuation?:PrivateValuation}).valuation;
const grant = selected?.sponsorship;

export const openingSponsor = {
  publicationDigest: '0xfa6cd499bcd10c0de6f2de5f4cfbc5fd64eff06372b97bac2fb6120c8bc7915e',
  holding: grant?.holderCoin,
  fee: grant?.feeMojos,
  terms: grant,
} as const;

export function sponsoredPublication(digest:string, generation:string, proposal:string|null|undefined):boolean {
  return !!grant && sha256(toUtf8Bytes(JSON.stringify(grant,Object.keys(grant).sort()))) ===
    '0x187ab6914a6528ea73de748c8f802cdf897ddf07f6e3b37fa8e2f8fa64cfc2f3' && selected?.requestDigest === openingSponsor.publicationDigest &&
    digest === selected.requestDigest && generation === grant.generation && proposal === grant.proposalId &&
    Number.isSafeInteger(grant.feeMojos) && grant.feeMojos>0 && grant.sourceAmountMojos-grant.changeMojos===grant.feeMojos;
}

export function ballotFee(scope:{feeCapMojos:number;publicationDigest?:string;generation:string;proposal:string},kind:string):number {
  if (scope.publicationDigest === openingSponsor.publicationDigest) {
    if (!grant || !sponsoredPublication(scope.publicationDigest,scope.generation,scope.proposal) || scope.feeCapMojos!==grant.feeMojos) return -1;
    return kind==='OPEN_PROPOSAL' ? grant.feeMojos : 0;
  }
  return scope.feeCapMojos<=1_000_000_000 ? scope.feeCapMojos : -1;
}
