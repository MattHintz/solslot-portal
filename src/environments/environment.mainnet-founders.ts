import { environment as base } from './environment.prod';
import { pins } from './founder-build-pins';

export const environment = {
  ...base, chiaNetwork: 'mainnet' as 'mainnet' | 'testnet11',
  faucetApi: '/genesis-admin/mainnet/api', coinsetRpc: '', legacyRecallApi: '',
  walletConnectProjectId: '39a4cf693bee7a9bd2d12614067e1f08', googleVaultEnabled: false, googleOAuthClientId: '',
  eip712ChainId: pins.chain, authorityEvmChainId: pins.chain,
  chiaAggSigMeAdditionalData: 'ccd5bb71183532bff220ba46c268991a3ff07eb358e8255a65c30a2dce0e5fbb',
  founderEnrollment: {ceremony: pins.ceremony, release: pins.release},
  solslotProtocol: {...base.solslotProtocol, generationId: pins.ceremony, governanceVotingWindowSeconds: 72*3600},
  zkPassport: {...base.zkPassport, evmChainId: pins.chain}
};
