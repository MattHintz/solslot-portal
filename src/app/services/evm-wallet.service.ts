import type { FounderAllocation, PreparedFounderAllocation } from './admin-launch.service';
import { expectedBaseRecipient } from '../utils/founder-allocation-review';
import { MAINNET_FOUNDER_TYPE, validateMainnetFounder } from '../utils/mainnet-founder-enrollment';
import { InjectedEthereum } from './browser-wallets';
import {FinalLaunchStatus} from './generation-final-launch.service';
import {validateFinalLaunchSignature} from '../utils/generation-final-launch-review';
import { deploymentGeneration } from '../utils/deployment-generation';
import { validateRecipientAcknowledgement } from '../utils/recipient-acknowledgement';
import type { RecipientConsentReview } from './generation-recipients.service';
import { GenerationSgtContext,GenerationSgtRequest,inspectGenerationSgt,snapshotGenerationReview } from '../utils/generation-sgt-review';
import { Injectable, signal, computed } from '@angular/core';
import EthereumProvider from '@walletconnect/ethereum-provider';
import {
  BrowserProvider,
  Eip1193Provider,
  SigningKey,
  TypedDataEncoder,
  computeAddress,
  getAddress,
  getBytes,
  isHexString,
  verifyTypedData,
} from 'ethers';
import { environment } from '../../environments/environment';
import { TESTNET11_GENESIS_CHALLENGE_HEX } from './eip712-leaf-hash.service';
import { Eip712TypedData } from './solslot-api.service';

const WALLET_CONNECT_PROMPT_TIMEOUT_MS = 45_000;
// WalletConnect v2 validates request expiry as 300..604800 seconds.
// Keep the local UX timeout shorter, but publish requests with the protocol minimum.
const WALLET_CONNECT_REQUEST_EXPIRY_SECONDS = 300;
const EVM_SIGNATURE_PROMPT_TIMEOUT_MS = 180_000;
const EVM_WALLETCONNECT_STORAGE_PREFIX = 'solslot-admin-v2';
const EVM_WALLETCONNECT_SIGNING_METHODS = ['eth_signTypedData', 'eth_signTypedData_v4'];
const EVM_WALLETCONNECT_TRANSACTION_METHOD = 'eth_sendTransaction';
const BASE_SEPOLIA_CHAIN_ID = 84532;
function selectedAuthorityChain(): number {
  const chainId = environment.authorityEvmChainId;
  if (chainId !== 8453 && chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error('The Base authority network is not configured.');
  }
  return chainId;
}
const EVM_WALLETCONNECT_KNOWN_RPC_MAP: Record<number, string> = {
  11155111: 'https://ethereum-sepolia-rpc.publicnode.com',
  [BASE_SEPOLIA_CHAIN_ID]: 'https://sepolia.base.org',
  8453: 'https://mainnet.base.org',
};
type EvmWalletConnectOptionalChainsMode = 'solslot' | 'none';
export interface EvmWalletConnectOptions {
  optionalChains?: EvmWalletConnectOptionalChainsMode;
  resetSession?: boolean;
}

export interface BaseSepoliaTransaction {
  chainId: number | string;
  to: string;
  value: string;
  data: string;
}

export interface AuthorityV3SafeTransaction {
  to: string;
  value: number | string;
  data: string;
  operation: number | string;
  safeTxGas: number | string;
  baseGas: number | string;
  gasPrice: number | string;
  gasToken: string;
  refundReceiver: string;
  nonce: number | string;
}

/**
 * EVM wallet service.
 *
 * Connects to either an injected provider (MetaMask, Coinbase Wallet, Rabby) or
 * to a remote wallet via WalletConnect v2.  Exposes a reactive state signal +
 * helpers for signing the Solslot registration EIP-712 message and recovering
 * the signer's 33-byte compressed secp256k1 public key.
 *
 * The recovered pubkey is what we curry into the vault singleton as OWNER_PUBKEY
 * (AUTH_TYPE_SECP256K1 = 3).  It is purely derived from the signature — the
 * wallet never exposes it directly.
 */
@Injectable({ providedIn: 'root' })
export class EvmWalletService {
  /** Reactive connection state. */
  private readonly _state = signal<EvmState>({ kind: 'disconnected' });
  readonly state = this._state.asReadonly();

  readonly address = computed(() => {
    const s = this._state();
    return s.kind === 'connected' ? s.address : null;
  });
  readonly isConnected = computed(() => this._state().kind === 'connected');
  readonly connectionKind = computed(() => {
    const s = this._state();
    return s.kind === 'connected' ? s.connection : null;
  });

  private eip1193: Eip1193Provider | null = null;
  private unbindInjected?: () => void;
  private wcProvider: EthereumProvider | null = null;
  private wcInitPromise: Promise<EthereumProvider> | null = null;
  private wcOptionalChainsMode: EvmWalletConnectOptionalChainsMode | null = null;
  private wcDebugUnsubscribers: Array<() => void> = [];

  /** True when an injected EVM provider is available (MetaMask, etc.). */
  hasInjectedProvider(): boolean {
    return typeof window !== 'undefined' && !!(window as WindowWithEth).ethereum;
  }

