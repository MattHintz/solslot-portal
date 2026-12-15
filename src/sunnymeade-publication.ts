import {getBytes,sha256,toUtf8Bytes,TypedDataEncoder} from 'ethers';
import {atom,ClvmData,joinBytes,list,pair,uintAtom} from './app/utils/strict-clvm';
import {snapshotGenerationReview} from './app/utils/generation-sgt-review';
import {coinId} from './app/utils/chia-hash';
import {canonicalConsent,ConfirmedAdminPins,MAINNET_AD} from './app/utils/generation-consent-review';
import {GenerationConsentReview} from './app/services/generation-consent.service';
import {check,collection,digest as hash,expiresAt,generation,inspectFile} from './mainnet-edition-check';

// Dedicated domain for the first 100-row Mainnet bill. Do not add it to the test mint switch.
const government='0xf6f6d128602e130744355b80d69d0ecf93008be551f91c9d4c1e2acd0c1c1961';
const projected='0xa344352b84cdd6bd938f22a5eec8dc7b007cfbeeb6ae409220e8eaae8efecd8d';
const minTime=1797288057;
export const openBefore=expiresAt-259200;
export type Source=NonNullable<ReturnType<typeof inspectFile>['hashes']>;
export type Publication=Pick<GenerationConsentReview,'challenges'|'authorityCoin'|'authorityLauncherId'|
  'authorityCoinId'|'authorityPuzzleHash'|'authorityInnerHash'|'authorityDelegatedHash'|'targetPuzzleHash'|
  'sourceManifestHash'|'identityLauncherIds'|'identityCoins'|'identityCustodies'|'identityPuzzles'> & {
  schema:string;kind:string;generationId:string;collectionId:string;network:string;sourceSha256:string;editionHash:string;
  billHash:string;proposalId:string;issuedAt:number;expiresAt:number;openBefore:number;votingSeconds:number;
  governanceLauncher:string;governanceInner:string;governanceNonce:number;eligibleSupply:number;eligibleTotal:number;holdingsRoot:string;
};
export type Receipt={packageId:string;publication:Publication;seats:number[];checkedAt:number};
export type Command={source:Source;action:'prepare'|'read'|'sign';prior?:Receipt;current:()=>boolean};
export type PublicationSeat={slot:number;source:Source;invoke:(cmd:Command)=>Promise<Receipt>};

const ADMIN_ACTION='0xece0bc9183193a0d17fd62ef41c68a900e6481c13a5dff5b708b17b3a7e0923b';
const IDENTITY_ACTION='0x37d216ee6ed5a4488e73fe3e8eb4294f19a1154faacb17c095220b40df972b94';
const SINGLETON='0x7faa3253bfddd1e0decb0906b2dc6247bbc4cf608f58345d173adb63e8b47c9f';
const LAUNCHER='0xeff07522495060c066f66f32acc2a77e3a3e737aca8baea4d1a64ea4cdc13da9';
const uint=(n:unknown):n is number=>typeof n==='number' && Number.isSafeInteger(n) && n>=0;
const a=(s:string)=>{check(hash(s));return atom(getBytes(s));};
const n=(v:number)=>{check(uint(v));return atom(uintAtom(BigInt(v)));};
const t=(s:string)=>atom(new TextEncoder().encode(s));
const nil=()=>atom(new Uint8Array());
const hp=(l:string,r:string)=>sha256(joinBytes([Uint8Array.of(2),getBytes(l),getBytes(r)]));
const hl=(items:string[])=>items.reduceRight((tail,head)=>hp(head,tail),nil().hash);
function curryHashes(module:string,args:string[]):string {
  let env=n(1).hash;
  for(let i=args.length-1;i>=0;i--)env=hl([n(4).hash,hp(n(1).hash,args[i]),env]);
  return hl([n(2).hash,hp(n(1).hash,module),env]);
}
function curry(module:string,args:ClvmData[]):string {return curryHashes(module,args.map(v=>v.hash));}
function structure(id:string):ClvmData {return pair(a(SINGLETON),pair(a(id),a(LAUNCHER)));}
export function sameSource(a:Source,b:Source){
  return !!a && !!b && [a.sourceSha256,a.editionHash,a.billHash,a.termsDigest].every(hash) &&
    a.sourceSha256===b.sourceSha256 && a.editionHash===b.editionHash && a.billHash===b.billHash && a.termsDigest===b.termsDigest;
}

