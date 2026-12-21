# Deploying the API at api.ceedebooks.xyz

The first-install steps come first. The upgrade sections that follow run newest first: apply every section between your version and the newest, oldest of those first.

Requirements: Ubuntu server, repo at `~/ceedebooks` with `.env` filled in (never committed), nginx, certbot (`python3-certbot-nginx`), ports 80 and 443 open (on Oracle Cloud: the VCN security list and the instance firewall).

1. **DNS** (Namecheap, Advanced DNS): `A` record, host `api`, value = the server's public IPv4, TTL automatic.
2. **Ledger key (first start):** the API refuses to start without a ledger signing key. Create it once, without showing it: `python3 scripts/ledger_key.py new --env .env`.
3. **Service:** `sudo cp deploy/ceedebooks-api.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now ceedebooks-api`
4. **Proxy:** `sudo cp deploy/nginx-api.conf /etc/nginx/sites-available/ceedebooks-api && sudo ln -s /etc/nginx/sites-available/ceedebooks-api /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx`
5. **HTTPS:** `sudo certbot --nginx -d api.ceedebooks.xyz` (certbot adds the 443 block, the redirect and auto-renewal).
6. **Check from outside the server:**
   - `curl -i https://api.ceedebooks.xyz/decisions/<hash>/verify` returns 200 JSON
   - `curl -i -X POST https://api.ceedebooks.xyz/vendors` returns 401 (no key)
7. **API keys:** `python3 scripts/create_api_key.py create --role vendor --vendor-id N --label <name>`. Never hand out the buyer key.

Notes: `TRUST_PROXY=1` is set in the unit so rate limits apply per real client (nginx overwrites `X-Forwarded-For`). The SQLite file (`ceedebooks.db` in the repo folder unless `CEEDEBOOKS_DB_PATH` is set) holds the audit log and keys: back it up and keep it out of git.

## Public proof page at ceedebooks.xyz

1. DNS: the `@` `A` record points at the server (already set).
2. Files: `sudo mkdir -p /var/www/ceedebooks && sudo cp site/index.html site/styles.css site/app.js site/verify.js site/logo.png site/favicon.png site/apple-touch-icon.png /var/www/ceedebooks/` (re-run after any change to `site/`).
3. nginx: `sudo cp deploy/nginx-site.conf /etc/nginx/sites-available/ceedebooks-site && sudo ln -s /etc/nginx/sites-available/ceedebooks-site /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx`
4. HTTPS: `sudo certbot --nginx -d ceedebooks.xyz`
5. The page calls `api.ceedebooks.xyz` (allowed by the API's CORS default) and public Arc RPC endpoints (allowed by the page's Content-Security-Policy; the page also loads two Google Fonts families, allowed in the same policy). If you add another RPC to `site/verify.js`, add it to `connect-src` in the nginx file too.
6. After the API first restarts on v1.2.4 the audit table gains a `chain_tx_hash` column automatically. Backfill the domain payment once:
   `python3 -c "import sqlite3,os; c=sqlite3.connect(os.environ.get('CEEDEBOOKS_DB_PATH','./ceedebooks.db')); c.execute(\"UPDATE audit_log SET chain_tx_hash='0x8c176242a84235a884d5790edf4a9aed403d87619359373e11f2e27141ce5d0d' WHERE reasoning_hash='46f65d7786a368e6e0814c938b8af9a7f6bed20bb1196478ac0a32708fa6f14a'\"); c.commit(); print(c.total_changes)"`
   It should print `1`.

## Admin site at admin.ceedebooks.xyz

Sign-in is a wallet signature from whoever `approver()` returns on the contract. There are no passwords or API keys to hand out.

1. DNS: add an `A` record, host `admin`, value = the server's public IPv4.
2. Files: `sudo mkdir -p /var/www/ceedebooks-admin && sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js admin/logo.png admin/favicon.png admin/apple-touch-icon.png /var/www/ceedebooks-admin/` (re-run after any change to `admin/`).
3. nginx: `sudo cp deploy/nginx-admin.conf /etc/nginx/sites-available/ceedebooks-admin && sudo ln -s /etc/nginx/sites-available/ceedebooks-admin /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx`
4. HTTPS: `sudo certbot --nginx -d admin.ceedebooks.xyz`
5. Restart the API once so CORS includes the admin origin (it is the default; set `ADMIN_ORIGIN` only to change it): `sudo systemctl restart ceedebooks-api`.
6. Open the site in a wallet app's browser (MetaMask mobile) or a browser with the MetaMask or Rabby extension.

### Moving the approver to a wallet that lives only in your wallet app

The approver was the deployer key in the server `.env`. Rotate it so a server breach cannot be an admin breach. Each step is an on-chain transaction: run it only after reading it.
1. Fund the new wallet with a little USDC for gas (plain transfer from the old key).
2. `proposeApprover(<new wallet>)` from the old key (`cast send`).
3. Open the admin site with the new wallet: it shows **Accept admin role**. One transaction later it is the approver.
4. Check with `cast call <BudgetEnforcer> "approver()(address)"`.
Keep the new wallet's seed phrase offline. If the approver wallet is lost, nobody can approve vendors or change limits.

## Vendor portal at portal.ceedebooks.xyz

Vendors apply and sign in with a wallet signature. No keys or passwords are issued, and the portal never asks a wallet for a transaction.

1. DNS: add an `A` record, host `portal`, value = the server's public IPv4.
2. Files: `sudo mkdir -p /var/www/ceedebooks-portal && sudo cp portal/index.html portal/business.html portal/portal.css portal/lib.js portal/portal.js portal/business.js portal/logo.png portal/favicon.png portal/apple-touch-icon.png /var/www/ceedebooks-portal/` (re-run after any change to `portal/`).
3. nginx: `sudo cp deploy/nginx-portal.conf /etc/nginx/sites-available/ceedebooks-portal && sudo ln -s /etc/nginx/sites-available/ceedebooks-portal /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx`
4. HTTPS: `sudo certbot --nginx -d portal.ceedebooks.xyz`
5. Restart the API so CORS includes the portal origin (it is the default; set `PORTAL_ORIGIN` only to change it): `sudo systemctl restart ceedebooks-api`. The first start after v1.2.7 adds the `origin` column to `invoices`, creates the application tables, and relabels the hand-run domain payment as `manual`.
6. Check from outside: `curl -s -X POST https://api.ceedebooks.xyz/apply/challenge -H 'Content-Type: application/json' -d '{"address":"0x0000000000000000000000000000000000000001"}'` returns a challenge, and `curl -i https://api.ceedebooks.xyz/admin/applications` returns 401.