  /**
   * Connect via injected provider (window.ethereum).  Triggers the wallet's
   * permission modal.  Throws on rejection.
   */
  async connectInjected(selected?: InjectedEthereum, signal?: AbortSignal): Promise<string> {
    const eth = selected ?? (window as WindowWithEth).ethereum;
    signal?.throwIfAborted();
    if (!eth) throw new Error('No injected EVM wallet detected (MetaMask, Coinbase, etc.)');

    const accounts = (await withWalletPromptTimeout(
      eth.request({
        method: 'eth_requestAccounts',
      }) as Promise<unknown>,
      WALLET_CONNECT_PROMPT_TIMEOUT_MS,
      'Browser EVM wallet did not respond. Choose the wallet again or use WalletConnect.',
      signal,
    )) as string[];
    signal?.throwIfAborted();
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw new Error('Wallet returned no accounts');
    }
    const address = getAddress(accounts[0]);
    this.eip1193 = eth as unknown as Eip1193Provider;
    this._state.set({ kind: 'connected', address, connection: 'injected' });
    this.bindInjectedEvents(eth);
    return address;
  }

  /** A v4-only session with a single Base account, negotiated by the administrator desk. */
  async connectMainnetPairedProvider(eth:InjectedEthereum):Promise<string>{
    if(!eth || environment.chiaNetwork!=='mainnet'||environment.eip712ChainId!==8453)throw new Error('Base mainnet connection required.');
    const address=await this.connectInjected(eth);
    if(this.eip1193!==eth || (await eth.request({method:'eth_chainId'}))!=='0x2105')throw new Error('The selected Base wallet changed.');
    this._state.set({kind:'connected',address,connection:'paired-base'});return address;
  }
  forgetAdminProvider(){this.handleDisconnect();}

  /**
   * Connect via WalletConnect v2.  Opens the WC QR modal in desktop browsers.
   * Requires `environment.walletConnectProjectId` to be set.
   */
  async connectWalletConnect(options: EvmWalletConnectOptions = {}): Promise<string> {
    const projectId = environment.walletConnectProjectId;
    if (!projectId) {
      throw new Error(
        'WalletConnect projectId is not configured.  Set environment.walletConnectProjectId ' +
          'to a value from https://cloud.walletconnect.com',
      );
    }
    const optionalChainsMode = normalizeOptionalChainsMode(options.optionalChains);
    if (options.resetSession || this.wcOptionalChainsMode !== optionalChainsMode) {
      await this.resetWalletConnectProvider();
      this.clearWalletConnectStorage();
    }

    this.debugWalletConnect('connect:start', {
      optionalChainsMode,
      resetSession: !!options.resetSession,
    });
    try {
      return await this.connectWalletConnectOnce(optionalChainsMode);
    } catch (e) {
      this.debugWalletConnect('connect:error', debugErrorInfo(e));
      if (!isWalletConnectRecoverableError(e)) {
        throw e;
      }
      await this.resetWalletConnectProvider();
      this.clearWalletConnectStorage();
      this.debugWalletConnect('connect:retry-after-clear', { optionalChainsMode });
      try {
        return await this.connectWalletConnectOnce(optionalChainsMode);
      } catch (retryError) {
        this.debugWalletConnect('connect:retry-error', debugErrorInfo(retryError));
        await this.resetWalletConnectProvider();
        this.clearWalletConnectStorage();
        throw new Error(walletConnectRelayErrorMessage(retryError));
      }
    }
  }

  private async connectWalletConnectOnce(
    optionalChainsMode: EvmWalletConnectOptionalChainsMode,
  ): Promise<string> {
    const provider = await this.getOrInitWcProvider(optionalChainsMode);
    this.debugWalletConnect('connect:provider-ready', this.walletConnectSessionDebugInfo());
    await withWalletPromptTimeout(
      provider.connect({ chains: [evmWalletConnectRequiredChainId()] }),
      WALLET_CONNECT_PROMPT_TIMEOUT_MS,
      'WalletConnect did not respond. Close the modal, then retry with a fresh QR code.',
    );
    this.debugWalletConnect(
      'connect:provider-connect-resolved',
      this.walletConnectSessionDebugInfo(),
    );
    const accounts = provider.accounts || [];
    if (accounts.length === 0) {
      throw new Error('WalletConnect returned no accounts');
    }
    const address = getAddress(accounts[0]);
    this.unbindInjected?.();
    this.eip1193 = provider as unknown as Eip1193Provider;
    this._state.set({ kind: 'connected', address, connection: 'walletconnect' });
    return address;
  }

  private async getOrInitWcProvider(
    optionalChainsMode: EvmWalletConnectOptionalChainsMode,
  ): Promise<EthereumProvider> {
    if (this.wcProvider) return this.wcProvider;
    if (this.wcInitPromise) return this.wcInitPromise;
    this.wcOptionalChainsMode = optionalChainsMode;

    this.wcInitPromise = EthereumProvider.init({
      projectId: environment.walletConnectProjectId,
      customStoragePrefix: EVM_WALLETCONNECT_STORAGE_PREFIX,
      // The admin surface is bound to the frozen V2 Sepolia artifact. Requiring
      // that chain at session creation prevents a mainnet-only session from
      // appearing connected and failing later at the signature boundary.
      chains: [evmWalletConnectRequiredChainId()],
      methods: EVM_WALLETCONNECT_SIGNING_METHODS,
      optionalChains: evmWalletConnectOptionalChainIds(optionalChainsMode),
      rpcMap: evmWalletConnectRpcMap(optionalChainsMode),
      showQrModal: true,
      optionalMethods:
        optionalChainsMode === 'solslot'
          ? [...EVM_WALLETCONNECT_SIGNING_METHODS, EVM_WALLETCONNECT_TRANSACTION_METHOD]
          : EVM_WALLETCONNECT_SIGNING_METHODS,
      optionalEvents: ['accountsChanged', 'chainChanged'],
      metadata: {
        name: 'Solslot Portal',
        description: 'Solslot Protocol members portal — testnet',
        url: typeof window !== 'undefined' ? window.location.origin : 'https://solslot.com',
        icons: [],
      },
    }).then((p) => {
      this.wcProvider = p;
      p.on('disconnect', () => { if (this.eip1193 === p) this.handleDisconnect(); });
      p.on('accountsChanged', (...args: unknown[]) => {
        if (this.eip1193 !== p) return;
        const accounts = (args[0] as string[]) ?? [];
        this.debugWalletConnect('event:accountsChanged', {
          accounts: accounts.map(redactAddress),
        });
        if (accounts.length === 0) {
          this.handleDisconnect();
        } else {
          this._state.set({
            kind: 'connected',
            address: getAddress(accounts[0]),
            connection: 'walletconnect',
          });
        }
      });
      p.on('chainChanged', (...args: unknown[]) => {
        this.debugWalletConnect('event:chainChanged', { value: args[0] });
      });
      p.on('display_uri', () => {
        this.debugWalletConnect('event:display_uri', { redacted: true });
      });
      this.bindWalletConnectDebugEvents(p);
      return p;
    });
    return this.wcInitPromise;
  }

  private bindInjectedEvents(eth: InjectedEthereum): void {
    this.unbindInjected?.();
    const onAccounts = (...args: unknown[]) => {
      if (this.eip1193 !== eth) return;
      const accounts = (args[0] as string[]) ?? [];
      if (accounts.length === 0) {
        this.handleDisconnect();
      } else {
        this._state.set({
          kind: 'connected',
          address: getAddress(accounts[0]),
          connection: 'injected',
        });
      }
    };
    const onDisconnect = () => { if (this.eip1193 === eth) this.handleDisconnect(); };
    eth.on?.('accountsChanged', onAccounts);
    eth.on?.('disconnect', onDisconnect);
    this.unbindInjected = () => {
      eth.removeListener?.('accountsChanged', onAccounts);
      eth.removeListener?.('disconnect', onDisconnect);
      this.unbindInjected = undefined;
    };
  }

  private handleDisconnect(): void {
    this.unbindInjected?.();
    this._state.set({ kind: 'disconnected' });
    this.eip1193 = null;
  }

  async disconnect(): Promise<void> {
    await this.resetWalletConnectProvider();
    try {
      this.clearWalletConnectStorage();
    } catch {}
    this.handleDisconnect();
  }

  private async resetWalletConnectProvider(): Promise<void> {
    const provider = this.wcProvider;
    this.wcDebugUnsubscribers.forEach((unsubscribe) => {
      try {
        unsubscribe();
      } catch {}
    });
    this.wcDebugUnsubscribers = [];
    this.wcProvider = null;
    this.wcInitPromise = null;
    this.wcOptionalChainsMode = null;
    if (provider) {
      try {
        await provider.disconnect();
      } catch {}
    }
  }

  private clearWalletConnectStorage(): void {
    const stores = [localStorage, sessionStorage];
    for (const s of stores) {
      const toRemove: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k && isWalletConnectStorageKey(k)) toRemove.push(k);
      }
      toRemove.forEach((k) => s.removeItem(k));
    }
  }

  /**
   * Sign an EIP-712 typed data payload.  Returns the 65-byte (r,s,v) signature
   * as a 0x-prefixed hex string.
   *
   * `typedData` must be a fully-formed EIP-712 structure matching
   * `SOLSLOT_VAULT_TYPEHASH_STRING` from solslot_puzzles/vault_driver.py:
   *   SolslotVaultSpend(bytes32 spend_case, bytes32 deed_launcher_id, bytes32 vault_coin_id)
   *
   * For vault registration we reuse the same typehash with `spend_case = 0x...REGISTER`
   * and `deed_launcher_id = vault_coin_id = zero_bytes32`.
   *
   * MetaMask enforces that `domain.chainId` equals the wallet's active chain —
   * otherwise it throws "Provided chainId X must match the active chainId Y".
   * We therefore request a network switch to the typed-data domain chain before
   * signing. The signature is never submitted as an Ethereum transaction, so no
   * gas is spent on that EVM chain.
   */
  async signTypedData(typedData: Eip712TypedData): Promise<string> {
    if(typedData.primaryType==='SolslotVaultSpend' && String(typedData.message['spend_case']).toLowerCase()==='0x67'+'00'.repeat(31))
      throw new Error('Review the exact SGT holding and action before requesting a wallet signature.');
    if (!this.eip1193) throw new Error('Not connected');
    const address = this.address();
    if (!address) throw new Error('Not connected');

    const domain = typedData.domain as unknown as {
      name?: string;
      version?: string;
      chainId?: number | string;
    };
    const targetChainId = Number(domain.chainId);
    const acceptedDomain =
      (domain.name === environment.eip712Name && domain.version === environment.eip712Version) ||
      (domain.name === 'Solslot Property Metadata' && domain.version === '1');
    if (!acceptedDomain || targetChainId !== environment.eip712ChainId) {
      throw new Error(
        `Refusing unrecognized Solslot EIP-712 data on chain ${environment.eip712ChainId}.`,
      );
    }
    return this.signTypedDataOnChain(typedData, targetChainId);
  }

  async signGenerationSgt(raw:GenerationSgtRequest,context:GenerationSgtContext,
    revalidate:()=>Promise<void>,network:'testnet11'|'mainnet'='testnet11'):Promise<string> {
    raw=snapshotGenerationReview(raw);context=snapshotGenerationReview(context);
    const provider=this.eip1193,address=this.address(),generation=deploymentGeneration();
    if(!provider || !address || context.owner.authType!==3 || address.toLowerCase()!==context.owner.address)
      throw new Error('Connect the reviewed EVM vault owner.');
    const chainId=network==='mainnet'?1:11155111;
    const intent=inspectGenerationSgt(raw,context,undefined,network),typed=intent.vaultTypedData!;
    const requireCurrent=()=>{
      if(provider!==this.eip1193 || address!==this.address() || generation!==deploymentGeneration())
        throw new Error('The wallet or deployment changed. Review the SGT action again.');
    };
    const beforeSigning=async()=>{
      requireCurrent();await revalidate();requireCurrent();inspectGenerationSgt(raw,context,undefined,network);
      if(this.connectionKind()!=='walletconnect'){
        const accounts=await provider.request({method:'eth_accounts'});
        const chain=await provider.request({method:'eth_chainId'});
        requireCurrent();
        if(!Array.isArray(accounts) || String(accounts[0]).toLowerCase()!==context.owner.address || Number(chain)!==chainId)
          throw new Error('The wallet account or signing network changed. Review the SGT action again.');
      }
    };
    const signature=await this.signTypedDataOnChain(typed,chainId,beforeSigning);
    requireCurrent();await revalidate();inspectGenerationSgt(raw,context,undefined,network);
    const {EIP712Domain:_domain,...types}=typed.types;
    if(verifyTypedData(typed.domain,types,typed.message,signature).toLowerCase()!==context.owner.address)
      throw new Error('The wallet signature does not match the reviewed owner.');
    return signature;
  }

  /**
   * Sign one reviewed nested Safe message for the sealed Base Sepolia
   * ownership handoff. This deliberately does not widen ``signTypedData``:
   * the Safe address, chain, primary type, field list, and message shape are
   * all checked at this boundary.
   */
  async signSafeMessage(typedData: Eip712TypedData, expectedSafe: string): Promise<string> {
    const domain = typedData.domain;
    const safe = getAddress(expectedSafe);
    const domainKeys = Object.keys(domain).sort();
    const typeKeys = Object.keys(typedData.types).sort();
    const messageKeys = Object.keys(typedData.message).sort();
    const safeTypes = typedData.types['SafeMessage'];
    if (
      Number(domain.chainId) !== selectedAuthorityChain() ||
      !domain.verifyingContract ||
      getAddress(domain.verifyingContract) !== safe ||
      JSON.stringify(domainKeys) !== JSON.stringify(['chainId', 'verifyingContract']) ||
      JSON.stringify(typeKeys) !== JSON.stringify(['SafeMessage']) ||
      typedData.primaryType !== 'SafeMessage' ||
      JSON.stringify(safeTypes) !== JSON.stringify([{ name: 'message', type: 'bytes' }]) ||
      JSON.stringify(messageKeys) !== JSON.stringify(['message']) ||
      !isHexString(String(typedData.message['message']))
    ) {
      throw new Error('Refusing altered Base authority SafeMessage approval data.');
    }
    return this.signTypedDataOnChain(typedData, selectedAuthorityChain());
  }

  /**
   * Sign one leaf approval for an Authority V3 nested Safe action. The
   * Identity Safe, exact Root Safe transaction bytes, and zero-value policy are
   * supplied by the server-sealed package and checked again here.
   */
  async signAuthorityV3SafeMessage(
    typedData: Eip712TypedData,
    expected: { identitySafe: string; transactionData: string },
  ): Promise<string> {
    if (
      String(typedData.message['message']).toLowerCase() !==
        expected.transactionData.toLowerCase() ||
      !isHexString(expected.transactionData) ||
      expected.transactionData === '0x'
    ) {
      throw new Error('Refusing altered Authority V3 nested Safe data.');
    }
    return this.signSafeMessage(typedData, expected.identitySafe);
  }

  /**
   * Sign a direct Identity Safe transaction for a peer approval or
   * cancellation. This is the standard SafeTx EIP-712 shape, constrained to
   * one exact zero-value Authority V3 call.
   */
  async signAuthorityV3SafeTransaction(
    typedData: Eip712TypedData,
    expected: {
      safe: string;
      transaction: AuthorityV3SafeTransaction;
    },
  ): Promise<string> {
    const transaction = expected.transaction;
    const domainKeys = Object.keys(typedData.domain).sort();
    const typeKeys = Object.keys(typedData.types).sort();
    const messageKeys = Object.keys(typedData.message).sort();
    const safeTxFields = [
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'data', type: 'bytes' },
      { name: 'operation', type: 'uint8' },
      { name: 'safeTxGas', type: 'uint256' },
      { name: 'baseGas', type: 'uint256' },
      { name: 'gasPrice', type: 'uint256' },
      { name: 'gasToken', type: 'address' },
      { name: 'refundReceiver', type: 'address' },
      { name: 'nonce', type: 'uint256' },
    ];
    const expectedMessage = {
      to: getAddress(transaction.to),
      value: Number(transaction.value),
      data: transaction.data.toLowerCase(),
      operation: Number(transaction.operation),
      safeTxGas: Number(transaction.safeTxGas),
      baseGas: Number(transaction.baseGas),
      gasPrice: Number(transaction.gasPrice),
      gasToken: getAddress(transaction.gasToken),
      refundReceiver: getAddress(transaction.refundReceiver),
      nonce: Number(transaction.nonce),
    };
    const actualMessage = {
      to: getAddress(String(typedData.message['to'])),
      value: Number(typedData.message['value']),
      data: String(typedData.message['data']).toLowerCase(),
      operation: Number(typedData.message['operation']),
      safeTxGas: Number(typedData.message['safeTxGas']),
      baseGas: Number(typedData.message['baseGas']),
      gasPrice: Number(typedData.message['gasPrice']),
      gasToken: getAddress(String(typedData.message['gasToken'])),
      refundReceiver: getAddress(String(typedData.message['refundReceiver'])),
      nonce: Number(typedData.message['nonce']),
    };
    if (
      Number(typedData.domain.chainId) !== selectedAuthorityChain() ||
      !typedData.domain.verifyingContract ||
      getAddress(typedData.domain.verifyingContract) !== getAddress(expected.safe) ||
      JSON.stringify(domainKeys) !== JSON.stringify(['chainId', 'verifyingContract']) ||
      JSON.stringify(typeKeys) !== JSON.stringify(['SafeTx']) ||
      typedData.primaryType !== 'SafeTx' ||
      JSON.stringify(typedData.types['SafeTx']) !== JSON.stringify(safeTxFields) ||
      JSON.stringify(messageKeys) !==
        JSON.stringify([
          'baseGas',
          'data',
          'gasPrice',
          'gasToken',
          'nonce',
          'operation',
          'refundReceiver',
          'safeTxGas',
          'to',
          'value',
        ]) ||
      JSON.stringify(actualMessage) !== JSON.stringify(expectedMessage) ||
      !isHexString(expectedMessage.data) ||
      expectedMessage.data === '0x' ||
      expectedMessage.value !== 0 ||
      expectedMessage.operation !== 0 ||
      expectedMessage.safeTxGas !== 0 ||
      expectedMessage.baseGas !== 0 ||
      expectedMessage.gasPrice !== 0 ||
      expectedMessage.gasToken !== '0x0000000000000000000000000000000000000000' ||
      expectedMessage.refundReceiver !== '0x0000000000000000000000000000000000000000' ||
      !Number.isSafeInteger(expectedMessage.nonce) ||
      expectedMessage.nonce < 0
    ) {
      throw new Error('Refusing altered Authority V3 Identity Safe transaction data.');
    }
    return this.signTypedDataOnChain(typedData, selectedAuthorityChain());
  }

  /**
   * Sign one exact Authority V3 identity-vault action using CHIP-0037.
   * The Testnet11 salt, coin, delegated puzzle, field order, and committed
   * administrator key are all checked before the wallet prompt is opened.
   */
  async signAuthorityV3ChiaAction(
    typedData: Eip712TypedData,
    expected: {
      coinId: string;
      delegatedPuzzleHash: string;
      compressedPubkey: string;
    },
  ): Promise<string> {
    const domainFields = [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'salt', type: 'bytes32' },
    ];
    const spendFields = [
      { name: 'coin_id', type: 'bytes32' },
      { name: 'delegated_puzzle_hash', type: 'bytes32' },
    ];
    const expectedSalt = environment.chiaNetwork==='mainnet' && environment.eip712ChainId===8453 ? '0xccd5bb71183532bff220ba46c268991a3ff07eb358e8255a65c30a2dce0e5fbb' : `0x${TESTNET11_GENESIS_CHALLENGE_HEX}`;
    if (
      typedData.primaryType !== 'ChiaCoinSpend' ||
      typedData.domain.name !== 'Chia Coin Spend' ||
      typedData.domain.version !== '1' ||
      String(typedData.domain.salt).toLowerCase() !== expectedSalt ||
      JSON.stringify(Object.keys(typedData.domain).sort()) !==
        JSON.stringify(['name', 'salt', 'version']) ||
      JSON.stringify(Object.keys(typedData.types).sort()) !==
        JSON.stringify(['ChiaCoinSpend', 'EIP712Domain']) ||
      JSON.stringify(typedData.types['EIP712Domain']) !== JSON.stringify(domainFields) ||
      JSON.stringify(typedData.types['ChiaCoinSpend']) !== JSON.stringify(spendFields) ||
      JSON.stringify(Object.keys(typedData.message).sort()) !==
        JSON.stringify(['coin_id', 'delegated_puzzle_hash']) ||
      String(typedData.message['coin_id']).toLowerCase() !==
        expected.coinId.toLowerCase() ||
      String(typedData.message['delegated_puzzle_hash']).toLowerCase() !==
        expected.delegatedPuzzleHash.toLowerCase() ||
      !isHexString(expected.coinId, 32) ||
      !isHexString(expected.delegatedPuzzleHash, 32) ||
      !/^0x0[23][0-9a-f]{64}$/i.test(expected.compressedPubkey)
    ) {
      throw new Error('Refusing an altered Authority V3 Chia signing request.');
    }
    const signature = await this.signTypedDataOnChain(
      typedData,
      environment.eip712ChainId,
    );
    if (
      this.recoverCompressedPubkey(typedData, signature).toLowerCase() !==
      expected.compressedPubkey.toLowerCase()
    ) {
      throw new Error('The connected wallet is not the required administrator key.');
    }
    return signature;
  }

  /**
   * Sign an RC21 launch resume or action approval.
   *
   * This is intentionally separate from the general protocol signer. The
   * browser validates the complete EIP-712 shape before a wallet prompt is
   * shown so a compromised launch view cannot turn this into an arbitrary
   * typed-data signing surface.
   */
  /** Sign only the server-selected, reviewed ceremony envelope. Generic
   * payment/protocol signing keeps its existing configured-chain allowlist. */
  async signLaunchCeremony(typedData: Eip712TypedData, binding: LaunchCeremonyBinding, invitationSlot?: number): Promise<string> {
    if (environment.chiaNetwork === 'mainnet' || typedData.primaryType === MAINNET_FOUNDER_TYPE) {
      const generation=deploymentGeneration(), address=this.address(), provider=this.eip1193;
      const check=()=>{
        if (!provider || !address || !invitationSlot || !binding || provider!==this.eip1193 ||
            address!==this.address() || generation!==deploymentGeneration() ||
            binding.generationId!==generation || binding.ceremonyId!==environment.founderEnrollment.ceremony ||
            binding.evmChainId!==environment.eip712ChainId)
          throw new Error('The selected mainnet wallet or ceremony changed.');
        validateMainnetFounder(typedData,{network:environment.chiaNetwork,generation,
          ...environment.founderEnrollment,walletChain:environment.eip712ChainId},address,invitationSlot,Math.floor(Date.now()/1000));
      };
      check();
      const signed=await this.signTypedDataOnChain(typedData,environment.eip712ChainId,async()=>check());
      check();
      return signed;
    }
    this.assertLaunchBinding(typedData, binding);
    const generation = deploymentGeneration();
    const provider = this.eip1193, address = this.address();
    const shapes: Record<string, { name: string; type: string }[]> = {
      SolslotGenesisAdminEnrollment: [
        {name:'ceremonyId',type:'bytes32'},{name:'slot',type:'uint8'},{name:'wallet',type:'address'},
        {name:'nonce',type:'bytes32'},{name:'expiresAt',type:'uint64'},{name:'network',type:'string'}],
      SolslotGenesisPlan: [
        {name:'ceremonyId',type:'bytes32'},{name:'rosterHash',type:'bytes32'},{name:'planHash',type:'bytes32'},
        {name:'network',type:'string'},{name:'expiresAt',type:'uint64'}],
      SolslotGenesisArtifact: [
        {name:'artifactHash',type:'bytes32'},{name:'ceremonyId',type:'bytes32'},
        {name:'planHash',type:'bytes32'},{name:'network',type:'string'}],
    };
    const fields = shapes[typedData.primaryType];
    const domain = typedData.domain;
    const versions = typedData.primaryType === 'SolslotGenesisArtifact'
      ? ([84532, 8453].includes(binding.evmChainId) ? ['4'] : ['2','3','4']) : ['2'];
    if (!fields || domain.name !== 'Solslot Protocol' || !versions.includes(String(domain.version)) ||
        JSON.stringify(Object.keys(domain).sort()) !== JSON.stringify(['chainId','name','version',...(generation ? ['salt'] : [])].sort()) ||
        (domain.salt || null) !== generation ||
        JSON.stringify(Object.keys(typedData.types).sort()) !== JSON.stringify(['EIP712Domain',typedData.primaryType].sort()) ||
        JSON.stringify(typedData.types['EIP712Domain']) !== JSON.stringify([
          {name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},
          ...(generation ? [{name:'salt',type:'bytes32'}] : [])]) ||
        JSON.stringify(typedData.types[typedData.primaryType]) !== JSON.stringify(fields) ||
        JSON.stringify(Object.keys(typedData.message).sort()) !== JSON.stringify(fields.map(f=>f.name).sort()) ||
        typedData.message['network'] !== 'testnet11') throw new Error('Refusing altered ceremony signing data.');
    for (const field of fields) {
      const value = typedData.message[field.name];
      if (field.type === 'bytes32' && (!isHexString(String(value),32) || /^0x0+$/.test(String(value))))
        throw new Error('Ceremony commitment is incomplete.');
    }
    if ('expiresAt' in typedData.message && (!Number.isSafeInteger(typedData.message['expiresAt']) ||
        Number(typedData.message['expiresAt']) <= Math.floor(Date.now()/1000))) throw new Error('Ceremony approval expired.');
    if (typedData.primaryType === 'SolslotGenesisAdminEnrollment' &&
        (![1,2,3].includes(Number(typedData.message['slot'])) ||
        getAddress(String(typedData.message['wallet'])) !== getAddress(this.address() || '')))
      throw new Error('Ceremony invitation belongs to another administrator.');
    if (binding.planHash && typedData.message['planHash'] !== binding.planHash)
      throw new Error('The launch plan changed after review.');
    if (binding.artifactHash && typedData.primaryType === 'SolslotGenesisArtifact' && typedData.message['artifactHash'] !== binding.artifactHash)
      throw new Error('The launch artifact changed after review.');
    const signature = await this.signTypedDataOnChain(typedData,binding.evmChainId);
    if (provider !== this.eip1193 || address !== this.address() || generation !== deploymentGeneration())
      throw new Error('The wallet or deployment changed while signing. Review the launch again.');
    return signature;
  }

  private assertLaunchBinding(typedData: Eip712TypedData, binding: LaunchCeremonyBinding): void {
    const founder = environment.chiaNetwork === 'mainnet' && !!environment.founderEnrollment.release;
    if (!binding || (founder ? (binding.evmChainId !== environment.eip712ChainId || ![1,8453].includes(binding.evmChainId) ||
        binding.ceremonyId !== environment.founderEnrollment.ceremony || typedData.primaryType !== 'SolslotLaunchResume') : ![11155111,84532,8453].includes(binding.evmChainId)) ||
        (binding.generationId || null) !== deploymentGeneration() ||
        Number(typedData.domain.chainId) !== binding.evmChainId ||
        !isHexString(binding.ceremonyId,32) || /^0x0+$/.test(binding.ceremonyId) ||
        typedData.message['ceremonyId'] !== binding.ceremonyId)
      throw new Error('Signing data differs from the server-selected ceremony.');
  }

  async signGenerationLaunch(typedData:Eip712TypedData,review:FinalLaunchStatus):Promise<string> {
    const provider=this.eip1193,address=this.address(),generation=deploymentGeneration();
    if(!provider || !address)throw new Error('Connect your enrolled administrator wallet first.');
    const expected=validateFinalLaunchSignature(typedData,review,address);
    const signature=await this.signTypedDataOnChain(expected,environment.eip712ChainId);
    if(provider!==this.eip1193 || address!==this.address() || generation!==deploymentGeneration())
      throw new Error('The wallet changed. Review the exact generation launch again.');
    return signature;
  }

  async signFounderAllocation(data:Eip712TypedData,a:FounderAllocation,p:PreparedFounderAllocation):Promise<string>{
    const provider=this.eip1193, addr=this.address(), generation=deploymentGeneration();
    const verify=()=>{
      if(!provider||provider!==this.eip1193||!addr||addr!==this.address()||a.enrolledWallet!==addr.toLowerCase()||
         environment.chiaNetwork!=='mainnet'||generation!==a.generationId||generation!==environment.founderEnrollment.ceremony||
         a.releaseHash!==environment.founderEnrollment.release)throw new Error('Your founder wallet or the mainnet release changed.');
      const wanted=expectedBaseRecipient(a,p,data.message?.['identityAuthority']);
      const stable=(v:unknown):string=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'
        ?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v);
      if(stable(data)!==stable(wanted))throw new Error('This wallet request differs from the allocation you reviewed.');
    };
    verify();const sig=await this.signTypedDataOnChain(data,environment.eip712ChainId,async()=>verify());verify();return sig;
  }

  async signRecipientAcknowledgement(typedData: Eip712TypedData, review: RecipientConsentReview): Promise<string> {
    const provider=this.eip1193,address=this.address(),generation=deploymentGeneration();
    if (!provider || !address) throw new Error('Connect your enrolled administrator wallet first.');
    const expected=validateRecipientAcknowledgement(typedData,review,address);
    const signature=await this.signTypedDataOnChain(expected,environment.eip712ChainId);
    if(provider!==this.eip1193 || address!==this.address() || generation!==deploymentGeneration())
      throw new Error('The wallet changed while signing. Review your recipient again.');
    return signature;
  }

  async signLaunchAction(typedData: Eip712TypedData, binding?: LaunchCeremonyBinding): Promise<string> {
    const founder = environment.chiaNetwork === 'mainnet' && !!environment.founderEnrollment.release;
    if (founder && !binding) throw new Error('The production sign-in does not identify this founding ceremony.');
    if (binding) this.assertLaunchBinding(typedData, binding);
    const launchChain = binding?.evmChainId ?? environment.eip712ChainId;
    const address = this.address();
    if (!this.eip1193 || !address) throw new Error('Connect the administrator wallet first.');

    const domain = typedData.domain;
    const generation = deploymentGeneration();
    const domainFields = [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      ...(generation ? [{name:'salt',type:'bytes32'}] : []),
    ];
    const resumeFields = [
      { name: 'ceremonyId', type: 'bytes32' },
      { name: 'slot', type: 'uint8' },
      { name: 'wallet', type: 'address' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'expiresAt', type: 'uint64' },
    ];
    const actionFields = [
      { name: 'ceremonyId', type: 'bytes32' },
      { name: 'actionType', type: 'string' },
      { name: 'actionId', type: 'bytes32' },
      { name: 'payloadHash', type: 'bytes32' },
      { name: 'expiresAt', type: 'uint64' },
    ];
    const primaryType = typedData.primaryType;
    const expectedFields =
      primaryType === 'SolslotLaunchResume'
        ? resumeFields
        : primaryType === 'SolslotLaunchAction'
          ? actionFields
          : null;
    const expectedMessageKeys =
      primaryType === 'SolslotLaunchResume'
        ? ['ceremonyId', 'expiresAt', 'nonce', 'slot', 'wallet']
        : ['actionId', 'actionType', 'ceremonyId', 'expiresAt', 'payloadHash'];
    const typeKeys = Object.keys(typedData.types).sort();
    const messageKeys = Object.keys(typedData.message).sort();
    if (
      !expectedFields ||
      domain.name !== 'Solslot Alpha Launch' ||
      domain.version !== '21' ||
      Number(domain.chainId) !== launchChain ||
      JSON.stringify(Object.keys(domain).sort()) !==
        JSON.stringify(['chainId', 'name', 'version', ...(generation ? ['salt'] : [])].sort()) ||
      (domain.salt || null) !== generation ||
      JSON.stringify(typeKeys) !== JSON.stringify(['EIP712Domain', primaryType].sort()) ||
      JSON.stringify(typedData.types['EIP712Domain']) !== JSON.stringify(domainFields) ||
      JSON.stringify(typedData.types[primaryType]) !== JSON.stringify(expectedFields) ||
      JSON.stringify(messageKeys) !== JSON.stringify(expectedMessageKeys) ||
      !isHexString(String(typedData.message['ceremonyId']), 32) ||
      !Number.isSafeInteger(Number(typedData.message['expiresAt']))
    ) {
      throw new Error('Refusing altered RC21 launch approval data.');
    }

    if (primaryType === 'SolslotLaunchResume') {
      const slot = Number(typedData.message['slot']);
      const wallet = getAddress(String(typedData.message['wallet']));
      if (
        slot < 1 ||
        slot > 3 ||
        !Number.isInteger(slot) ||
        wallet !== getAddress(address) ||
        !isHexString(String(typedData.message['nonce']), 32)
      ) {
        throw new Error('Refusing an RC21 resume request for another administrator.');
      }
    } else if (
      !String(typedData.message['actionType']).trim() ||
      !isHexString(String(typedData.message['actionId']), 32) ||
      !isHexString(String(typedData.message['payloadHash']), 32)
    ) {
      throw new Error('Refusing an incomplete RC21 launch action.');
    }

    if (founder) {
      const provider=this.eip1193;
      const check=async()=>{
        if (!binding || provider!==this.eip1193 || address!==this.address() ||
            Number(typedData.message['expiresAt']) <= Math.floor(Date.now()/1000))
          throw new Error('The founder sign-in expired or the wallet changed.');
        this.assertLaunchBinding(typedData,binding);
      };
      await check();
      const signed=await this.signTypedDataOnChain(typedData,launchChain,check);
      await check(); return signed;
    }
    return this.signTypedDataOnChain(typedData, launchChain);
  }

  /**
   * Broadcast the exact API-reconstructed Root Safe transaction. The connected
   * wallet is only the gas payer; authority remains in the two nested Safe
   * signatures already embedded in ``data``.
   */
  async sendBaseSepoliaTransaction(transaction: BaseSepoliaTransaction): Promise<string> {
    if (!this.eip1193) throw new Error('Not connected');
    const address = this.address();
    if (!address) throw new Error('Not connected');
    if (
      Number(transaction.chainId) !== selectedAuthorityChain() ||
      !isHexString(transaction.data) ||
      transaction.data === '0x' ||
      getAddress(transaction.to) !== transaction.to ||
      transaction.value.toLowerCase() !== '0x0'
    ) {
      throw new Error('Refusing an altered Base authority protocol transaction.');
    }
    if (this.connectionKind() === 'walletconnect') {
      const chain = formatWalletConnectChainId(selectedAuthorityChain());
      const provider = this.wcProvider as unknown as WalletConnectDebugProvider | null;
      if (!provider || !walletConnectSessionSupportsChain(provider, chain)) {
        throw new Error(
          `WalletConnect has not approved the selected Base network (${chain}). Reconnect and approve it.`,
        );
      }
      const result = await withWalletPromptTimeout(
        this.requestWalletConnectChain(
          {
            method: EVM_WALLETCONNECT_TRANSACTION_METHOD,
            params: [
              {
                from: address,
                to: transaction.to,
                value: transaction.value,
                data: transaction.data,
              },
            ],
          },
          chain,
          WALLET_CONNECT_REQUEST_EXPIRY_SECONDS,
        ),
        EVM_SIGNATURE_PROMPT_TIMEOUT_MS,
        'WalletConnect did not return the Base authority transaction.',
      );
      if (typeof result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(result)) {
        throw new Error('WalletConnect returned an invalid transaction hash.');
      }
      return result;
    }
    await this.ensureChainId(selectedAuthorityChain());
    const provider = new BrowserProvider(this.eip1193);
    const signer = await provider.getSigner(address);
    const submitted = await signer.sendTransaction({
      to: transaction.to,
      data: transaction.data,
      value: 0n,
    });
    return submitted.hash;
  }

  private async signTypedDataOnChain(
    typedData: Eip712TypedData,
    targetChainId: number,
    beforeSigning?:()=>Promise<void>,
  ): Promise<string> {
    if (!this.eip1193) throw new Error('Not connected');
    const address = this.address();
    if (!address) throw new Error('Not connected');
    if (this.connectionKind() === 'walletconnect') {
      return this.signTypedDataViaWalletConnectChain(typedData, address, targetChainId,beforeSigning);
    }
    await this.ensureChainId(targetChainId);

    const provider = new BrowserProvider(this.eip1193);
    const signer = await provider.getSigner(address);
    if(beforeSigning)await beforeSigning();

    // ethers v6 signTypedData expects (domain, types without EIP712Domain, message).
    const { EIP712Domain: _ignored, ...signingTypes } = typedData.types as Record<
      string,
      Array<{ name: string; type: string }>
    >;
    const signature = await signer.signTypedData(
      typedData.domain as unknown as Record<string, unknown>,
      signingTypes,
      typedData.message,
    );
    return signature;
  }

  private async signTypedDataViaWalletConnectChain(
    typedData: Eip712TypedData,
    address: string,
    targetChainId: number,
    beforeSigning?:()=>Promise<void>,
  ): Promise<string> {
    const chain = formatWalletConnectChainId(targetChainId);
    const provider = this.wcProvider as unknown as WalletConnectDebugProvider | null;
    if (!provider?.signer?.request) {
      throw new Error('WalletConnect provider is not ready. Disconnect and reconnect the wallet.');
    }
    if (!walletConnectSessionSupportsChain(provider, chain)) {
      throw new Error(
        `Tangem/WalletConnect has not approved ${evmChainDisplayName(targetChainId)} (${chain}) ` +
          `for this Solslot Portal session. Delete the stale Solslot Portal WalletConnect ` +
          `session, then reconnect and approve ` +
          `${chain}. This admin login is still only a local EIP-712 signature; it broadcasts ` +
          `nothing and costs no gas.`,
      );
    }

    if(beforeSigning)await beforeSigning();
    const payload = JSON.stringify(typedData);
    const timeoutMessage =
      `Tangem/WalletConnect did not return the ${evmChainDisplayName(targetChainId)} ` +
      `typed-data signature. Open Tangem, approve the Solslot Portal request for ${chain}, ` +
      `or delete the stale session and reconnect.`;
    try {
      this.debugWalletConnect('typed-data:walletconnect-chain-request', {
        method: 'eth_signTypedData_v4',
        chain,
        address: redactAddress(address),
      });
      return (await withWalletPromptTimeout(
        this.requestWalletConnectChain(
          {
            method: 'eth_signTypedData_v4',
            params: [address, payload],
          },
          chain,
          WALLET_CONNECT_REQUEST_EXPIRY_SECONDS,
        ),
        EVM_SIGNATURE_PROMPT_TIMEOUT_MS,
        timeoutMessage,
      )) as string;
    } catch (e) {
      this.debugWalletConnect('typed-data:walletconnect-chain-error', {
        method: 'eth_signTypedData_v4',
        chain,
        ...debugErrorInfo(e),
      });
      if (!isUnsupportedTypedDataError(e)) throw e;
    }

    this.debugWalletConnect('typed-data:walletconnect-chain-fallback', {
      from: 'eth_signTypedData_v4',
      to: 'eth_signTypedData',
      chain,
      address: redactAddress(address),
    });
    if(beforeSigning)await beforeSigning();
    return (await withWalletPromptTimeout(
      this.requestWalletConnectChain(
        {
          method: 'eth_signTypedData',
          params: [address, payload],
        },
        chain,
        WALLET_CONNECT_REQUEST_EXPIRY_SECONDS,
      ),
      EVM_SIGNATURE_PROMPT_TIMEOUT_MS,
      timeoutMessage,
    )) as string;
  }

  /**
   * Ensure the active wallet chain equals `targetChainId`.  If not, request
   * a switch via EIP-3326 `wallet_switchEthereumChain`. The portal never adds
   * networks on the operator's behalf; Sepolia must already be available.
   */
  private async ensureChainId(targetChainId: number): Promise<void> {
    if (!this.eip1193) throw new Error('Not connected');
    const hexChain = '0x' + targetChainId.toString(16);
    let currentHex: string | null = null;
    try {
      currentHex = normalizeChainIdHex(await this.eip1193.request({ method: 'eth_chainId' }));
    } catch {}
    if (currentHex && currentHex.toLowerCase() === hexChain.toLowerCase()) return;

    try {
      await this.eip1193.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: hexChain }],
      });
      return;
    } catch (err: unknown) {
      const chainLabel = evmChainDisplayName(targetChainId);
      throw new Error(
        `Please switch your wallet to ${chainLabel} (chainId ${targetChainId}) — ` +
          `this Solslot EIP-712 signature is bound to that chain id. ` +
          `This does NOT send any transaction and costs nothing. (${
            (err as Error).message ?? 'switch rejected'
          })`,
      );
    }
  }

  /**
   * Recover the 33-byte compressed secp256k1 public key from an EIP-712 signature.
   *
   * This is the value Solslot curries into the vault singleton as OWNER_PUBKEY.
   * We perform it on the client for UX ("your Solslot public key is 0x...") —
   * the backend re-runs the same recovery to authoritatively bind the address
   * to the pubkey before launching the vault.
   */
  recoverCompressedPubkey(typedData: Eip712TypedData, signature: string): string {
    const { EIP712Domain: _ignored, ...signingTypes } = typedData.types as Record<
      string,
      Array<{ name: string; type: string }>
    >;
    const digest = TypedDataEncoder.hash(
      typedData.domain as unknown as Record<string, unknown>,
      signingTypes,
      typedData.message,
    );
    const uncompressedHex = SigningKey.recoverPublicKey(digest, signature);
    return compressSecp256k1Pubkey(uncompressedHex);
  }

  private recoverCompressedPubkeyForAddress(
    typedData: Eip712TypedData,
    signature: string,
    expectedAddress: string,
  ): string {
    const { EIP712Domain: _ignored, ...signingTypes } = typedData.types as Record<
      string,
      Array<{ name: string; type: string }>
    >;
    const digest = TypedDataEncoder.hash(
      typedData.domain as unknown as Record<string, unknown>,
      signingTypes,
      typedData.message,
    );
    return recoverCompressedPubkeyFromDigestForAddress(digest, signature, expectedAddress);
  }

  /**
   * Sign a deterministic EIP-712 probe and return the recovered compressed
   * secp256k1 public key. This helper remains for admin-record forms that need
   * the wallet public key, but it has no message-signing compatibility path.
   *
   * The probe is structurally distinct from the admin sign-in
   * challenge (different ``primaryType``) so a wallet pop-up can't
   * confuse the two — but uses the configured Solslot EIP-712 chain binding
   * so wallet prompts remain scoped to the same deployment domain.
   *
   * The signature is consumed locally for key recovery. Wallets that cannot
   * approve the frozen V2 Sepolia EIP-712 domain are not eligible admin wallets.
   */
  async recoverFirstAdminPubkey(): Promise<{
    pubkey: string;
    address: string;
  }> {
    const address = this.address();
    if (!address) {
      throw new Error('No wallet connected — connect first.');
    }

    // Build the probe.  ``timestamp`` makes the digest unique per
    // call so a previously-signed probe can't be replayed; the
    // wallet still shows a single-shot signature prompt.
    const probe: Eip712TypedData = {
      domain: {
        name: environment.eip712Name,
        version: environment.eip712Version,
        chainId: environment.eip712ChainId,
      },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        SolslotAdminKeyProbe: [
          { name: 'address', type: 'address' },
          { name: 'purpose', type: 'string' },
          { name: 'timestamp', type: 'uint256' },
        ],
      },
      primaryType: 'SolslotAdminKeyProbe',
      message: {
        address,
        purpose: 'Recover compressed secp256k1 pubkey for admin records',
        timestamp: Date.now(),
      },
    };

    const signature = await withWalletPromptTimeout(
      this.signTypedData(probe),
      EVM_SIGNATURE_PROMPT_TIMEOUT_MS,
      'EVM wallet did not respond to the Sepolia EIP-712 key request. Close any stale wallet prompt, then reconnect and retry.',
    );
    return {
      pubkey: this.recoverCompressedPubkeyForAddress(probe, signature, address),
      address,
    };
  }

  private async requestWalletConnectChain(
    args: { method: string; params?: unknown[] },
    chain: string,
    walletConnectExpirySeconds?: number,
  ): Promise<unknown> {
    const signer = (this.wcProvider as unknown as WalletConnectDebugProvider | null)?.signer;
    if (!signer?.request) {
      throw new Error('WalletConnect provider is not ready. Disconnect and reconnect the wallet.');
    }
    this.debugWalletConnect('provider-request:walletconnect-chain-dispatch', {
      method: args.method,
      chain,
      expirySeconds: walletConnectExpirySeconds ?? null,
      ...this.walletConnectSessionDebugInfo(),
      ...this.walletConnectPendingDebugInfo(),
    });
    try {
      return await signer.request(args, chain, walletConnectExpirySeconds);
    } catch (e) {
      this.debugWalletConnect('provider-request:walletconnect-chain-error', {
        method: args.method,
        chain,
        ...debugErrorInfo(e),
        ...this.walletConnectPendingDebugInfo(),
      });
      throw e;
    }
  }

  private bindWalletConnectDebugEvents(provider: EthereumProvider): void {
    const client = (provider as unknown as WalletConnectDebugProvider).signer?.client;
    if (!client?.on) return;
    const eventNames = [
      'session_request_sent',
      'session_request_expire',
      'session_request',
      'session_request_response',
      'session_update',
      'session_delete',
      'session_event',
    ];
    for (const eventName of eventNames) {
      const listener = (...args: unknown[]) => {
        this.debugWalletConnect(`sign-client:${eventName}`, debugWalletConnectEventArgs(args));
      };
      client.on(eventName, listener);
      this.wcDebugUnsubscribers.push(() => {
        client.removeListener?.(eventName, listener);
      });
    }
  }

  private walletConnectSessionDebugInfo(): Record<string, unknown> {
    const provider = this.wcProvider as unknown as WalletConnectDebugProvider | null;
    const session = provider?.session ?? provider?.signer?.session ?? null;
    return {
      providerChainId: provider?.chainId ?? null,
      providerAccounts: (provider?.accounts ?? []).map(redactAddress),
      topic: redactWalletConnectTopic(session?.topic),
      namespaces: debugWalletConnectNamespaces(session?.namespaces),
    };
  }

  private walletConnectPendingDebugInfo(): Record<string, unknown> {
    const provider = this.wcProvider as unknown as WalletConnectDebugProvider | null;
    const client = provider?.signer?.client ?? null;
    const history = client?.core?.history ?? null;
    const historyPending = readDebugArray(history?.pending);
    const historyValues = readDebugArray(history?.values);
    const pendingRecords = historyValues.filter((record) => {
      const asObj = asRecord(record);
      return asObj && !asObj['response'];
    });
    const walletSidePendingRequests = readPendingSessionRequests(client);
    return {
      pendingHistoryCount: historyPending.length,
      pendingHistory: historyPending.slice(-5).map(debugWalletConnectHistoryItem),
      pendingRecordCount: pendingRecords.length,
      pendingRecords: pendingRecords.slice(-5).map(debugWalletConnectHistoryItem),
      walletSidePendingRequestCount: walletSidePendingRequests.length,
      walletSidePendingRequests: walletSidePendingRequests
        .slice(-5)
        .map(debugWalletConnectHistoryItem),
    };
  }

  private debugWalletConnect(event: string, details: Record<string, unknown> = {}): void {
    evmWalletDebug(event, details);
  }
}