export function verifyPublication(raw:unknown,main:ConfirmedAdminPins,source:Source,now:number){
  const data=snapshotGenerationReview(raw) as Receipt;
  const r=data.publication;
  check(data && r && r.schema==='solslot.sunnymeade.publication.v1' && main.generation===generation &&
    r.generationId===generation && r.network==='mainnet' && r.collectionId===collection && r.kind==='PUBLICATION_APPROVAL' &&
    r.votingSeconds===259200 && r.governanceNonce===1 && r.governanceLauncher===government && r.governanceInner===projected &&
    r.openBefore===openBefore && r.issuedAt>=minTime && r.issuedAt<=data.checkedAt && data.checkedAt<=now &&
    now-data.checkedAt<=30 && r.expiresAt===r.issuedAt+86400 && now<r.expiresAt && now<openBefore &&
    r.sourceSha256===source.sourceSha256 && r.editionHash===source.editionHash && r.billHash===source.billHash &&
    sameSource(source,source) && Array.isArray(data.seats) && ['[]','[0]','[1]','[0,1]'].includes(JSON.stringify(data.seats)) &&
    sha256(toUtf8Bytes(canonicalConsent(r)))===data.packageId);
  check(r.eligibleSupply>0 && r.eligibleSupply<=r.eligibleTotal && r.eligibleTotal===1000000);
  const bill=list([t('MINT_MAINNET_EDITION'),a(collection),a(r.editionHash),n(100)]);
  check(bill.hash===r.billHash && list([t('HOLDER_PROPOSAL_V2'),a(generation),n(1),bill,
    list([a(r.holdingsRoot),n(r.eligibleSupply),n(r.eligibleTotal)]),n(259200)]).hash===r.proposalId);
  check(curryHashes(SINGLETON,[structure(government).hash,projected])===r.targetPuzzleHash);
  check([main.source,main.preparation,main.anchor].every(hash) && r.sourceManifestHash===main.source &&
    main.daily.length===3 && new Set(main.daily).size===3 && hash(main.authority) && r.authorityLauncherId===main.authority &&
    r.identityLauncherIds.length===3 && r.identityLauncherIds.every((v,i)=>v===main.identities[i] && hash(v)) &&
    r.identityCoins.length===3 && r.identityCustodies.length===3 && r.identityPuzzles.length===3 &&
    r.identityCustodies.every(hash) && r.identityPuzzles.every(hash));
  const coin=r.authorityCoin;
  check(coin.amount===1 && hash(coin.parent_coin_info) && coin.puzzle_hash===r.authorityPuzzleHash &&
    coinId(coin.parent_coin_info,coin.puzzle_hash,coin.amount)===r.authorityCoinId && hash(r.authorityInnerHash) &&
    curryHashes(SINGLETON,[structure(r.authorityLauncherId).hash,r.authorityInnerHash])===coin.puzzle_hash);
  r.identityCoins.forEach((c,i)=>check(c.amount===2*i+3 && hash(c.parent_coin_info) && c.puzzle_hash===r.identityPuzzles[i] &&
    curryHashes(SINGLETON,[structure(r.identityLauncherIds[i]).hash,r.identityCustodies[i]])===c.puzzle_hash));
  const delegated=curry(ADMIN_ACTION,[a(generation),a(r.targetPuzzleHash),t(r.kind),a(r.proposalId),n(r.issuedAt),n(r.expiresAt)]);
  check(delegated===r.authorityDelegatedHash && r.challenges.length===2 && r.challenges[0].slot===0 && r.challenges[1].slot===1);
  for(const c of r.challenges){
    const i=c.slot,coin=r.identityCoins[i];
    const native=(c as any).signerType==='chia_bls';
    check(c.publicKey===main.daily[i]);
    check((native?/^0x[0-9a-f]{96}$/.test(c.publicKey):/^0x0[23][0-9a-f]{64}$/.test(c.publicKey) && hash(c.digest)) && hash(c.coinId) &&
      c.coinId===coinId(coin.parent_coin_info,coin.puzzle_hash,coin.amount));
    const action=curry(IDENTITY_ACTION,[n(2),a(r.identityCustodies[i]),a(r.authorityPuzzleHash),a(delegated),nil(),nil(),a(coin.puzzle_hash),n(coin.amount)]);
    check(c.delegatedPuzzleHash===action);
    if(native){
      check(c.typedData===null && c.digest===null && (c as any).signingMessage===action+c.coinId.slice(2)+MAINNET_AD.slice(2) &&
        Array.isArray((c as any).coinSpends) && (c as any).coinSpends.length===1 && canonicalConsent((c as any).coinSpends[0].coin)===canonicalConsent(coin));
      continue;
    }
    const typed={domain:{name:'Chia Coin Spend',version:'1',salt:MAINNET_AD},primaryType:'ChiaCoinSpend',
      types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'salt',type:'bytes32'}],
        ChiaCoinSpend:[{name:'coin_id',type:'bytes32'},{name:'delegated_puzzle_hash',type:'bytes32'}]},
      message:{coin_id:c.coinId,delegated_puzzle_hash:action}};
    check(canonicalConsent(c.typedData)===canonicalConsent(typed));
    const types={...c.typedData.types};delete types['EIP712Domain'];
    check(c.typedData.message['coin_id']===c.coinId && c.typedData.message['delegated_puzzle_hash']===action &&
      TypedDataEncoder.hash(c.typedData.domain,types,c.typedData.message)===c.digest);
  }
  return data;
}
