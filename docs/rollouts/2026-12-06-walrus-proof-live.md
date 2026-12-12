# Walrus proof of a milestone, first live run (Dec 6, 2026)

**Feature:** the Walrus milestone proof and the release gate (v1.3.4 and v1.3.4.1, Phase W). **Where:** Arc Testnet and Walrus testnet, the production server (`api.ceedebooks.xyz`), the vendor portal and `admin.ceedebooks.xyz`. **Wallets:** every wallet is the builder's: the deployer, the approver, the agent and the contractor. The file is a demo file standing in for a deliverable.

## What was run

All times UTC, Dec 6, except the first upload.

1. Dec 5: the Morse CLI 0.14.0 was installed and a demo file was uploaded and read back, as recorded in [walrus.md](../walrus.md). That blob is not used below.
2. 12:53: a new `MilestoneEscrow` was deployed with `forge create` from a fresh keystore account that holds no role in the contract: [`0xD6A298023AEcE70E30f4101C092DbB1cF3b81981`](https://explorer.testnet.arc.io/address/0xD6A298023AEcE70E30f4101C092DbB1cF3b81981), transaction [`0x02f9b188...c16805`](https://explorer.testnet.arc.io/tx/0x02f9b188fc4e9c621e6ab37fc41c694920dba01b80097137f7882fcbdfc16805), block 75911157. Roles: the original business's agent `0x32B59A69...DE37b0` and approver `0xaE16D350...53eAaa`, and a new contractor `0xd6a7ac73dAb372e516fF040BC8Cb3eD96484d104` that applied to the business as a vendor and was accepted. Release limit 0.25 USDC. Two milestones: 0.05 USDC (requirements hash `0x0ea5a683...1d9985`) and 0.10 USDC (`0xe4c50e24...20d39f`).
3. 14:20: the escrow was funded with 0.3 USDC from the deployer account: [`0x0e28c344...0f5d`](https://explorer.testnet.arc.io/tx/0x0e28c3449a72bdcae500938bc89cf22822acf9c9f661b0c2994cfd35f9be0f5d), block 75921471. Read back with `cast call`: roles, limit 250000, two milestones, pending total 150000, both Pending.
4. The escrow was registered under the business from the admin site. Both milestones then showed "None: the agent will hold" in the new proof column.
5. Before 14:36: the deliverable, a 258-byte text file, was uploaded with `morse --json --upload-relay auto file upload ... --public`. Blob ID `MbqU0101qzgFIuM635Evkfc45bW5uznnyfpeEA2DvVo`, upload transaction on Sui `HLknFzR5K2xnSfn5yCMiuf4xCuVTP8r6N2wriP8fV8yQ`. The aggregator returned `http=200 bytes=258` and the downloaded file had the same SHA-256 as the local one: `407e47d3f6477895651b53f7b926fec7deefdb7b4b5c73ab0629f5ec17b95ee7`.
6. 14:36: in the vendor portal, signed in with the contractor wallet, the blob ID and the SHA-256 were recorded for milestone 0. The server read the blob from the aggregator, hashed it and stored the proof ("Proof verified and recorded").
7. About 14:39 to 14:40: dry runs on both milestones with merged pull request 937 of `foundry-rs/forge-std` as the evidence. Milestone 0 said release; milestone 1 said hold ("No Walrus proof of the deliverable verifies for this milestone") even though the pull request is merged. Nothing was recorded or sent.
8. 14:43: milestone 0 released from the admin site. The decision was recorded first, then the agent wallet sent two transactions: the commit [`0x7fd1497b...8588`](https://explorer.testnet.arc.io/tx/0x7fd1497b55e6e3555823b552ff83fbc55c27badea0f299477a7c4402fa698588) (block 75924220) and the release [`0x47dfc059...717b95`](https://explorer.testnet.arc.io/tx/0x47dfc059efa1432a843fe80b1a8abab4931068601309f7181c16b8527b717b95) (block 75924225, 0.05 USDC to the contractor). Decision hash `37408e86e1f8ac770d4eae3089388b1fbfd482e226278dfc51d332ce8999da98` (`ESCROW_RELEASED`).
9. 14:51: milestone 1 was released from the admin site with no proof recorded. The verdict was hold; `ESCROW_HELD`, decision hash `446954b3bdf1051ce762c7e2010018d8bf0024ebe628be94a122bc81d1838c56`, no transaction. Milestone 1 stays pending.

## Result

- Decoded from the chain: the release transaction called `releaseMilestone(0, 0x4d390b83fe7b1de927b04773ea287af6cd97a3abbe4e0aec752c2fb370cd4b09, 0x37408e86...da98)`. The first value is the evidence hash, the second the decision hash. The `MilestoneReleased` event carries both. The evidence hash is the hash of facts that include the Walrus blob ID, its SHA-256 and its size, so the release names the blob that was checked.
- After the release: milestone 0 status 1 (released), milestone 1 status 0 (pending), the contractor's USDC balance 50000 (0.05), the escrow 250000 (0.25).
- `GET /escrows/0xd6a298023aece70e30f4101c092dbb1cf3b81981/proofs` lists one proof, milestone 0. Milestone 1 has none and is not listed, because the public route lists only released milestones.
- On the proof page, the escrow card shows the blob (linked to the aggregator), the SHA-256, 258 bytes and the release transaction under milestone 0, and the Verify button on the release passed: the record's hash matches its stored text and a `MilestoneReleased` event with the same hash was found in block 75924225.
- The signed reasoning text names the blob, its hash and size, and says that a merged pull request and a Walrus proof show that code was merged and that a file with those bytes existed; neither shows that the requirements are met.

## What this does and does not show

- The contract cannot read Walrus. The backend reads the blob and the gate is in the agent's release path, not in the contract, and the approver's own release on the contract is not gated.
- A proof shows that a file with those exact bytes was readable on Walrus at the check. It does not show that the work is good. The milestone's requirements hash is a reference value, and pull request 937 is a stand-in for the work, as on Oct 28.
- The milestone 1 hold shows the gate for a milestone with no proof. A proof whose blob was wiped or changed, a replaced proof and a release the contract refuses were not run live; the first two are covered by tests.

## What failed, and what was not captured

- The first `forge create` printed a `Deployed to:` address and the deployer showed a balance of 0 on the server, and a read-back found no code. The cause was not the deployment: the RPC endpoint in the server's `.env` had stopped syncing and was serving state from block 75485644 (Fri Dec 4, 00:59:04 UTC), about 428,000 blocks behind the chain at the time (75913476). The explorer showed the deployment as a success. The server was switched to `https://rpc.testnet.arc.io`, read back correctly and the API was restarted. The old endpoint's operator was told. Anything the API read from the chain through the old endpoint between Dec 4 and Dec 6 may have been stale; no record was written in that window by this run. The health watch does not check that the chain endpoint is current.
- The dry run's and the hold's evidence hashes were not copied in full from the phone screen; the release's evidence hash was read from the chain. The hold's decision hash is in the public decision list.
- The deployer account's gas use was not recorded. The contract is not verified on the explorer, as for the first escrow.

## What changed afterwards

Nothing in the code. `ARC_TESTNET_RPC_URL` on the server was pointed at the public endpoint (`https://rpc.testnet.arc.io`) on Dec 6. On Dec 7 the Canteen team fixed their endpoint, it was checked to be in sync with the public one, and the server went back to the Canteen endpoint, which is what it uses now. Every address and transaction in this record was read through the public endpoint on Dec 6; the explorer shows the same transactions.

## Check it yourself

```bash
curl -s https://api.ceedebooks.xyz/escrows/0xd6a298023aece70e30f4101c092dbb1cf3b81981/decisions
curl -s https://api.ceedebooks.xyz/escrows/0xd6a298023aece70e30f4101c092dbb1cf3b81981/proofs
curl -s -o /tmp/m0.txt https://aggregator.walrus-testnet.walrus.space/v1/blobs/MbqU0101qzgFIuM635Evkfc45bW5uznnyfpeEA2DvVo && sha256sum /tmp/m0.txt
cast tx 0x47dfc059efa1432a843fe80b1a8abab4931068601309f7181c16b8527b717b95 input --rpc-url https://rpc.testnet.arc.io
```

The last command's output decodes with `cast calldata-decode "releaseMilestone(uint256,bytes32,bytes32)"`. The `sha256sum` of the downloaded file is the SHA-256 above while the blob is stored. Walrus testnet is wiped every few months, so the hashes and transactions here are the lasting evidence.
