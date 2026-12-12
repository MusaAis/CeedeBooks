# Walrus milestone proofs

This page says how a contractor's deliverable is stored on Walrus with Morse, how the server checks it, and what was run.

## What a proof is

A contractor uploads the deliverable for one milestone to Walrus with the Morse CLI, from their own machine and with their own Sui key. They then give the server two things: the blob ID and the SHA-256 of the file.

The server holds no Sui key and no WAL. It reads the blob from the aggregator of the network the proof names, testnet or mainnet, hashes the bytes and keeps the proof only if the hash matches the one given.

A verified proof shows that a blob with these exact bytes was readable on Walrus at the time of the check. It does not show that the work is good. The escrow contract cannot read Walrus; the check is made by the backend, and the approver's own override on the contract is not gated by it.

## Commands that were run

Run on the server (Ubuntu) on Dec 5, 2026, Morse CLI 0.14.0, Sui and Walrus testnet. Output is quoted from the terminal.

```bash
npm i -g @arcadiasystems/morse-cli      # prints peer-dependency warnings about typescript, then "changed 32 packages"
morse --version                          # 0.14.0
morse config add testnet --network testnet
morse account import                     # key and keystore password are asked for with hidden input
morse status                             # profile testnet, network testnet, account set
```

Keys are never passed as flags. `MORSE_PRIVATE_KEY` is the non-interactive alternative and is not used on the server.

### Upload

A direct upload from the server failed:

```bash
morse --json file upload ~/demo-deliverable.txt --public -n ceedebooks-demo-m1
```

```json
{"error": {"title": "Network issue", "description": "Walrus call failed: Too many failures while writing blob XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ to nodes (walrus.startBlobUpload)", "exitCode": 5}}
```

The same upload through the relay worked. `--json` and `--upload-relay` are global options and go before `file`. The relay charges a small tip, capped at 10000000 MIST by default.

```bash
morse --json --upload-relay auto file upload ~/demo-deliverable.txt --public -n ceedebooks-demo-m1
```

```json
{
  "network": "testnet",
  "digest": "BQbZbG58wj42hq9tpUbutdTggqjg7kpSXMX8k7gJVgUA",
  "gasUsedMist": "3774198",
  "fileId": "0xac185544463f00ded891e9e6d6a9b761e1142e5747652ace52c7c6925bc177bb",
  "blobObjectId": "0xa598ad7545db58df298273390ddd7cdbf1f69fe02cf22fb67f34b3e6851764de",
  "blobId": "XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ",
  "viewUrl": "https://aggregator.walrus-testnet.walrus.space/v1/blobs/XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ"
}
```

The upload prints the blob ID. The file ID and the blob ID are different values: the proof uses the blob ID.

### Read back

```bash
morse --json file list --hydrate --limit 5
morse --json file get 0xac185544463f00ded891e9e6d6a9b761e1142e5747652ace52c7c6925bc177bb
```

Both return the file's record: `id`, `owner`, `blobId`, `blobObjectId`, `name`, `contentType`, `size` (48) and `createdAtMs`. `list` adds `members` and `kind` ("full").

### Check from the outside

```bash
curl -s -o /tmp/fetched.txt -w 'http=%{http_code} bytes=%{size_download}\n' \
  https://aggregator.walrus-testnet.walrus.space/v1/blobs/XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ
sha256sum /tmp/fetched.txt ~/demo-deliverable.txt
```

The answer was `http=200 bytes=48`, and both files hash to `9b5b790c52ade03409d78b3f6f5a6a941040f10ed42b74d00a7b17387488538d`. A plain GET with no key and no redirect returns the exact bytes, so the server can verify a proof the same way.

## How the server checks a proof

