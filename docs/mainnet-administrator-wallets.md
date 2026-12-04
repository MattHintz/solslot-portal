# Connecting a mainnet administrator wallet

At `/genesis-admin/mainnet/desk/` a founder chooses their own wallet. The **Administrator approvals** link opens the post-genesis desk. It only admits sign-in after confirmed protocol records select the three administrators and their keys.

## Base mobile and hardware wallets

1. In the founder desk, choose **Connect with WalletConnect on Base**. In the approvals desk, choose **Sign in with Base WalletConnect**.
2. Open WalletConnect in your mobile or hardware-wallet companion. Scan the code or paste the pairing link privately into that app. Check the Solslot name, Base mainnet and the account you enrolled with. The code and link are private and expire.
3. Read each message and confirm on the device if you agree. Enrollment, sign-in, acknowledging where SGT would go, and approving a specific protocol action are separate. These wallet connections ask for typed-message signatures. They never request an ETH payment or a spending allowance.
4. For a governance action, compare both the Chia coin ID and delegated puzzle hash in the wallet's **ChiaCoinSpend** message to the corresponding approval fields in the desk. Decline if the device requires blind signing, displays only a message hash, or differs from the review. If your companion cannot display the typed message, use a compatible app for the same enrolled hardware account. Never import the device's recovery words.
5. If the connection closes, choose **Pair my Base wallet again** in the approvals desk, then reopen the saved review. Changing the chain or account while signing invalidates the request. A compatible installed browser extension can also connect a hardware account directly.

This build requests Base mainnet (EVM chain 8453) and the wallet's `eth_signTypedData_v4` method. It does not fall back to older typed-signing methods or raw hashes. Compatibility depends on the companion, device model and firmware together. A WalletConnect logo alone does not establish support. Browser tests used a simulated wallet with cryptographically verified signatures. No physical device has been certified.

The Chia options use a separate connection. A native administrator can enroll using Sage or Chia Blockchain; signing an actual Chia identity spend in the approvals desk currently requires Sage and control of the enrolled key.

## Primary references

- [Base network information](https://docs.base.org/base-chain/network-information/)
- [WalletConnect Sign API](https://specs.walletconnect.com/2.0/specs/clients/sign)
- [Typed structured data signing](https://eips.ethereum.org/EIPS/eip-712)
- [Ledger's WalletConnect guidance and network limitations](https://support.ledger.com/article/360018444599-zd)