export type EvmState =
  | { kind: 'disconnected' }
  | { kind: 'connected'; address: string; connection: 'injected' | 'walletconnect' | 'paired-base' };

interface WindowWithEth extends Window {
  ethereum?: InjectedEthereum;
}

interface WalletConnectDebugNamespace {
  methods?: string[];
  chains?: string[];
  accounts?: string[];
}

interface WalletConnectDebugSession {
  topic?: string;
  namespaces?: Record<string, WalletConnectDebugNamespace>;
}

interface WalletConnectDebugClient {
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  getPendingSessionRequests?: () => unknown[];
  core?: {
    history?: {
      pending?: unknown[];
      values?: unknown[];
    } | null;
  } | null;
}

interface WalletConnectDebugProvider {
  chainId?: number | string;
  accounts?: string[];
  session?: WalletConnectDebugSession | null;
  signer?: {
    session?: WalletConnectDebugSession | null;
    request?: (
      args: { method: string; params?: unknown[] },
      chain?: string,
      expiry?: number,
    ) => Promise<unknown>;
    client?: WalletConnectDebugClient | null;
  } | null;
}

function evmWalletDebug(event: string, details: Record<string, unknown> = {}): void {
  if (typeof console === 'undefined') return;
  console.info('[evm-wallet]', event, sanitizeDebugValue(details));
}