Reviewing applications: the admin site has an **Applications** tab. Accepting one only creates the vendor record. The vendor cannot be paid until you approve its wallet on-chain in the **Vendors** tab with your own signature.

The portal loads its typeface (Bricolage Grotesque, the same as the proof page) from Google Fonts, so its Content-Security-Policy allows `fonts.googleapis.com` and `fonts.gstatic.com`. If you set the portal up before that line existed, update the live config in place (do not copy the repo file over it: certbot has edited the live one):
`sudo sed -i "s#style-src 'self'; img-src#style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src#" /etc/nginx/sites-available/ceedebooks-portal && sudo nginx -t && sudo systemctl reload nginx`

## Upgrading to v2.0.0 (new files only; nothing to deploy)

The `shared/` directory and `deploy/nginx/snippets/security.conf` are new and no live page or nginx config uses them yet, so nothing is copied to a web root and nothing restarts. `git pull` is enough. The first host to use them comes with v2.0.0.1.

## Upgrading to v1.3.4.6 (docs only)

Nothing to deploy. `git pull` is enough.

## Upgrading to v1.3.4.5 (a Walrus proof names its network)

One column (`milestone_proofs.network`, added when the API starts; every earlier proof reads `testnet`), two optional settings and changes in the vendor portal, the admin site and the proof page. No contract, ledger, hash-format or route change. The server needs outbound https to `aggregator.walrus-mainnet.walrus.space` as well as the testnet host, and still holds no Sui key.

1. Check your state: `cd ~/ceedebooks && git switch main && git pull --ff-only && git status --short` (expect `Switched to branch 'main'`, then nothing listed).
2. Extract the tarball over the tree: `tar xzf ~/v1.3.4.5-files.tar.gz`, then `git status --short` must list exactly the files in the tarball list.
3. Run the tests with the CI placeholder variables (905 tests): `ARC_TESTNET_RPC_URL=http://localhost:8545 DEPLOYER_PRIVATE_KEY=0x01 GROQ_API_KEY=ci-placeholder BUDGET_ENFORCER_ADDRESS=0x47D8a05a0d31aFA492A9F4A37A8991ED4aa683fB CIRCLE_API_KEY=ci-placeholder CIRCLE_ENTITY_SECRET=ci-placeholder python3 -m pytest agent/tests -q` (expect `905 passed`), then `node site/verify.test.js > /tmp/n.txt 2>&1; tail -1 /tmp/n.txt` (expect `JS_TESTS_OK`).
4. Back up the database: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.4.5`.
5. Restart and wait: `sudo systemctl restart ceedebooks-api && sleep 15`, then `curl -s https://api.ceedebooks.xyz/businesses | head -c 200`.
6. Copy the pages: `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/`, `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/`, and the portal files to its web root as in earlier sections.
7. Check both aggregators from the server: `curl -s -o /dev/null -w '%{http_code}\n' https://aggregator.walrus-testnet.walrus.space/v1/blobs/XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ` (200 while the demo blob is stored) and `curl -s -o /dev/null -w '%{http_code}\n' https://aggregator.walrus-mainnet.walrus.space/v1/api` (any answer other than a connection failure shows the host is reachable).
8. The two settings need no change unless Walrus moves a host: `WALRUS_AGGREGATOR_TESTNET_HOST` and `WALRUS_AGGREGATOR_MAINNET_HOST` (bare host names).

## Upgrading to v1.3.4.4 (README and docs only)

Nothing to deploy. `git pull` is enough.

## Upgrading to v1.3.4.3 (the outside-business statements removed)

A small change in `backend/outcomes.py` and the proof page. No schema, contract, ledger or environment change.

1. Extract the files and run `pytest agent/tests/` with the CI placeholder variables (867 tests) and `node site/verify.test.js`.
2. Restart the API: `sudo systemctl restart ceedebooks-api` and wait 15 seconds. Check: `curl -s https://api.ceedebooks.xyz/outcomes | python3 -c "import sys,json; print(repr(json.load(sys.stdin)['outside_businesses']['statement']))"` (expect `''` while no outside business is confirmed).
3. Re-copy the proof page: `sudo cp site/index.html site/app.js site/verify.js /var/www/ceedebooks/`, then hard-refresh. The Outcomes block shows no "Outside businesses" line and the Evidence list has no "First outside vendor" card.

To go back: check out v1.3.4.2, restart the API and re-copy the proof page.

## Upgrading to v1.3.4.2 (the first live run, documents only)

Nothing to deploy: no code, route, schema, contract or environment change. `git pull` is enough; no restart is needed. If your `ARC_TESTNET_RPC_URL` points at an endpoint that has stalled, see the [rollout record](../docs/rollouts/2026-12-06-walrus-proof-live.md).

## Upgrading to v1.3.4.1 (the proof shown)

Two new read routes and three front ends. No contract, ledger, schema, environment or hash-format change. Deploy v1.3.4 first (its step 2 to 4), then:

1. Extract the files and run `pytest agent/tests/` with the CI placeholder variables (867 tests) and, after `forge build`, `node portal/portal.test.js`, `node admin/admin.test.js` and `node site/verify.test.js`.
2. Restart the API: `sudo systemctl restart ceedebooks-api` and wait 15 seconds. Check the public route: `curl -s https://api.ceedebooks.xyz/escrows | head -c 300`, then `curl -s https://api.ceedebooks.xyz/escrows/<an escrow address from that list>/proofs` (expect JSON with `proofs`).
3. Re-copy the three front ends with the file lists in the sections above for the proof page, the admin site and the portal (`site/`, `admin/`, `portal/`), then hard-refresh each.

To go back: check out v1.3.4, restart the API and re-copy the three front ends.

## Upgrading to v1.3.4 (Walrus proofs and the release gate)

