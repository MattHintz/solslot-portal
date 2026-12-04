import { validateMainnetFounder, CHIA_MAINNET_GENESIS, MAINNET_FOUNDER_TYPE } from './mainnet-founder-enrollment';
import type { Eip712TypedData } from '../services/solslot-api.service';

describe('production founder wallet enrollment',()=>{
  const h=(pair:string)=>'0x'+pair.repeat(32), now=1800000000, wallet='0x'+'77'.repeat(20);
  const pins={network:'mainnet',generation:h('44'),ceremony:h('22'),release:h('55'),walletChain:8453};
  const fields=(pairs:string[])=>pairs.map(pair=>{const [name,type]=pair.split(' ');return {name,type};});
  function envelope():Eip712TypedData {
    return {domain:{name:'Solslot Protocol',version:'2',chainId:8453,salt:pins.generation},
      primaryType:MAINNET_FOUNDER_TYPE,types:{
        EIP712Domain:fields(['name string','version string','chainId uint256','salt bytes32']),
        [MAINNET_FOUNDER_TYPE]:fields(['ceremonyId bytes32','slot uint8','wallet address','nonce bytes32','expiresAt uint64',
          'network string','chiaGenesisChallenge bytes32','releaseHash bytes32'])},
      message:{ceremonyId:pins.ceremony,slot:1,wallet,nonce:h('33'),expiresAt:2000000000,
        network:'mainnet',chiaGenesisChallenge:CHIA_MAINNET_GENESIS,releaseHash:pins.release}};
  }
  it('checks the selected production profile and connected wallet',()=>{
    const data=envelope();
    expect(()=>validateMainnetFounder(data,pins,wallet,1,now)).not.toThrow();
    for(const profile of [{...pins,release:''},{...pins,generation:null},{...pins,network:'testnet11'},
      {...pins,release:h('66')},{...pins,ceremony:h('88')},{...pins,walletChain:1}])
      expect(()=>validateMainnetFounder(data,profile,wallet,1,now)).toThrow();
    expect(()=>validateMainnetFounder(data,pins,'0x'+'11'.repeat(20),1,now)).toThrow();
    expect(()=>validateMainnetFounder(data,pins,wallet,2,now)).toThrow();
    expect(()=>validateMainnetFounder(data,pins,wallet,1,2000000000)).toThrow();
  });
  it('rejects a different message, additional instructions, or another chain',()=>{
    for(const [key,value] of Object.entries({network:'testnet11',extra:'x',nonce:h('00'),chiaGenesisChallenge:h('88')})){
      const d=envelope();d.message[key]=value;
      expect(()=>validateMainnetFounder(d,pins,wallet,1,now)).toThrow();
    }
    const d=envelope();d.primaryType='SolslotGenesisPlan';
    expect(()=>validateMainnetFounder(d,pins,wallet,1,now)).toThrow();
    const other=envelope();other.types[MAINNET_FOUNDER_TYPE].reverse();
    expect(()=>validateMainnetFounder(other,pins,wallet,1,now)).toThrow();
  });
});