function debugErrorInfo(e: unknown): Record<string, unknown> {
  const record = e && typeof e === 'object' ? (e as Record<string, unknown>) : {};
  const nestedError =
    record['error'] && typeof record['error'] === 'object'
      ? (record['error'] as Record<string, unknown>)
      : null;
  const payload =
    record['payload'] && typeof record['payload'] === 'object'
      ? (record['payload'] as Record<string, unknown>)
      : null;
  return {
    name: record['name'] ?? null,
    code: record['code'] ?? null,
    message: errorMessage(e),
    innerCode: nestedError?.['code'] ?? null,
    innerMessage: nestedError?.['message'] ?? null,
    payloadMethod: payload?.['method'] ?? null,
  };
}

function debugWalletConnectEventArgs(args: unknown[]): Record<string, unknown> {
  return {
    argCount: args.length,
    ...summarizeWalletConnectEvent(args[0]),
    args: args.map((arg) => sanitizeDebugValue(arg)),
  };
}

function debugWalletConnectHistoryItem(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  const request = asRecord(record?.['request']);
  const params = asRecord(record?.['params']);
  const response = asRecord(record?.['response']);
  const error = asRecord(response?.['error']);
  return {
    topic: redactWalletConnectTopic(record?.['topic'] ?? params?.['topic']),
    id: record?.['id'] ?? request?.['id'] ?? null,
    method: record?.['method'] ?? request?.['method'] ?? null,
    chainId: record?.['chainId'] ?? params?.['chainId'] ?? null,
    expiry: record?.['expiry'] ?? null,
    hasResponse: !!response,
    responseType: response
      ? Object.prototype.hasOwnProperty.call(response, 'result')
        ? 'result'
        : Object.prototype.hasOwnProperty.call(response, 'error')
          ? 'error'
          : 'unknown'
      : null,
    responseCode: error?.['code'] ?? null,
    responseMessage: error?.['message'] ?? null,
  };
}

