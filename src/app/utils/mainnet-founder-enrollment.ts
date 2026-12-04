import type { Eip712TypedData } from '../services/solslot-api.service';

export const CHIA_MAINNET_GENESIS = '0xccd5bb71183532bff220ba46c268991a3ff07eb358e8255a65c30a2dce0e5fbb';
export const MAINNET_FOUNDER_TYPE = 'SolslotMainnetFounderEnrollment';
export interface FounderPins {
  network: string; generation: string | null; ceremony: string; release: string; walletChain: number;
}
const hex32=(v:unknown): v is string=>typeof v==='string' && /^0x[0-9a-f]{64}$/.test(v) && !/^0x0+$/.test(v);
const fields=(pairs:string[])=>pairs.map(pair=>{const [name,type]=pair.split(' ');return {name,type};});
const keys=(v:object,expected:string[])=>Object.keys(v).sort().join('|')===expected.sort().join('|');
const schemaMatches=(a:{name:string;type:string}[], b:{name:string;type:string}[])=>Array.isArray(a)&&a.length===b.length&&a.every((f,i)=>f&&keys(f,['name','type'])&&f.name===b[i].name&&f.type===b[i].type);

export function validateMainnetFounder(data:Eip712TypedData,p:FounderPins,address:string,slot:number,now:number):void {
  const m=data?.message,d=data?.domain,t=data?.types;
  const domainFields=fields(['name string','version string','chainId uint256','salt bytes32']);
  const messageFields=fields(['ceremonyId bytes32','slot uint8','wallet address','nonce bytes32',
    'expiresAt uint64','network string','chiaGenesisChallenge bytes32','releaseHash bytes32']);
  if (p.network!=='mainnet'||!hex32(p.generation)||!hex32(p.release)||!hex32(p.ceremony)||
      ![1,8453].includes(p.walletChain)||!/^0x[0-9a-fA-F]{40}$/.test(address)||/^0x0+$/.test(address)||
      ![1,2,3].includes(slot)||data.primaryType!==MAINNET_FOUNDER_TYPE||
      !d||!m||!t||!keys(d,domainFields.map(f=>f.name))||!keys(m,messageFields.map(f=>f.name))||
      !keys(t,['EIP712Domain',MAINNET_FOUNDER_TYPE])||!schemaMatches(t['EIP712Domain'],domainFields)||
      !schemaMatches(t[MAINNET_FOUNDER_TYPE],messageFields)||d.name!=='Solslot Protocol'||d.version!=='2'||
      d.chainId!==p.walletChain||d.salt!==p.generation||m['ceremonyId']!==p.ceremony||
      m['network']!==p.network||m['chiaGenesisChallenge']!==CHIA_MAINNET_GENESIS||m['releaseHash']!==p.release||
      m['slot']!==slot||typeof m['wallet']!=='string'||m['wallet'].toLowerCase()!==address.toLowerCase()||
      !hex32(m['nonce'])||!Number.isSafeInteger(m['expiresAt'])||Number(m['expiresAt'])<=now)
    throw new Error('This invitation does not match the active mainnet release and wallet. No enrollment was recorded.');
}