One new vendor route, one new module (`agent/walrus.py`), one new table (`milestone_proofs`, created when the API starts) and a change in the agent's release path. No contract, ledger, environment or hash-format change. The server needs outbound https to `aggregator.walrus-testnet.walrus.space` and holds no Sui key. After this release the agent no longer releases a milestone on a merged pull request alone: the contractor's proof must verify too.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.4` (from `~/ceedebooks`; outside the repo folder).
2. Extract the files and run `pytest agent/tests/` with the CI placeholder variables (855 tests). No Node file changed.
3. Restart the API: `sudo systemctl restart ceedebooks-api` and wait 15 seconds. Check the table exists: `sqlite3 ceedebooks.db ".schema milestone_proofs"` (expect a `CREATE TABLE` with `blob_id` and `sha256`). Check the route needs a session: `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.ceedebooks.xyz/vendor/escrows/1/milestones/0/proof` (expect 401).
4. Check the server can read Walrus: `curl -s -o /dev/null -w '%{http_code}\n' https://aggregator.walrus-testnet.walrus.space/v1/blobs/XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ` (expect 200 while the demo blob is stored; see [`docs/walrus.md`](../docs/walrus.md)).

To go back: check out the previous tag and restart the API. The table stays and is harmless. Escrow releases by the agent then need only the merged pull request again.

## Upgrading to v1.3.3.4 (the health watch)

A new script (`scripts/health_watch.py`) and two systemd units. No API change, so the API needs no restart; no schema, contract or ledger change.

1. Create a Discord webhook in the channel that should get alerts (Channel settings, Integrations, Webhooks), copy its URL, and add one line to `~/ceedebooks/.env`: `DISCORD_WEBHOOK_URL=<the URL>`. Never commit it or paste it into a chat.
2. Install the units: `sudo cp deploy/ceedebooks-health.service deploy/ceedebooks-health.timer /etc/systemd/system/ && sudo systemctl daemon-reload`.
3. Check the setup without posting: `cd ~/ceedebooks && python3 scripts/health_watch.py --dry-run` (expect six lines starting `ok`, exit code 0).
4. Check Discord: `python3 scripts/health_watch.py --test-webhook` (expect `test message posted` and the message in the channel).
5. Start the timer: `sudo systemctl enable --now ceedebooks-health.timer`, then `systemctl list-timers ceedebooks-health.timer` (expect a next run within 10 minutes).
6. Test an alert once: `sudo systemctl stop ceedebooks-api`, wait 25 minutes (two runs fail, then the DOWN message arrives), then `sudo systemctl start ceedebooks-api` and wait 10 minutes (the RECOVERED message arrives). To see it at once, run `HEALTH_FAIL_AFTER=1 python3 scripts/health_watch.py` while the API is stopped, then start it and run the script again.

To go back: `sudo systemctl disable --now ceedebooks-health.timer` and remove the two unit files. Nothing is written to the database or the ledger; the only file it keeps is `~/.ceedebooks-health.json` (its alert state).

## Upgrading to v1.3.3.3 (README and docs only)

Nothing to deploy: no code, route, schema, contract or environment change. `git pull` is enough; no restart is needed.

## Upgrading to v1.3.3.2 (vendor trust on the proof page and in the admin site; docs corrections)

One new public read-only API route (`GET /businesses/{slug}/vendor-trust`), a new module (`agent/vendor_trust.py`), extra fields in the answer of `GET /admin/earned-vendors`, and changed admin and proof-page files. No schema, contract, environment, hash-format or ledger change: the route writes nothing. The release also corrects documentation and comments; no behaviour changes besides the new route and the new fields.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.3.2` (from `~/ceedebooks`; outside the repo folder).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (755 tests) and the Node suites one at a time: `node site/verify.test.js` (expect `JS_TESTS_OK`), `node admin/wallet.test.js`, `node admin/admin.test.js` and `BIZ=acme node admin/admin.test.js` (the admin runs expect `ADMIN_SMOKE_OK`), then `node portal/portal.test.js` and `node portal/business.test.js` (all six runs CI makes).
3. Restart the API: `sudo systemctl restart ceedebooks-api` and wait 15 seconds. Check: `curl -s https://api.ceedebooks.xyz/businesses/ceedebooks/vendor-trust` answers with JSON (a `vendors` list; a vendor appears once it has a streak or a trust record).
4. Re-copy the admin site and the proof page: `sudo cp admin/admin.js /var/www/ceedebooks-admin/` and `sudo cp site/index.html site/app.js site/verify.js /var/www/ceedebooks/`, then hard-refresh both.
5. Live check (read only): the proof page, under "Businesses using it", shows a "Vendor trust" block with each vendor's streak, graduated state, autopay state and revocations; press "Check it" on one record and confirm it verifies. In the admin Vendors tab the Earned vendors panel shows a Revocations column and a "Trust records" list. `/stats`, `/outcomes` and `GET /businesses/ceedebooks/traction` read the same before and after.

To go back: restore the previous files and restart. Nothing was written to the database or the ledger by this release.

## Upgrading to v1.3.3.1 (autopay for an earned vendor)

New API routes, a new table (`autopay_switches`) and a new column (`invoices.auto`), both added on first start, and changed admin and proof-page files. No contract or environment change. Nothing pays by itself until the owner signs a switch for a graduated vendor.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.3.1` (from `~/ceedebooks`; outside the repo folder).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (741 tests) and the Node suites one at a time: `node site/verify.test.js` (expect `JS_TESTS_OK`), `node admin/wallet.test.js`, `node admin/admin.test.js` and `BIZ=acme node admin/admin.test.js` (the admin runs expect `ADMIN_SMOKE_OK`), then `node portal/portal.test.js` and `node portal/business.test.js` (all six runs CI makes).
3. Restart the API: `sudo systemctl restart ceedebooks-api` and wait 15 seconds. Check: `curl -s https://api.ceedebooks.xyz/businesses` answers.
4. Re-copy the admin site and the proof page: `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/` and `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/`, then hard-refresh both.
5. Live check on our own test business and test vendor only, one step at a time: in the admin Vendors tab, for a graduated vendor, set a small cap, press "Turn autopay on" and sign; confirm a `VENDOR_AUTOPAY_ON` record in the proof page feed and `GET /ledger/verify?business=ceedebooks` still `ok`. Then submit one shadow invoice for that vendor within the cap and confirm it is paid without a click, labelled `auto`, with `/stats` unchanged. Press "Turn off" afterwards.

To go back: restore the previous files and restart. The new table and column are harmless to older code. Switch records already written stay in the signed ledger (they cannot be removed); older code lists them as decisions and does not act on any switch, so every payment would again need the owner's approval.

## Upgrading to v1.3.3 (earned vendors: the rule and the record)