function summarizeWalletConnectEvent(event: unknown): Record<string, unknown> {
  const record = asRecord(event);
  const request = asRecord(record?.['request']);
  const params = asRecord(record?.['params']);
  const response =
    asRecord(record?.['response']) ??
    asRecord(record?.['jsonRpcResponse']) ??
    asRecord(record?.['result']);
  const error = asRecord(response?.['error']) ?? asRecord(record?.['error']);
  return {
    topic: redactWalletConnectTopic(record?.['topic'] ?? params?.['topic']),
    id: record?.['id'] ?? request?.['id'] ?? response?.['id'] ?? null,
    method: record?.['method'] ?? request?.['method'] ?? null,
    chainId: record?.['chainId'] ?? params?.['chainId'] ?? null,
    expiry: record?.['expiry'] ?? null,
    responseType: response
      ? Object.prototype.hasOwnProperty.call(response, 'result')
        ? 'result'
        : Object.prototype.hasOwnProperty.call(response, 'error')
          ? 'error'
          : 'unknown'
      : null,
    responseCode: error?.['code'] ?? response?.['code'] ?? null,
    responseMessage: error?.['message'] ?? response?.['message'] ?? null,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function debugWalletConnectNamespaces(
  namespaces: Record<string, WalletConnectDebugNamespace> | undefined,
): Record<string, unknown> | null {
  if (!namespaces) return null;
  return Object.fromEntries(
    Object.entries(namespaces).map(([key, value]) => [
      key,
      {
        chains: value.chains ?? [],
        methods: value.methods ?? [],
        accountCount: value.accounts?.length ?? 0,
        accounts: (value.accounts ?? []).map(redactWalletConnectAccount),
      },
    ]),
  );
}

function readDebugArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readPendingSessionRequests(client: WalletConnectDebugClient | null): unknown[] {
  try {
    return readDebugArray(client?.getPendingSessionRequests?.());
  } catch {
    return [];
  }
}

function sanitizeDebugValue(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return sanitizeDebugString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function') return '[function]';
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((item) => sanitizeDebugValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= 4) return '[object]';
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
      out[key] = sanitizeDebugValue(item, depth + 1);
    }
    return out;
  }
  return String(value);
}

