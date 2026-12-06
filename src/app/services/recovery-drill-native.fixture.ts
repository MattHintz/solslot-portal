import type { RecoveryDrillChallenge } from './admin-security.service';

export const NATIVE_RECOVERY_DRILL: { payload: Record<string, unknown>; challenge: RecoveryDrillChallenge } = {
  "payload": {
    "schemaVersion": 3,
    "evmChainId": 8453,
    "purpose": "Solslot administrator recovery drill",
    "ceremonyId": "0x1111111111111111111111111111111111111111111111111111111111111111",
    "slot": 0,
    "dailyWallet": "chia_bls:0x92ec1525ab0585931ba49e0327a2cf1dc5c900ec4dca44da15effb49f3373413b4b3803573cb8d0f1ae17ced1b8c5cfe",
    "evmGuardian": "0xF278cF59F82eDcf871d630F28EcC8056f25C1cdb",
    "recoveryBlsPubkey": "0xaf6c8e1ade5f1e0fdf588d9fc5f7cb3fd587d45cad8f0d7d473220820d142cd2d6985c290f70420acbed80ba0b285860",
    "recoveryBlsCommitment": "0x1a8c5c9f366d6573c16eecc52cc914fe2dcb112930151ee8e411211b52479fa5",
    "revision": 1,
    "nonce": "0x3333333333333333333333333333333333333333333333333333333333333333",
    "expiresAt": 1900000000,
    "recoveryBlsPath": "m/12381/8444/2/0-unhardened",
    "recoveryEvmPath": "m/44'/60'/0'/0/0"
  },
  "challenge": {
    "challengeId": "0x4444444444444444444444444444444444444444444444444444444444444444",
    "challengeHash": "0x4d8bcd61502ef993613917b47952d037750242abeefc249b677a8b8331661b6a",
    "expiresAt": 1900000000,
    "revision": 1,
    "evmTypedData": {
      "types": {
        "EIP712Domain": [
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "version",
            "type": "string"
          },
          {
            "name": "chainId",
            "type": "uint256"
          }
        ],
        "SolslotAdminRecoveryDrill": [
          {
            "name": "ceremonyId",
            "type": "bytes32"
          },
          {
            "name": "slot",
            "type": "uint8"
          },
          {
            "name": "dailyWallet",
            "type": "string"
          },
          {
            "name": "evmGuardian",
            "type": "address"
          },
          {
            "name": "recoveryBlsCommitment",
            "type": "bytes32"
          },
          {
            "name": "revision",
            "type": "uint64"
          },
          {
            "name": "nonce",
            "type": "bytes32"
          },
          {
            "name": "expiresAt",
            "type": "uint64"
          }
        ]
      },
      "primaryType": "SolslotAdminRecoveryDrill",
      "domain": {
        "name": "Solslot Admin Recovery",
        "version": "3",
        "chainId": 8453
      },
      "message": {
        "ceremonyId": "0x1111111111111111111111111111111111111111111111111111111111111111",
        "slot": 0,
        "dailyWallet": "chia_bls:0x92ec1525ab0585931ba49e0327a2cf1dc5c900ec4dca44da15effb49f3373413b4b3803573cb8d0f1ae17ced1b8c5cfe",
        "evmGuardian": "0xF278cF59F82eDcf871d630F28EcC8056f25C1cdb",
        "recoveryBlsCommitment": "0x1a8c5c9f366d6573c16eecc52cc914fe2dcb112930151ee8e411211b52479fa5",
        "revision": 1,
        "nonce": "0x3333333333333333333333333333333333333333333333333333333333333333",
        "expiresAt": 1900000000
      }
    },
    "blsSigningDigest": "0xbd1680d63abcfff238a4321451a983188ae038c6469dcf656b0893b1370d74d5",
    "recoveryBlsPath": "m/12381/8444/2/0-unhardened",
    "recoveryEvmPath": "m/44'/60'/0'/0/0"
  }
};
