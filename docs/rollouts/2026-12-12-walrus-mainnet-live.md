# Walrus mainnet proof of a milestone, first live run (Dec 12, 2026)

**Feature:** a Walrus proof names its network (v1.3.4.5, Phase W piece 5). **Where:** Walrus mainnet (storage on Sui mainnet) and Arc Testnet (the escrow), the production server (`api.ceedebooks.xyz`), the vendor portal and `admin.ceedebooks.xyz`. **Wallets:** the contractor, the approver and the agent are the builder's. The mainnet storage account is a new key made on the server for this run (it is not the testnet key); it was funded with 2 SUI and 30 WAL sent by the builder, the SUI having come from the Arc and Walrus challenge host's offer to cover the mainnet cost. The file is a demo file standing in for a deliverable. The escrow stays on Arc Testnet with test USDC.

## What was run

Times UTC, Dec 12 (Lagos is UTC+1).

1. The v1.3.4.5 files were deployed on the server (905 Python tests and the proof-page tests passed there before the restart). The restart first failed because the server's service file points at `/home/ubuntu/ceedebooks` and the repository directory had been renamed to `CeedeBooks`; the directory was renamed back and the API came up. The `milestone_proofs.network` column was added on start and the existing Dec 6 proof reads `testnet`.
2. From the server, `https://aggregator.walrus-mainnet.walrus.space/v1/api` answered HTTP 200.
3. A `mainnet` Morse profile (`--network mainnet --upload-relay auto`) was added and a new key was generated and imported into Morse's encrypted keystore without being printed: account `0x780ed78306d89d06d8d07d8c9ea1069ae11677f10f0a94fc531355ad96394458`.
4. The account was funded with 2 SUI and 30 WAL. Read back through the Sui GraphQL endpoint: SUI `2000000000` MIST and WAL `30000000000`. (The public JSON-RPC answered "Method not found", it has been deprecated.)
5. A fresh 116-byte text file with a timestamp and a random value was made and hashed: SHA-256 `6ba4625cb926bfee64a7403411f988e3ba763cdb59b3ce103039ee4df3e1867d`.
6. The file was uploaded once with `morse --profile mainnet --json --upload-relay auto --max-tip 10000000 file upload ./milestone-1-mainnet.txt --public -n milestone-1`. Output: network `mainnet`, Sui transaction `BH8upwitctUpnUhtdmxrXHWbbM4GEMNq9hCUtkPPQrBx`, gas `2820998` MIST, blob ID `w3EhzGimuxh_BChbfJ4PzxXYEbTCtnJnJ8eWNSvLfEU`, blob object `0xd8281ad3ead447008927dbbcf44cd7d1e2ca3e25da57a1afa74381fdb8cd35b3`, file ID `0x35701723c9c06950a1d21777d6bce658b66375165cd39f67328d24c68e514c2c`.
7. Read back from the mainnet aggregator on the server: 116 bytes, the same SHA-256 as the local file.
8. 21:29: in the vendor portal, with the network set to Walrus mainnet, the blob ID and the SHA-256 were recorded for milestone 1 (0.10 USDC) of the escrow [`0xD6A298023AEcE70E30f4101C092DbB1cF3b81981`](https://explorer.testnet.arc.io/address/0xD6A298023AEcE70E30f4101C092DbB1cF3b81981). The server read the blob from the mainnet aggregator, hashed it and stored the proof with network `mainnet`. The portal and the admin site show "mainnet" with the proof.
9. About 21:37: a dry run on milestone 1 with merged pull request 937 of `foundry-rs/forge-std` as the evidence. Verdict: release. The reasoning names "Walrus mainnet blob w3EhzGimuxh_BChbfJ4PzxXYEbTCtnJnJ8eWNSvLfEU ... 116 bytes (read again just now)". Nothing was recorded or sent.
10. 21:38: milestone 1 was released from the admin site. The decision was recorded, then the agent wallet sent two transactions on Arc Testnet: the commit [`0x0c4b570cc2058e166bcc2da66578309c020290aeba9ce92aa50f5c29a2c27ab2`](https://explorer.testnet.arc.io/tx/0x0c4b570cc2058e166bcc2da66578309c020290aeba9ce92aa50f5c29a2c27ab2) (`commitDecision`, block 77007392, fee 0.002057 USDC) and the release [`0x72304d8c9a96e2015780ceb3123390d4231c15eaafbe7c8a16474cf6b4d35c5d`](https://explorer.testnet.arc.io/tx/0x72304d8c9a96e2015780ceb3123390d4231c15eaafbe7c8a16474cf6b4d35c5d) (block 77007396, fee 0.003886 USDC). The explorer shows 0.1 USDC moved from the escrow to the contractor wallet `0xd6a7ac73dAb372e516fF040BC8Cb3eD96484d104`. The admin site then shows milestone 0 released with the testnet proof and milestone 1 released with the mainnet proof.

## Result

- A Walrus mainnet blob was uploaded, read back with a matching hash, recorded as the proof of milestone 1 and named in the evidence hash behind a release. The network is part of the proof's facts, so the same bytes on the other network would give a different evidence hash.
- The two proofs of this escrow are on two networks, and the admin site, the portal and the proof page each show which.

## What this does and does not show

- The same limits as the Dec 6 run: the contract cannot read Walrus, the gate is in the agent's release path, a proof shows that a file with those bytes was readable at the check and not that the work is good, and pull request 937 is a stand-in for the work.
- Only Walrus is on mainnet. The escrow, the USDC and the release are on Arc Testnet.
- Storage was paid for the default number of epochs and the aggregator will serve the blob only while that storage lasts. The blob ID, the hash and the release transaction are the lasting evidence.

## What was not captured

- The WAL and relay tip the upload cost (the upload output carries only the Sui gas) and the account's balances after the run were not read back.
- The dry run's and the release's evidence and decision hashes were not copied in full from the phone screen. They are in the public decision list and in the `MilestoneReleased` event.
- The Foundry tests, `admin/wallet.test.js` and the GitHub CI run for v1.3.4.5 are not part of this record.

## What changed afterwards

Nothing in the code.

## Check it yourself

```bash
curl -s https://api.ceedebooks.xyz/escrows/0xd6a298023aece70e30f4101c092dbb1cf3b81981/proofs
curl -s -o /tmp/m1.txt https://aggregator.walrus-mainnet.walrus.space/v1/blobs/w3EhzGimuxh_BChbfJ4PzxXYEbTCtnJnJ8eWNSvLfEU && sha256sum /tmp/m1.txt
cast tx 0x72304d8c9a96e2015780ceb3123390d4231c15eaafbe7c8a16474cf6b4d35c5d input --rpc-url https://rpc.testnet.arc.io
```

The `sha256sum` is the SHA-256 above while the blob is stored.