function sanitizeDebugString(value: string): string {
  if (value.startsWith('wc:') || value.includes('symKey=')) {
    return '[redacted walletconnect uri]';
  }
  if (/^0x[0-9a-f]+$/i.test(value) && value.length > 66) {
    return `${value.slice(0, 10)}...${value.slice(-8)} (${Math.trunc((value.length - 2) / 2)} bytes)`;
  }
  if (value.length > 240) {
    return `${value.slice(0, 180)}... (${value.length} chars)`;
  }
  return value;
}

function redactAddress(address: unknown): string {
  if (typeof address !== 'string') return String(address);
  const normalized = address.trim();
  if (normalized.length <= 14) return normalized;
  return `${normalized.slice(0, 8)}...${normalized.slice(-6)}`;
}

function redactWalletConnectAccount(account: string): string {
  const parts = account.split(':');
  if (parts.length < 3) return redactAddress(account);
  return `${parts[0]}:${parts[1]}:${redactAddress(parts.slice(2).join(':'))}`;
}

function redactWalletConnectTopic(topic: unknown): string | null {
  if (typeof topic !== 'string' || !topic) return null;
  return topic.length <= 16 ? topic : `${topic.slice(0, 8)}...${topic.slice(-8)}`;
}

/**
 * Compress a 65-byte uncompressed secp256k1 pubkey (0x04 || X(32) || Y(32))
 * into its 33-byte canonical form (0x02 or 0x03 || X(32)).
 *
 * Input must be 0x-prefixed 130 hex chars (65 bytes) starting with 04.
 */