- Route: `POST /vendor/escrows/{id}/milestones/{index}/proof`, signed-in vendor only. The vendor's wallet must be the escrow's contractor, read from the chain.
- Fetch: `agent/walrus.py` calls `agent/safe_fetch.py` with the aggregator host of the named network as the only allowed host: https, public addresses only, no redirects, 1 MiB cap, six seconds. The host for each network is a server setting, never part of the request.
- Result: the proof is stored only if the SHA-256 of the fetched bytes equals the one given. A missing blob or an unreachable aggregator stores nothing.
- One blob proves one milestone of a business. A proof can be replaced until a release of that milestone is claimed.
- The network (`testnet` by default, or `mainnet`) is stored with the proof and is part of the facts that are hashed. A blob that exists only on the other network is not found, so nothing is recorded.

## How the release uses it

The agent's dry run and its release both read the stored blob again. The facts they hash are the pull request's facts plus a `walrus` entry (blob ID, SHA-256, size), or `null` when no proof verifies. The evidence hash sent to `releaseMilestone` covers that entry, so the release on the chain names the exact blob that was checked.

- No proof, or a stored blob whose bytes no longer match: the verdict is a recorded hold and nothing is sent.
- Walrus cannot be read: the request answers 502 and nothing is decided or recorded.
- A proof replaced between the dry run and the release: the release answers 409 and asks for a new dry run.
- A milestone above the agent's limit still goes to the approver, and the approver's own release on the contract is not gated by any proof.

## Mainnet (v1.3.4.5)

Walrus mainnet runs on Sui mainnet. Storage costs WAL and the transactions cost SUI; there is no faucet. Walrus runs no public publisher on mainnet, so an upload goes through the Morse CLI (with its upload relay, which takes a small tip in SUI). The facts below are from the Walrus network reference and the Morse 0.14.0 README, read on Dec 12.

| | Testnet | Mainnet |
|---|---|---|
| Aggregator host | `aggregator.walrus-testnet.walrus.space` | `aggregator.walrus-mainnet.walrus.space` |
| Morse | the default network | `--network mainnet`, or a profile made with `morse config add mainnet --network mainnet --upload-relay auto` |
| Cost | test tokens | real SUI (gas) and WAL (storage) |

The upload command for mainnet is `morse --network mainnet --json --upload-relay auto file upload <file> --public -n <name>`. Global options go before the subcommand. The `--json` output carries a `network` field. The proof needs the `blobId`, not the `fileId`.

Server settings: `WALRUS_AGGREGATOR_TESTNET_HOST` and `WALRUS_AGGREGATOR_MAINNET_HOST` (bare host names; the defaults are the two above). Run live on Dec 12: a mainnet upload with Morse, a read back from the mainnet aggregator with a matching SHA-256, a proof recorded with network `mainnet` and a release that names it ([record](rollouts/2026-12-12-walrus-mainnet-live.md)). Only Walrus is on mainnet; the escrow stays on Arc Testnet.

## The live run (Dec 6)

A new escrow, a proof recorded in the vendor portal, a release of 0.05 USDC and a hold on a milestone with no proof were run on Arc and Walrus testnet. The transactions, hashes and what failed are in the [rollout record](rollouts/2026-12-06-walrus-proof-live.md).

## Where the proof is shown (v1.3.4.1)

- Vendor portal: the vendor sees their escrows (`GET /vendor/escrows`), each milestone's state and proof, and an upload form for a pending milestone. The browser hashes the file and sends only the blob ID and the hash.
- Admin site: a "Walrus proof" column, the proof on the dry run and in the release confirmation.
- Proof page (public): for each released milestone, the network, the blob ID linked to that network's aggregator, the SHA-256, the size and the Arc release transaction. The link is built in the browser from the blob ID and the network.

## What has not been checked

- How long the aggregator serves a blob after its paid storage epochs end. The upload used the default of 3 epochs.
- Whether the testnet aggregator or the relay stays available. Walrus testnet is wiped every few months, so a stored blob can disappear; the blob ID, hash and release transaction are therefore also kept in the evidence records.
- Uploads larger than 1 MiB. The server refuses them.
- A proof whose blob has been wiped or changed after it was recorded, and a proof replaced after the dry run, were not run live; tests cover both.

Next: the route is listed in [api.md](api.md).
