# Rollout records

One short record for each thing that was run live on Arc Testnet: what was run, the transaction and the decision hash, what failed or was not captured, and what changed afterwards. Failures stay in. Every link points to the explorer or to a public API route, so each can be checked without trusting these pages.

Testnet USDC. The business in every record is the builder's own.

| Date (UTC) | Record | Version | Evidence |
|---|---|---|---|
| Oct 2 | [Domain payment](2026-10-02-domain-payment.md) | v1.2.1 | pay transaction `0x8c176242...ce5d0d`, 2.20 USDC, `manual` |
| Oct 4 | [Multi-business contracts](2026-10-04-multi-business-contracts.md) | v1.2.8 | `BudgetFactory` and `LedgerAnchor` addresses; two deploy bugs kept in |
| Oct 9 to 16 | [Shadow-mode payments](2026-10-shadow-mode-payments.md) | v1.2.8.3 | five approved decisions, five transactions, 8.47 USDC mirrored |
| Oct 12 | [First ledger anchor](2026-10-12-first-ledger-anchor.md) | v1.2.9.2 | sequence 9, transaction `0x24045426...a36639fb`; later anchors listed |
| Oct 15 | [Red team](2026-10-15-red-team.md) | v1.2.9.4 | the contract refused an unapproved payee; no pay hash exists, and why |
| Oct 15 | [Gateway deposit](2026-10-15-gateway-deposit.md) | v1.2.10.1 | 3 USDC, transaction `0xa022b539...caba3f` |
| Oct 21 | [Outcomes, first live reading](2026-10-outcomes-live.md) | v1.3.1 | `GET /outcomes` and its SQL |
| Oct 22 | [Demo path, first live run](2026-10-22-demo-run.md) | v1.3.1.1 | one paid (`0xc791305f...cbfebf`), two escalated; a counting bug it exposed |
| Oct 24 | [MilestoneEscrow, reference deployment](2026-10-24-milestone-escrow-deploy.md) | v1.3.2 | contract `0x9752F995...2971dd5`, read back and bytecode-compared; explorer source not verified; funded and used on Oct 28 (next row) |
| Oct 27 | [Escrow reads and the GitHub evidence check](2026-10-27-escrow-reads-and-evidence.md) | v1.3.2.1 | the reference escrow read through the API's code; merged pull request 937 of forge-std turned into facts and hash `0xe614b119...c5978e`; two missing pull requests failed |
| Oct 28 | [The agent's escrow release path, first live run](2026-10-28-escrow-release-live.md) | v1.3.2.3 | commit `0x73ac7434...a22421f0`, release `0xc49c13dd...b83f1f` (0.1 USDC, block 69485148); a hold and an escalation recorded, nothing sent; all our own wallets |
| Oct 29 | [The approver's escrow actions, first live run](2026-10-29-escrow-approver-actions-live.md) | v1.3.2.4 | pause `0x722515b4...56d0e8d7`, withdraw `0x058fd250...45ec1bfd`, reject `0xe078db71...664537d1`, approver release of 0.5 USDC `0x904a13bd...8adfaee6`, resume `0xe6fa3e83...31d58917`; all our own wallets |
| Oct 30 | [Proof-page view of escrows, first live check](2026-10-30-proof-page-escrows.md) | v1.3.2.5 | `GET /escrows/0x9752...dd5/decisions` returned three decisions; Verify on the release failed on the page, was fixed, then passed (block 69485148) |
| Oct 31 | [Earned vendors, first live run: one graduation](2026-10-31-earned-vendors-graduation-live.md) | v1.3.3 | `VENDOR_GRADUATED` hash `4dc3a786...28d1`, ledger sequence 26, no payment; revocation not run live |
| Nov 7 | [Autopay for an earned vendor, first live run](2026-11-07-autopay-live.md) | v1.3.3.1 | `VENDOR_AUTOPAY_ON` `724dc1b7...d859`, payment `0x2d07a50b...e3cb1e` (0.01 USDC, shadow, `auto`, block 71109657), `VENDOR_AUTOPAY_OFF` `51a9be1d...7d02`; `/stats` unchanged; turn-offs by a hold, escalation, refusal or disagreement not run live |
| Dec 6 | [Walrus proof of a milestone, first live run](2026-12-06-walrus-proof-live.md) | v1.3.4.1 | new escrow `0xD6A29802...b81981`; blob `MbqU0101...DvVo` recorded as proof; milestone 0 released (commit `0x7fd1497b...8588`, release `0x47dfc059...717b95`, block 75924225); milestone 1 held with no proof; a stalled RPC endpoint found and replaced |
| Dec 12 | [Walrus mainnet proof of a milestone, first live run](2026-12-12-walrus-mainnet-live.md) | v1.3.4.5 | blob `w3EhzGimux...LfEU` on Walrus mainnet, read back with a matching SHA-256 and recorded as the proof of milestone 1; milestone 1 (0.10 USDC) released on the Arc Testnet escrow (commit `0x0c4b570c...7ab2`, release `0x72304d8c...5c5d`) |

## Shipped but with no live run recorded here

These exist in the code and have not been run live. Treat none of them as evidence of live use: the pause with a stated reason (it writes permanent public ledger entries), the maker-checker release rule, Return to agent on a v2 contract, the milestone escrow's actions run only once each (the agent's release of milestone 0 on Oct 28 and the approver's pause, withdraw, reject, override and resume on Oct 29, see the records above), and not run live at all: the contract refusing the agent while paused, a non-approver wallet, an approver release of a rejected milestone and changing the agent or approver; the agent's release path when the contract refuses, when a confirmation fails or times out, or when it is retried, and a Gateway gasless spend (not built).

## Record format

What was run, where and by whom; the evidence (transaction, hash, route); the result; what was not captured; what changed afterwards; how to check it yourself.