function compressSecp256k1Pubkey(uncompressedHex: string): string {
  const hex = uncompressedHex.startsWith('0x') ? uncompressedHex.slice(2) : uncompressedHex;
  if (hex.length !== 130 || !hex.startsWith('04')) {
    throw new Error('Expected 65-byte uncompressed secp256k1 pubkey with 0x04 prefix');
  }
  const x = hex.slice(2, 66);
  const y = hex.slice(66, 130);
  const yLastByte = parseInt(y.slice(-2), 16);
  const prefix = yLastByte % 2 === 0 ? '02' : '03';
  return '0x' + prefix + x;
}

function recoverCompressedPubkeyFromDigestForAddress(
  digest: string,
  signature: string,
  expectedAddress: string,
): string {
  const uncompressedHex = SigningKey.recoverPublicKey(getBytes(digest), signature);
  const recoveredAddress = getAddress(computeAddress(uncompressedHex));
  if (recoveredAddress !== getAddress(expectedAddress)) {
    throw new Error(
      'Wallet signature recovered a different EVM address than the connected wallet.',
    );
  }
  return compressSecp256k1Pubkey(uncompressedHex);
}

function formatWalletConnectChainId(chainId: number): string {
  return `eip155:${Math.trunc(chainId)}`;
}

function walletConnectSessionSupportsChain(
  provider: WalletConnectDebugProvider,
  chain: string,
): boolean {
  const namespaces = provider.session?.namespaces ?? provider.signer?.session?.namespaces;
  if (!namespaces) return false;
  return Object.values(namespaces).some((namespace) => {
    if (namespace.chains?.includes(chain)) return true;
    return (namespace.accounts ?? []).some((account) => account.startsWith(`${chain}:`));
  });
}

