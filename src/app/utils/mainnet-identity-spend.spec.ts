import fixture from './native-admin-review.fixture.json';
import {validateSelectedConsent,ConfirmedAdminPins} from './generation-consent-review';
import {initializeVerifiedChiaRuntime,verifiedChiaRuntime} from './verified-chia-runtime';
import {verifyIdentitySpend,NativeIdentityChallenge} from './mainnet-identity-spend';
import type {GenerationConsentReview} from '../services/generation-consent.service';

const v=fixture as unknown as GenerationConsentReview;
const h='0x'+'99'.repeat(32);
const p:ConfirmedAdminPins={generation:v.generationId,anchor:h,preparation:h,source:v.sourceManifestHash,authority:v.authorityLauncherId,identities:v.identityLauncherIds,daily:[...v.challenges.map(c=>c.publicKey),'0x'+'aa'.repeat(48)]};
const spend=(c:NativeIdentityChallenge)=>verifyIdentitySpend(c,v.identityCoins[c.slot],v.authorityPuzzleHash,v.authorityDelegatedHash,verifiedChiaRuntime());
describe('Mainnet administrator identity spend from Chia consensus simulation',()=>{
  beforeAll(async()=>{await initializeVerifiedChiaRuntime();});
  it('validates both complete singleton spends and independently verifies the nine emitted conditions',()=>{
    const r=validateSelectedConsent(v,p);
    for(const c of r.challenges){const x=spend(c as unknown as NativeIdentityChallenge);expect(x.publicKey).toBe(c.publicKey);expect(x.coinSpend.coin).toEqual(v.identityCoins[c.slot]);}
  });
  it('rejects a mismatched deployment, source, key, action or network',()=>{
    for(const b of [{source:h},{generation:h},{authority:h},{daily:[p.daily[1],p.daily[0],p.daily[2]]}])expect(()=>validateSelectedConsent(v,{...p,...b})).toThrow();
    expect(()=>validateSelectedConsent({...v,network:'testnet11'},p)).toThrow();
    expect(()=>validateSelectedConsent({...v,authorityDelegatedHash:h},p)).toThrow();
  });
  it('rejects an additional spend, a changed puzzle or solution, signing domain or recipient',()=>{
    const c=v.challenges[0] as unknown as NativeIdentityChallenge,s=c.coinSpends[0];
    for(const b of [{coinSpends:[s,s]},{signingMessage:h},{delegatedPuzzleHash:h},{publicKey:p.daily[1]},
      {coinSpends:[{...s,solution:'0x80'}]},{coinSpends:[{...s,puzzle_reveal:'0x01'}]},
      {coinSpends:[{...s,coin:{...s.coin,puzzle_hash:h}}]}])expect(()=>spend({...c,...b})).toThrow();
  });
});