New API routes, a new column (`businesses.earn_after`, added on first start with the default 5), and changed admin and proof-page files. No contract or environment change. Nothing pays by itself in this release.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.3` (from `~/ceedebooks`; outside the repo folder).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (717 tests) and the Node suites one at a time: `node site/verify.test.js` (expect `JS_TESTS_OK`), `node admin/wallet.test.js`, `node admin/admin.test.js` and `BIZ=acme node admin/admin.test.js` (the admin runs expect `ADMIN_SMOKE_OK`), then `node portal/portal.test.js` and `node portal/business.test.js` (all six runs CI makes).
3. Restart the API: `sudo systemctl restart ceedebooks-api` and wait 15 seconds. Check: `curl -s https://api.ceedebooks.xyz/businesses` answers.
4. Re-copy the admin site and the proof page: `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/` and `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/`, then hard-refresh both.
5. Live check on our own test business (it needs no payment): in the admin Vendors tab set the number to a value one of your vendors already meets (the panel shows each vendor's streak), press Save, and confirm a `VENDOR_GRADUATED` record appears in the proof page feed, `GET /decisions/<hash>/verify` returns `verified: true`, `GET /ledger/verify?business=ceedebooks` still returns `ok`, and `/stats` is unchanged. Set the number back to 5 afterwards (a graduation already written stays). The first run, with the numbers read, is in the Oct 31 rollout record.

To go back: restore the previous files and restart. The `earn_after` column is harmless to older code. Graduation records already written stay in the signed ledger (they cannot be removed) and older code simply lists them as decisions.

## Upgrading to v1.3.2.5 (the public view of escrows on the proof page)

One new public API route and new proof-page files. No contract, schema or environment change, nothing to back up.

1. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (699 tests at that release, about 1 minute here, longer on a small server) and `node site/verify.test.js` (expect `JS_TESTS_OK`).
2. Restart the API for the new route: `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the proof page: `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/` and hard-refresh `ceedebooks.xyz`. The page-wide Content-Security-Policy needs no change: it only calls the API and the public RPC.
4. Check the route: `curl -s https://api.ceedebooks.xyz/escrows/0x9752F995739C8A171AbD24944925EaF4d2971dd5/decisions` lists the three recorded decisions (a release, a hold and an escalation), and `curl -s -o /dev/null -w '%{http_code}' https://api.ceedebooks.xyz/escrows/0x0000000000000000000000000000000000000001/decisions` answers 404. On the proof page a **Milestone escrows** section appears with the escrow's state and the decisions; press Verify on the release (milestone 0): all four steps pass and the verdict reads Verified. A held or escalated decision reads "recorded off-chain only", which is correct: nothing was sent.

To go back: re-copy the proof-page files and restart from v1.3.2.4. The new route disappears and nothing else changes.

## Upgrading to v1.3.2.4 (the approver's actions on an escrow, admin site only)

No backend, contract, schema or environment change: nothing to back up, no pytest run and no service restart. Only the admin site's files change.

1. Extract the files, then check them: `node admin/wallet.test.js && node admin/admin.test.js && BIZ=acme node admin/admin.test.js` (expect `WALLET_TESTS_OK`, then `ADMIN_SMOKE_OK` twice; the wallet test needs `forge build` to have been run once).
2. Re-copy the admin site: `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/` and hard-refresh `admin.ceedebooks.xyz`.
3. Open the Escrows tab with the escrow's approver wallet: each escrow card now shows Approver actions (pause, release as approver, reject, withdraw). With any other wallet it shows who the approver is and no buttons. Do not press any of them without your explicit go-ahead: each sends a real transaction from your wallet. The first live run (pause, withdraw, reject, release as approver, resume, one at a time) is in `docs/rollouts/2026-10-29-escrow-approver-actions-live.md`.

To go back: re-copy the admin files from v1.3.2.3. Nothing else changed.

## Upgrading to v1.3.2.3 (the agent's release path for an escrow)

No contract change and no new environment variable. The database gains an `escrow_releases` table on the first start; nothing existing changes. The routes only act for a registered escrow whose agent is the business's agent wallet, and nothing runs by itself: a release happens only when a signed-in admin calls the release route.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.2.3` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (693 tests, about 5 minutes), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the admin site (it gained an Escrows tab): `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/` and hard-refresh `admin.ceedebooks.xyz`. No restart is needed for this step.
4. Check the API: `curl -s https://api.ceedebooks.xyz/escrows` still answers `{"escrows":[]}` and an unauthenticated `POST /admin/escrows/1/milestones/0/decision` answers 401.
5. Do not release from the Escrows tab without your explicit go-ahead: a release sends two real transactions from the agent wallet. The first live run (a hold, an escalation and one 0.1 USDC release, one step at a time) is in `docs/rollouts/2026-10-28-escrow-release-live.md`.

To go back: stop the service and check out v1.3.2.2. The `escrow_releases` table is ignored by the old code.

## Upgrading to v1.3.2.2 (documentation only)

No code, contract, schema or environment change, so no restart, no backup and no test run are needed on the server. Pull the files (or check out the tag) so the server's copy of the docs matches, and read the README at the new tag.

## Upgrading to v1.3.2.1 (escrow reads, registration and the evidence dry run)

No contract change and no new environment variable. The database gains an `escrows` table on the first start; nothing existing changes. The server never deploys an escrow and holds no escrow key.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.2.1` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (642 tests, about 5 minutes), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Check the API: `curl -s https://api.ceedebooks.xyz/escrows` prints `{"escrows":[]}` until one is registered, and an unauthenticated `POST /admin/escrows` answers 401.
4. Check the chain read and GitHub from the server (read-only): write a short helper that calls `escrow_chain.escrow_for(<escrow address>).snapshot()` and `asyncio.run(evidence.github_pr("<owner>", "<repo>", <number>))` with `PYTHONPATH=.` after `set -a; . ./.env; set +a`. A merged pull request prints facts and an `evidence_hash`; a number that does not exist prints `FetchFailed ... 404`. If every call is refused with "did not go to a public address", the server reaches the internet through a proxy; the fetch rules do not allow that, so route GitHub traffic directly.
5. Registering an escrow needs the approver wallet's sign-in, so it is done through the API with a signed admin session; the admin site has no screen for it yet.

To go back: stop the service and check out v1.3.2. The `escrows` table is ignored by the old code.

## Upgrading to v1.3.2 (the MilestoneEscrow contract)

No server change: no Python, API, site or database change, no new environment variable and no restart. The release adds `contracts/MilestoneEscrow.sol` and its 42 Foundry tests. Nothing calls the contract yet.

1. Extract the files, then from `~/ceedebooks` run `forge test`. It should end with `111 tests passed, 0 failed`. The first compile of the escrow with `via_ir` takes a couple of minutes.
2. Deploying an escrow is optional and is an on-chain step from a wallet you choose (the server never deploys). Use a key kept outside `.env` and the repo, read it into a shell variable only, and compute each milestone's requirements hash with `cast keccak "<text>"`. The three roles must be different addresses. Amounts are USDC in 6 decimals:

```bash
forge create contracts/MilestoneEscrow.sol:MilestoneEscrow \
  --rpc-url $ARC_TESTNET_RPC_URL --private-key $KEY --broadcast \
  --verify --verifier blockscout --verifier-url https://explorer.testnet.arc.io/api/ \
  --constructor-args $AGENT $APPROVER $CONTRACTOR 0x3600000000000000000000000000000000000000 $AGENT_LIMIT "[$AMOUNT0,$AMOUNT1]" "[$HASH0,$HASH1]"
```

3. Read the deployment back: `cast call <escrow> "agent()(address)"`, `"approver()(address)"`, `"contractor()(address)"`, `"agentReleaseLimit()(uint256)"`, `"milestoneCount()(uint256)"` and `"milestones(uint256)(uint256,bytes32,uint8)" 0` all with `--rpc-url $ARC_TESTNET_RPC_URL`. Funding is a plain USDC transfer to the escrow address. A deployed escrow is frozen: a change is a new deployment.
4. Explorer verification of the reference deployment failed ([known issues, #12](../docs/known-issues.md)). To compare the code instead: `forge inspect contracts/MilestoneEscrow.sol:MilestoneEscrow deployedBytecode` against `cast code <escrow>`: the length and the last 106 hex characters should match, and only the immutable values differ.

To go back: nothing to undo on the server; check out v1.3.1.2 to drop the files. A deployed escrow stays on the chain.

## Upgrading to v1.3.1.2 (rollout records, evidence-first README, traction counting fix)

No contract change, no new environment variable and no schema change. One public change: `GET /businesses/{slug}/traction` now counts only the agent's own traffic (origin `agent`) in `live` and `latest_paid`, and adds a `not_traction` block with the manual and demo counts. The per-business card on the proof page and the text the admin site builds for `arc-canteen update-traction` follow it.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.1.2` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (526 tests), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the proof page: `sudo cp site/index.html site/app.js site/verify.js /var/www/ceedebooks/`. Hard-refresh it.
4. Check the API: `curl -s https://api.ceedebooks.xyz/businesses/ceedebooks/traction | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['live'], d['not_traction'])"` prints the agent's own live counts, then the manual and demo counts apart. The demo payment (DEMO-1-A) and the relabelled test runs are in the second part and not in the first.
5. Check the page: choose the business in the Businesses list at `https://ceedebooks.xyz`; the card says "Live (the agent's own traffic)" and a line "Shown apart, not counted above" with the demo and manual figures.

To go back: stop the service and check out v1.3.1.1.

## Upgrading to v1.3.1.1 (the demo path)

No contract change and no new environment variable; no schema change. Note one public change: the Paid, Held and Escalated totals now leave out demo decisions, so old demo-relabelled rows drop out of them.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.1.1` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (522 tests), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the sites: `sudo cp site/index.html site/app.js site/verify.js /var/www/ceedebooks/` and `sudo cp admin/admin.js /var/www/ceedebooks-admin/`. Hard-refresh both.
4. Check the API: `curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.ceedebooks.xyz/demo/seed` prints `401` (it needs an admin session). `curl -s https://api.ceedebooks.xyz/stats | python3 -m json.tool | head` still answers.
5. Check the page: `https://ceedebooks.xyz` shows "Try it in 5 minutes" after "How a payment is decided". On the admin site, the Invoices tab shows "Try the demo" with a "Load demo data" button. Running it spends only a little gas from the agent wallet; do it once and read the three decisions.

To go back: stop the service and check out v1.3.1. Demo rows already created stay in the database as origin `demo`.

## Upgrading to v1.3.1 (Outcomes on the proof page)

No contract change and no new environment variable. The first start adds one column, `invoices.settled_at`; nothing is rewritten. Payments made before this release have no settled time, so the median seconds to payment starts empty and fills as new invoices are paid (the response counts the earlier ones as `without_timing`).

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.1` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (507 tests), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the proof page: `sudo cp site/index.html site/app.js site/verify.js /var/www/ceedebooks/`. Hard-refresh the page (the browser may hold the old scripts).
4. Check the API: `curl -s https://api.ceedebooks.xyz/outcomes | python3 -m json.tool | head -40` shows `outside_businesses` with its statement, `by_ownership` and the `queries`. `curl -s "https://api.ceedebooks.xyz/outcomes?business=ceedebooks" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['scope'],d['by_ownership']['own']['agent']['processed'])"` prints `ceedebooks` and the number of invoices processed.
5. Check the page: open `https://ceedebooks.xyz`; under "What the agent has decided so far" the **Outcomes** block shows one row for the builder's own businesses, and a line on confirmed outside businesses once the operator has confirmed one. Choose a business in the Businesses list: the block follows it.

To go back: stop the service and check out v1.3.0.2. The new column is ignored by the old code.

## Upgrading to v1.3.0.2 (documentation only)

No code, contract, schema or environment change, so no restart, no backup and no test run are needed on the server. Pull the files (or check out the tag) so the server's copy of the docs matches.

## Upgrading to v1.3.0.1 (documentation only)

No code, contract, schema or environment change, so no restart, no backup and no test run are needed on the server. Pull the files (or check out the tag) so the server's copy of the docs matches.

## Upgrading to v1.3.0 (oversight: maker-checker, pause with a reason, figures written by code)

No contract change and no new environment variable. The database gains two invoice columns (`submitted_by`, `held_because`) and a `pause_log` table on the first start; nothing is rewritten and older invoices keep a null submitter (they are not blocked by maker-checker).

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.3.0` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables (491 tests), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the admin site and the vendor portal: `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/` and `sudo cp portal/index.html portal/business.html portal/portal.css portal/lib.js portal/portal.js portal/business.js /var/www/ceedebooks-portal/`. Hard-refresh both pages (the browser may hold the old scripts).
4. Check the API: `curl -s https://api.ceedebooks.xyz/businesses | head -c 300` answers, and `curl -s https://api.ceedebooks.xyz/pause-status` answers `{"business":"ceedebooks","paused":false,...}` (`paused` is null if the chain could not be read).
5. Optional live check of the pause banner (two on-chain transactions from the approver wallet, so read each wallet prompt): in the admin site's Limits tab type a reason, press Pause all payments and sign; the red banner with the reason shows on every admin page and on the vendor portal, and `/pause-status` shows `paused: true` with the reason. Then press Resume payments with a reason and sign; the banner disappears. `GET /ledger/verify?business=ceedebooks` must still say `ok: true`. The reason is public, so put no private data in it.

To go back: stop the service and check out v1.2.10.1. The new columns and table are ignored by the old code. `ADMIN_PAUSED` and `ADMIN_RESUMED` ledger entries, if you made any, stay in the chain and still verify.

## Upgrading to v1.2.10.1 (Gateway deposit from the agent wallet)

No contract or database change. One optional environment variable: `GATEWAY_WALLET_ADDRESS` defaults to Circle's GatewayWallet on every testnet, `0x0077777d7EBA4688BDeF3E311b846F25870A19B9` (Circle's contract-addresses page, `developers.circle.com/gateway/references/contract-addresses`), so leave it unset. The deposit is a script you run by hand; the API never deposits or spends.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.10.1` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables.
3. Restart the service so it loads the new code: `sudo systemctl restart ceedebooks-api`, wait about 15 seconds, then check `curl -s https://api.ceedebooks.xyz/businesses | head -c 300`.
4. Dry run (reads only: no audit row, nothing sent): `cd ~/ceedebooks && set -a && . ./.env && set +a && PYTHONPATH=. python3 scripts/gateway_deposit.py --business ceedebooks --amount 1 --dry-run`. It prints the agent wallet, the Gateway Wallet address, the USDC balance and the Gateway balance. Compare the Gateway Wallet address with Circle's page before going on.
5. The deposit (manual, on-chain, up to 2 transactions from the agent wallet; read each prompt before typing yes): the same command without `--dry-run`. Step 1 writes the audit row, step 2 approves the exact amount to the Gateway Wallet (skipped if that allowance exists), step 3 calls `deposit`. The amount is capped at 5 USDC. Gateway credits a deposit after finality, so the balance can take a few minutes.
6. Check: the admin Overview card "Gateway balance (agent wallet)" shows the deposit, and the transaction hash the script printed opens on the Arc explorer.

A plain USDC transfer to the Gateway Wallet loses the funds; the script never does one. If step 3 fails after step 2, the Gateway Wallet keeps an allowance of the exact amount and no USDC has moved; running the script again skips step 2.

To go back: stop the service and check out v1.2.10. A `GATEWAY_DEPOSIT` row, if you made one, stays in the ledger, and USDC deposited into Gateway stays in Gateway.

## Upgrading to v1.2.10 (Gateway balance on the admin Overview)

No contract or database change, and no new environment variable (`GATEWAY_API_URL` already defaults to Circle's testnet API). The service reads Circle Gateway's balance for each business's agent wallet; nothing is deposited or spent.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.10` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables, then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Re-copy the admin site: `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/`.
4. Check the Gateway API itself (no key): `curl -s -X POST https://gateway-api-testnet.circle.com/v1/balances -H 'Content-Type: application/json' -d '{"token":"USDC","sources":[{"domain":26,"depositor":"<agent wallet address>"}]}'` answers 200 with a `balances` list.
5. Check the app: sign in to the admin site; the Overview shows a "Gateway balance (agent wallet)" card with a number, or "Unavailable" if the API could not be read. Hard-refresh the page if the card is missing (the browser may hold the old `admin.js`).

To go back: stop the service and check out v1.2.9.5. Nothing in the database needs undoing.

## Upgrading to v1.2.9.5 (live approver on the public list, documentation)

No contract, database or environment change. `GET /businesses` now reads each contract's `approver()`, so restart the service.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.9.5` (from `~/ceedebooks`).
2. Extract the files, run `pytest agent/tests/` with the CI placeholder variables, then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds.
3. Check: `curl -s https://api.ceedebooks.xyz/businesses | grep -o '"approver":"[^"]*"'` shows the current on-chain approver for each business.

To go back: stop the service and check out v1.2.9.4. Nothing in the database needs undoing.

## Upgrading to v1.2.9.4 (return to agent, re-run, optional deployer key, red team)

No contract change and no database change. Admin site: an escalated invoice on a multi-business contract gets a "Return to agent" button (your wallet sends `reopenEscalation`), and an invoice in `error` gets "Re-run". The service no longer needs `DEPLOYER_PRIVATE_KEY`.

1. Back up (from `~/ceedebooks`): `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.9.4`.
2. Apply the patch and run the tests with the CI placeholder variables: `ARC_TESTNET_RPC_URL=http://localhost:8545 DEPLOYER_PRIVATE_KEY=0x01 GROQ_API_KEY=ci-placeholder BUDGET_ENFORCER_ADDRESS=0x47D8a05a0d31aFA492A9F4A37A8991ED4aa683fB CIRCLE_API_KEY=ci-placeholder CIRCLE_ENTITY_SECRET=ci-placeholder PYTHONPATH=. python3 -m pytest agent/tests -q 2>&1 | tail -2`.
3. Restart with the old `.env` first: `sudo systemctl restart ceedebooks-api && sleep 15 && sudo journalctl -u ceedebooks-api -n 30 --no-pager | tail -8`.
4. Re-copy the admin site: `sudo cp admin/admin.js admin/wallet.js /var/www/ceedebooks-admin/`.
5. Remove the deployer key from the server: open `.env` with `nano .env`, delete the whole `DEPLOYER_PRIVATE_KEY=...` line, save, then restart as in step 3. Check it started: `curl -s https://api.ceedebooks.xyz/businesses | head -c 300` prints your business, and `sudo journalctl -u ceedebooks-api -n 10 --no-pager` shows no "Missing required env var". Keep the key in your own shell or password manager if you still run `forge` or `cast` yourself. It holds no power over any contract since the approver rotation.
6. Re-run an `error` invoice from the admin site's Invoices tab only if you want to test it; nothing is sent unless every check passes.
7. The red team (optional, manual, on-chain, sends 2 transactions and an anchor from the agent wallet; read each prompt before typing yes): `cd ~/ceedebooks && set -a && . ./.env && set +a && PYTHONPATH=. python3 scripts/red_team.py --business ceedebooks`. A refusal prints "Refused, as required". If it prints that the contract accepted the payment, stop there and do not continue; that is a failure of the contract's checks.

To go back: stop the service and check out v1.2.9.3. There is nothing to undo in the database; a `RED_TEAM_REFUSED` row, if you made one, stays in the ledger.

## Upgrading to v1.2.9.3 (model-versus-rules log)

No contract change and no ledger change. The first start adds five columns to `audit_log` (older rows stay null). From then on each invoice decision is hashed in format 3 and records the model's second opinion beside the rules' verdict. The rules verdict is the only one that acts. The model call adds at most 3 seconds to an invoice; set `MODEL_COMPARE=0` in `.env` to turn it off.

1. Back up (from `~/ceedebooks`): `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.9.3`.
2. Apply the patch and run the tests with the CI placeholder variables: `ARC_TESTNET_RPC_URL=http://localhost:8545 DEPLOYER_PRIVATE_KEY=0x01 GROQ_API_KEY=ci-placeholder BUDGET_ENFORCER_ADDRESS=0x47D8a05a0d31aFA492A9F4A37A8991ED4aa683fB CIRCLE_API_KEY=ci-placeholder CIRCLE_ENTITY_SECRET=ci-placeholder PYTHONPATH=. python3 -m pytest agent/tests -q 2>&1 | tail -2`.
3. Restart: `sudo systemctl restart ceedebooks-api && sleep 15 && sudo journalctl -u ceedebooks-api -n 30 --no-pager | tail -8`.
4. Re-copy the proof page: `sudo cp site/app.js site/verify.js /var/www/ceedebooks/`.
5. Check: `curl -s https://api.ceedebooks.xyz/metrics/decisions | python3 -m json.tool | head -30` shows zero totals until a new invoice is processed; `curl -s "https://api.ceedebooks.xyz/ledger/verify?business=ceedebooks" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['ok'],d['fully_verified'])"` still prints `True True`.
6. Ask the model once, with no invoice and nothing on-chain (it prints the opinion and the seconds it took; `None` means no usable answer inside 3 seconds): `cd ~/ceedebooks && set -a && . ./.env && set +a && PYTHONPATH=. python3 -c "import asyncio,time;from agent import second_opinion as s;t=time.time();print(asyncio.run(s.ask_model({'po_and_receipt_match':True,'match_note':'PO, receipt, and vendor wallet all match','runway_ok':True,'vendor_registered_onchain':True})), round(time.time()-t,2))"`.
7. Process one shadow or test invoice, then open its decision on the proof page: the record shows the rules verdict and the model's opinion (or "No model second opinion"), and all hash checks pass.

To go back: stop the service and check out v1.2.9.2. The new columns are additive and the older code ignores them; format 3 records written meanwhile will not be checked by older proof-page code.

## Upgrading to v1.2.9.2 (on-chain ledger anchor)

No contract change, no hash change, no ledger change. The first start adds the `ledger_anchors` table. Nothing is sent on-chain until you run the anchor script yourself. Each business's own agent wallet pays the gas.

1. Back up (from `~/ceedebooks`): `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.9.2`.
2. Apply the patch, run `pytest agent/tests/` (set the CI placeholder variables first), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds. `sudo journalctl -u ceedebooks-api -n 30` should show no errors.
3. Re-copy the proof page: `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/`.
4. Read-only check: `cd ~/ceedebooks && set -a && . ./.env && set +a && PYTHONPATH=. python3 scripts/anchor_ledger.py status` shows, per business, the agent wallet, its gas, the ledger head and the on-chain anchor.
5. First anchor per business (an on-chain transaction, sent from that business's agent wallet): `PYTHONPATH=. python3 scripts/anchor_ledger.py anchor --business ceedebooks`. It prints the call and asks for `yes`. Repeat with `--business <slug>` for each other business.
6. Check: `curl -s "https://api.ceedebooks.xyz/ledger/verify?business=ceedebooks"` shows `"fully_verified": true` and `anchor.status` `match`. On the proof page, press **Verify the whole chain**.
7. Only after every first anchor worked, add `LEDGER_ANCHOR_AUTO=1` to `.env` and restart the service. The job then anchors every 25 new entries or 6 hours, only when the head moved.

To go back: stop the service and check out v1.2.9.1; the `ledger_anchors` table is additive. An anchor already on-chain stays there. If the ledger is ever restored from an older backup, `/ledger/verify` will fail with `anchored_entries_missing`, which is the check working.

## Upgrading to v1.2.9.1 (owner-created categories, entered invoice amounts)

No contract change and no ledger or hash change. The first start adds the `categories` table and seeds the home business with categories 0 (Data Oracle) and 1 (Infrastructure), so its history reads the same. Every other business starts with no categories: **until its owner adds one and signs its limit, that business cannot create a purchase order or an invoice** (the admin Overview says so).

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.9.1` (from `~/ceedebooks`).
2. Apply the patch, run `pytest agent/tests/` (set the CI placeholder variables first), then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds. `sudo journalctl -u ceedebooks-api -n 30` should show no errors.
3. Re-copy the admin site and the vendor portal: `sudo cp admin/index.html admin/admin.css admin/wallet.js admin/admin.js /var/www/ceedebooks-admin/` and `sudo cp portal/index.html portal/business.html portal/portal.css portal/lib.js portal/portal.js portal/business.js /var/www/ceedebooks-portal/`.
4. Check: sign in to the admin site, open **Limits and safety**: the home business shows Data Oracle and Infrastructure with their limits and a Ready status. The **Purchase orders** form lists only Ready categories. The vendor portal's invoice form shows the order amount filled in and editable.
5. For each other business, its owner adds a category in **Limits and safety** and signs its daily limit (a wallet transaction); only then can it raise a purchase order.

To go back: stop the service, restore `~/backups/ceedebooks.db.pre-1.2.9.1` (or leave the database: the `categories` table is additive and the older code ignores it) and check out v1.2.9.

## Upgrading to v1.2.9 (hash-chained ledger, archive, relabel tool)

The first start adds the `ledger` table and chains every existing decision once, in order, under a genesis entry per business. It needs a ledger signing key: **the API refuses to start without one**, because without it nothing could be logged and so nothing could be paid. The key is an Ed25519 seed, not a wallet key; it moves no money, but anyone who holds it can forge ledger entries.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.9` (from `~/ceedebooks`).
2. Install the new dependency: `pip install -r agent/requirements.txt` (adds `cryptography`).
3. Create the key without showing it: `python3 scripts/ledger_key.py new --env .env`. It prints only the public key and a key id. Keep a copy of `.env` in your backups: if the seed is lost, old entries can no longer be shown to be signed by the published key.
4. Pull or apply the patch, run the tests, then `sudo systemctl restart ceedebooks-api` and wait about 15 seconds. `sudo journalctl -u ceedebooks-api -n 30` should show no "Ledger ... FAILED" line.
5. Check from outside: `curl -s https://api.ceedebooks.xyz/.well-known/ledger-key` shows the public key (the same as step 3); `curl -s https://api.ceedebooks.xyz/ledger/verify` returns `"ok": true`, and so does `?business=<slug>` for each other business.
6. Re-copy the sites that changed: the proof page (`site/app.js`) and the admin site (`admin/admin.js`), with the commands in their sections above.

**Archiving a business** (operator, admin site, Businesses tab, **Archive**): it leaves the public list and totals, takes no new activity, and still verifies. The proof page says how many are archived, never which. **Unarchive** brings it back. The home business cannot be archived.

**Relabelling test invoices** (rule: a payment to a wallet you control is `demo`, not `agent`): `PYTHONPATH=. python3 scripts/relabel_origin.py list --wallets <your wallet>,<another>` shows the rows and changes nothing; it prints the exact `apply` command, which only works with the code `list` printed and a typed `yes`.

To go back: stop the service, restore `~/backups/ceedebooks.db.pre-1.2.9` and check out v1.2.8.3. Do not just run the old code on this database: decisions it logs would have no ledger entry and `/ledger/verify` would report them as unchained.

## Upgrading to v1.2.8.3 (shadow mode)

The first start adds `mode`, `real_amount` and `real_currency` to `invoices` (every existing invoice stays `live`) and creates the `decision_verdicts` table. No contract changes and no new environment variables.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.8.3` (from `~/ceedebooks`).
2. Pull, then `sudo systemctl restart ceedebooks-api`.
3. Re-copy the three sites (each changed): the proof page (`index.html`, `styles.css`, `app.js`, `verify.js`), the admin site (`admin.js`) and the portal (`business.js`), with the commands in their sections above.
4. Check from outside: `curl -s https://api.ceedebooks.xyz/businesses/ceedebooks/traction` returns the live and shadow blocks (shadow all zero, agreement `rate` null); `curl -s https://api.ceedebooks.xyz/stats` now has a `shadow` block.
5. Try it on testnet first: in the admin site's Invoices tab submit a shadow invoice against a received purchase order, approve it, and open the transaction link on the proof card.

To go back: stop the service, restore `~/backups/ceedebooks.db.pre-1.2.8.3` and check out v1.2.8.2. The new columns and table are ignored by the old code.

## Upgrading to v1.2.8.2 (business onboarding)

No database migration to run by hand: the first start adds the `business_applications` table and two indexes, and keeps every row. Back up first anyway.

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.8.2` (from `~/ceedebooks`).
2. Pull, then `sudo systemctl restart ceedebooks-api`. `BUDGET_FACTORY_ADDRESS` is optional: the deployed Arc Testnet factory is the default.
3. Re-copy the three sites (the proof page, the admin site and the portal all changed; the portal now also has `business.html` and `business.js`):
   - `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/`
   - the admin site files, as in its section above
   - the portal files, as in the portal section above (the list now includes `business.html` and `business.js`)
4. Check from outside: `curl -s https://api.ceedebooks.xyz/businesses` lists one business (the home business); `curl -s -o /dev/null -w '%{http_code}\n' https://api.ceedebooks.xyz/operator/business-applications` prints 401; open `https://portal.ceedebooks.xyz/business.html` and confirm the Connect wallet button appears; sign in to the admin site and confirm the **Businesses** tab is there (only for the home business's admin).
5. The portal's nginx Content-Security-Policy needs no change (the page only calls the API and your wallet).

Accepting a business is one click in the Businesses tab; it creates that business's agent wallet. If Circle cannot create it, the tab shows "The agent wallet could not be created right now; nothing was accepted": try again in a minute, nothing was changed. Then tell the owner to open `business.html` with the same wallet. They fund their pool from their admin page with **Add funds** (never the wallet's normal Send: the contract only accepts a USDC token transfer) and send a little USDC to the agent wallet for fees. They create their contract, then fund it and the agent wallet's fee balance themselves. Mark a business as outside (admin site, Businesses tab) only after you have confirmed a real outside party owns it and real money is on the other side of its payments.

To go back: stop the service, restore `~/backups/ceedebooks.db.pre-1.2.8.2` and check out v1.2.8.1. The new table is ignored by the old code.

## Upgrading to v1.2.8.1 (multi-tenant backend)

The first start migrates the database in place: it adds `business_id` to every table, rebuilds `purchase_orders` and `invoices` so their numbers are unique per business, and records the live contract as business 1. Take a copy first and rehearse it on the copy:

1. Back up: `mkdir -p ~/backups && cp ceedebooks.db ~/backups/ceedebooks.db.pre-1.2.8.1` (from `~/ceedebooks`).
2. Rehearse: `CEEDEBOOKS_DB_PATH=/tmp/rehearsal.db` with a copy of the file, then `PYTHONPATH=. python3 -c "import asyncio; from backend import models; from agent import decision_log; asyncio.run(models.init_db()); asyncio.run(decision_log.init_db()); print('migrated')"` and check `sqlite3 /tmp/rehearsal.db "select id,slug,enforcer_address,contract_version,status from businesses; select count(*), min(business_id), max(business_id) from invoices;"` (one business, version 1, every invoice in business 1).
3. Pull, then `sudo systemctl restart ceedebooks-api`.
4. Re-copy the proof page: `sudo cp site/index.html site/styles.css site/app.js site/verify.js /var/www/ceedebooks/` (`verify.js` and `app.js` changed).
5. Existing API keys keep working (they become business 1's keys). Check `curl -s https://api.ceedebooks.xyz/stats` and the verify button on one old decision.

To go back: stop the service, restore `~/backups/ceedebooks.db.pre-1.2.8.1` and check out the previous tag. Do not run the old code on a migrated database.