function isUnsupportedTypedDataError(e: unknown): boolean {
  const message = errorMessage(e).toLowerCase();
  return (
    message.includes('method not found') ||
    message.includes('-32601') ||
    message.includes('eth_signtypeddata') ||
    message.includes('sign typed data') ||
    message.includes('unsupported')
  );
}

function evmWalletConnectRequiredChainId(): number {
  return environment.eip712ChainId;
}

function walletConnectMethodTimeoutSeconds(): number {
  return WALLET_CONNECT_REQUEST_EXPIRY_SECONDS;
}

function evmWalletConnectStoragePrefix(): string {
  return EVM_WALLETCONNECT_STORAGE_PREFIX;
}

function normalizeOptionalChainsMode(
  mode: EvmWalletConnectOptions['optionalChains'] = 'solslot',
): EvmWalletConnectOptionalChainsMode {
  return mode === 'none' ? 'none' : 'solslot';
}

function evmWalletConnectOptionalChainIds(
  mode: EvmWalletConnectOptions['optionalChains'] = 'solslot',
): number[] {
  const normalizedMode = normalizeOptionalChainsMode(mode);
  if (normalizedMode === 'none') return [];
  return [BASE_SEPOLIA_CHAIN_ID, 8453].filter(chain => chain !== evmWalletConnectRequiredChainId());
}

function evmWalletConnectRpcMap(
  mode: EvmWalletConnectOptions['optionalChains'] = 'solslot',
): Record<number, string> {
  const rpcMap: Record<number, string> = {};
  for (const chainId of [
    evmWalletConnectRequiredChainId(),
    ...evmWalletConnectOptionalChainIds(mode),
  ]) {
    const rpcUrl = EVM_WALLETCONNECT_KNOWN_RPC_MAP[chainId];
    if (rpcUrl) rpcMap[chainId] = rpcUrl;
  }
  return rpcMap;
}

function evmChainDisplayName(chainId: number): string {
  switch (chainId) {
    case 1:
      return 'Ethereum mainnet';
    case 11155111:
      return 'Sepolia';
    case 84532:
      return 'Base Sepolia';
    case 8453:
      return 'Base mainnet';
    default:
      return `chain ${chainId}`;
  }
}

function isWalletConnectRecoverableError(e: unknown): boolean {
  const message = errorMessage(e).toLowerCase();
  return (
    message.includes('subscribe') ||
    message.includes('relay') ||
    message.includes('pairing') ||
    message.includes('topic') ||
    message.includes('session')
  );
}

function walletConnectRelayErrorMessage(e: unknown): string {
  const detail = errorMessage(e);
  return (
    'WalletConnect relay connection failed after clearing stale session state. ' +
    'Reload the page and try scanning a fresh QR code. If this repeats, verify ' +
    'environment.walletConnectProjectId in src/environments/environment.ts and ' +
    `that the WalletConnect Cloud project allows this app origin. (${detail})`
  );
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || e.toString();
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') {
    try {
      return JSON.stringify(e);
    } catch {
      return Object.prototype.toString.call(e);
    }
  }
  return String(e);
}

function withWalletPromptTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  let onAbort: (() => void) | undefined;
  const waits: Promise<T>[] = [promise, timeout];
  if (signal) {
    waits.push(new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    }));
  }
  return Promise.race(waits).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  });
}

function isWalletConnectStorageKey(key: string): boolean {
  // WalletConnect shares this origin with the customer checkout.
  return key.startsWith('wc@2:') && key.includes(`:${EVM_WALLETCONNECT_STORAGE_PREFIX}//`);
}

function normalizeChainIdHex(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return '0x' + Math.trunc(value).toString(16);
  }
  if (typeof value === 'bigint') {
    if (value < 0n) return null;
    return '0x' + value.toString(16);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^0x[0-9a-f]+$/i.test(trimmed)) {
      try {
        return '0x' + BigInt(trimmed).toString(16);
      } catch {
        return trimmed.toLowerCase();
      }
    }
    if (/^[0-9]+$/.test(trimmed)) {
      return '0x' + BigInt(trimmed).toString(16);
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      normalizeChainIdHex(record['chainId']) ??
      normalizeChainIdHex(record['result']) ??
      normalizeChainIdHex(record['id'])
    );
  }
  return null;
}

// Re-export for tests.
export const _internal = {
  compressSecp256k1Pubkey,
  evmWalletConnectOptionalChainIds,
  evmWalletConnectRequiredChainId,
  evmWalletConnectRpcMap,
  evmWalletConnectStoragePrefix,
  normalizeChainIdHex,
  normalizeOptionalChainsMode,
  recoverCompressedPubkeyFromDigestForAddress,
  walletConnectMethodTimeoutSeconds,
  withWalletPromptTimeout,
};

export interface LaunchCeremonyBinding { ceremonyId: string; evmChainId: number; generationId?: string | null; planHash?: string | null; artifactHash?: string | null; }
