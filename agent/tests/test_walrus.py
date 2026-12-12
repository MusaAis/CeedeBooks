"""Phase W1 (v1.3.4): a contractor's Walrus proof for one milestone. Walrus (the aggregator) and the chain are always mocked.
The real aggregator answer for the demo blob was read on Dec 5 (docs/walrus.md); these tests never touch the network."""
import asyncio
import hashlib
import inspect

import aiosqlite
import httpx
import pytest
from fastapi.testclient import TestClient

from agent import escrow_chain, safe_fetch, walrus
from agent.config import config
from backend import auth, main, models, vendor_auth

PUBLIC = "140.82.112.5"
ESC = "0x" + "e1" * 20
ESC_B = "0x" + "e2" * 20
V1 = "0x" + "c4" * 20     # contractor of ESC
V2 = "0x" + "c5" * 20
CONTENT = b"CeedeBooks Walrus demo deliverable, milestone 1\n"
SHA = hashlib.sha256(CONTENT).hexdigest()
BLOB = "XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ"   # the demo blob read on Dec 5
BLOB_2 = "B" * 43
BODY = {"blob_id": BLOB, "sha256": SHA}


def snap(contractor=V1, address=ESC, **kw):
    s = {"address": address, "agent": "0x" + "a1" * 20, "approver": "0x" + "ee" * 20, "contractor": contractor, "usdc": config.usdc_address,
         "paused": False, "agent_release_limit_usdc": "0.25", "balance_usdc": "1", "pending_usdc": "0.8", "withdrawable_usdc": "0.2",
         "milestones": [
             {"index": 0, "amount_usdc": "0.1", "requirements_hash": "0x" + "11" * 32, "status": "pending", "agent_can_release": True},
             {"index": 1, "amount_usdc": "0.1", "requirements_hash": "0x" + "22" * 32, "status": "pending", "agent_can_release": True},
             {"index": 2, "amount_usdc": "0.2", "requirements_hash": "0x" + "33" * 32, "status": "released", "agent_can_release": False}]}
    s.update(kw)
    return s


class FakeEscrow:
    registry = {}

    def __init__(self, address, **kw):
        self.view, self.broken = snap(address=address, **kw), False

    def snapshot(self):
        if self.broken:
            raise RuntimeError("unreadable")
        return {**self.view, "milestones": [dict(m) for m in self.view["milestones"]]}


class Aggregator:
    """A fake Walrus aggregator: serves bytes by blob id, records every URL asked for."""

    def __init__(self, monkeypatch):
        self.blobs, self.urls, self.status, self.headers = {BLOB: CONTENT}, [], 200, {}
        monkeypatch.setattr(safe_fetch, "_transport", httpx.MockTransport(self.serve))

        async def resolver(host):
            return [PUBLIC]
        monkeypatch.setattr(safe_fetch, "_resolver", resolver)
        monkeypatch.setattr(safe_fetch, "_peer_ip", lambda response: PUBLIC)

    def serve(self, request):
        self.urls.append(str(request.url))
        blob_id = request.url.path.rsplit("/", 1)[-1]
        if self.status != 200 or blob_id not in self.blobs:
            return httpx.Response(self.status if self.status != 200 else 404, content=b"")
        return httpx.Response(200, content=self.blobs[blob_id], headers=self.headers)


@pytest.fixture(autouse=True)
def _env(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "db_path", str(tmp_path / "walrus.db"))
    asyncio.run(models.init_db())
    vendor_auth.reset()
    auth.request_limiter.reset()
    auth.failed_auth_limiter.reset()
    main._escrow_cache.clear()
    monkeypatch.setattr(config, "rate_limit_per_min", 1000)
    monkeypatch.setattr(config, "failed_auth_per_min", 1000)
    FakeEscrow.registry = {ESC.lower(): FakeEscrow(ESC), ESC_B.lower(): FakeEscrow(ESC_B, contractor=V2)}
    monkeypatch.setattr(escrow_chain, "escrow_for", lambda address: FakeEscrow.registry[address.lower()])


@pytest.fixture
def agg(monkeypatch):
    return Aggregator(monkeypatch)


@pytest.fixture
def client():
    with TestClient(main.app) as c:
        yield c


def _business_two():
    async def go():
        async with aiosqlite.connect(config.db_path) as db:
            cur = await db.execute("INSERT INTO businesses (name, slug, enforcer_address, status, created_at) VALUES ('Two', 'two', ?, 'active', 0)",
                                   ("0x" + "22" * 20,))
            await db.commit()
            return cur.lastrowid
    return asyncio.run(go())


def _seed(business_id=1, wallet=V1, escrow=ESC, name="Acme"):
    """A vendor with a signed-in session, and the escrow registered to the business. Returns (headers, escrow_id, vendor_id)."""
    vendor_id = asyncio.run(models.save_vendor(business_id, name, wallet))
    try:
        escrow_id = asyncio.run(models.add_escrow(business_id, escrow, "0x" + "ad" * 20))
    except Exception:  # already registered by an earlier seed in this test
        escrow_id = asyncio.run(models.get_escrow_by_address(escrow))["id"]
    token = vendor_auth.start_session(business_id, vendor_id, wallet.lower())["token"]
    return {"Authorization": "Bearer " + token}, escrow_id, vendor_id


def _post(client, h, eid, index=0, body=BODY):
    return client.post(f"/vendor/escrows/{eid}/milestones/{index}/proof", json=body, headers=h)


# ---- the wrapper

def test_verify_returns_the_facts_for_the_real_bytes(agg):
    facts = asyncio.run(walrus.verify(BLOB, SHA))
    assert facts == {"kind": "walrus_blob", "blob_id": BLOB, "sha256": SHA, "size": len(CONTENT), "network": "testnet"}
    assert agg.urls == [f"https://aggregator.walrus-testnet.walrus.space/v1/blobs/{BLOB}"]


def test_verify_refuses_bytes_that_do_not_match_the_declared_hash(agg):
    with pytest.raises(walrus.ProofRefused, match="does not match"):
        asyncio.run(walrus.verify(BLOB, "0" * 64))
    agg.blobs[BLOB] = CONTENT + b"x"   # the blob changed: the declared hash no longer holds
    with pytest.raises(walrus.ProofRefused, match="does not match"):
        asyncio.run(walrus.verify(BLOB, SHA))


def test_verify_refuses_an_empty_blob(agg):
    agg.blobs[BLOB] = b""
    with pytest.raises(walrus.ProofRefused, match="empty"):
        asyncio.run(walrus.verify(BLOB, hashlib.sha256(b"").hexdigest()))


@pytest.mark.parametrize("blob,sha", [("short", SHA), (BLOB + "x", SHA), ("../etc/passwd" + "A" * 30, SHA), (BLOB, SHA.upper()),
                                      (BLOB, SHA[:-1]), (None, SHA), (BLOB, None), ("A" * 42 + "=", SHA), ("A" * 42 + "/", SHA)])
def test_verify_refuses_bad_shapes_before_any_request(agg, blob, sha):
    with pytest.raises(walrus.ProofRefused):
        asyncio.run(walrus.verify(blob, sha))
    assert agg.urls == []


def test_a_missing_blob_or_a_down_aggregator_is_a_failed_read_not_a_proof(agg):
    with pytest.raises(safe_fetch.FetchFailed):
        asyncio.run(walrus.verify(BLOB_2, SHA))          # 404: no such blob
    agg.status = 503
    with pytest.raises(safe_fetch.FetchFailed):
        asyncio.run(walrus.verify(BLOB, SHA))


def test_the_size_cap_is_one_mebibyte():
    assert walrus.MAX_PROOF_BYTES == 1024 * 1024   # a literal, so a changed cap fails here and not only in step with itself


def test_the_fetch_is_given_exactly_the_aggregator_host_and_the_cap(agg, monkeypatch):
    seen = {}

    async def spy(url, hosts, max_bytes, headers=None):
        seen.update(url=url, hosts=set(hosts), max_bytes=max_bytes)
        return CONTENT
    monkeypatch.setattr(safe_fetch, "fetch_bytes", spy)
    asyncio.run(walrus.verify(BLOB, SHA))
    assert seen == {"url": f"https://aggregator.walrus-testnet.walrus.space/v1/blobs/{BLOB}",
                    "hosts": {"aggregator.walrus-testnet.walrus.space"}, "max_bytes": 1024 * 1024}


def test_a_blob_over_the_size_cap_is_refused(agg):
    agg.blobs[BLOB] = b"a" * (walrus.MAX_PROOF_BYTES + 1)
    with pytest.raises(walrus.ProofRefused, match="too large"):
        asyncio.run(walrus.verify(BLOB, SHA))
    agg.blobs[BLOB] = b"a" * walrus.MAX_PROOF_BYTES      # exactly at the cap is allowed
    assert asyncio.run(walrus.verify(BLOB, hashlib.sha256(agg.blobs[BLOB]).hexdigest()))["size"] == walrus.MAX_PROOF_BYTES


def test_a_redirect_from_the_aggregator_is_not_followed(agg, monkeypatch):
    monkeypatch.setattr(safe_fetch, "_transport", httpx.MockTransport(lambda r: httpx.Response(302, headers={"location": "https://evil.example/x"})))
    with pytest.raises(walrus.ProofRefused):
        asyncio.run(walrus.verify(BLOB, SHA))


def test_only_the_aggregator_host_is_ever_asked(agg):
    asyncio.run(walrus.verify(BLOB, SHA))
    assert all(u.startswith("https://" + walrus.aggregator_host("testnet") + "/v1/blobs/") for u in agg.urls)
    with pytest.raises(safe_fetch.FetchRefused):
        asyncio.run(safe_fetch.fetch_bytes("https://evil.example/v1/blobs/" + BLOB, {walrus.aggregator_host("testnet")}, 100))


def test_the_wrapper_holds_no_key_runs_no_program_and_prints_nothing():
    src = inspect.getsource(walrus)
    for word in ("subprocess", "os.system", "private_key", "MORSE_PRIVATE_KEY", "print(", "log."):
        assert word not in src


def test_fetch_json_still_works_and_still_caps_at_256k(agg, monkeypatch):
    monkeypatch.setattr(safe_fetch, "_transport", httpx.MockTransport(lambda r: httpx.Response(200, json={"ok": True})))
    assert asyncio.run(safe_fetch.fetch_json("https://api.github.com/x", {"api.github.com"})) == {"ok": True}
    monkeypatch.setattr(safe_fetch, "_transport", httpx.MockTransport(lambda r: httpx.Response(200, content=b"[" + b"1," * safe_fetch.MAX_BYTES + b"1]")))
    with pytest.raises(safe_fetch.FetchRefused):
        asyncio.run(safe_fetch.fetch_json("https://api.github.com/x", {"api.github.com"}))


# ---- the route

def test_a_contractor_records_a_verified_proof(client, agg):
    h, eid, vid = _seed()
    r = _post(client, h, eid)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["verified"] is True and j["blob_id"] == BLOB and j["sha256"] == SHA and j["size"] == len(CONTENT)
    assert j["view_url"].endswith("/v1/blobs/" + BLOB) and "Nothing was sent to the chain" in j["note"]
    row = asyncio.run(models.get_milestone_proof(1, eid, 0))
    assert row["blob_id"] == BLOB and row["sha256"] == SHA and row["vendor_id"] == vid and row["size"] == len(CONTENT)


def test_a_proof_needs_a_vendor_session(client, agg):
    _, eid, _ = _seed()
    assert _post(client, {}, eid).status_code == 401
    assert _post(client, {"Authorization": "Bearer cdb_vendor_nope"}, eid).status_code == 401
    assert agg.urls == []


def test_a_vendor_who_is_not_the_contractor_gets_the_same_answer_as_no_escrow(client, agg):
    h2, _, _ = _seed(wallet=V2, name="Other", escrow=ESC_B)      # V2 is ESC_B's contractor, not ESC's
    esc_id = asyncio.run(models.add_escrow(1, ESC, "0x" + "ad" * 20)) if asyncio.run(models.get_escrow_by_address(ESC)) is None else asyncio.run(models.get_escrow_by_address(ESC))["id"]
    wrong, missing = _post(client, h2, esc_id), _post(client, h2, 999)
    assert wrong.status_code == missing.status_code == 404 and wrong.json() == missing.json()
    assert asyncio.run(models.get_milestone_proof(1, esc_id, 0)) is None and agg.urls == []


def test_the_contractor_check_ignores_address_case(client, agg):
    FakeEscrow.registry[ESC.lower()].view["contractor"] = V1.upper().replace("0X", "0x")
    h, eid, _ = _seed()
    assert _post(client, h, eid).status_code == 200


def test_cross_business_denial_in_both_directions(client, agg):
    h1, eid1, _ = _seed()                       # business 1, escrow ESC
    two = _business_two()
    h2, eid2, _ = _seed(business_id=two, wallet=V2, escrow=ESC_B, name="Two vendor")
    assert _post(client, h2, eid1).status_code == 404     # business 2's vendor on business 1's escrow
    assert _post(client, h1, eid2).status_code == 404     # and the other way round
    assert asyncio.run(models.get_milestone_proof(1, eid1, 0)) is None and asyncio.run(models.get_milestone_proof(two, eid2, 0)) is None
    assert _post(client, h2, eid2).status_code == 200
    assert asyncio.run(models.get_milestone_proof(1, eid2, 0)) is None   # a proof is read only inside its own business


def test_the_business_scope_alone_denies_a_vendor_who_shares_the_contractors_wallet(client, agg):
    """The same wallet is a vendor in business 2 (it may apply anywhere). It is the escrow's contractor, so only the business
    scope can refuse it: business 2 has no such escrow."""
    h1, eid1, _ = _seed()
    two = _business_two()
    vendor_id = asyncio.run(models.save_vendor(two, "Same wallet", V1))
    h2 = {"Authorization": "Bearer " + vendor_auth.start_session(two, vendor_id, V1.lower())["token"]}
    r = _post(client, h2, eid1)
    assert r.status_code == 404 and agg.urls == []
    assert asyncio.run(models.get_milestone_proof(1, eid1, 0)) is None and asyncio.run(models.get_milestone_proof(two, eid1, 0)) is None


def test_the_same_blob_cannot_stand_in_for_two_milestones(client, agg):
    h, eid, _ = _seed()
    assert _post(client, h, eid, 0).status_code == 200
    r = _post(client, h, eid, 1)
    assert r.status_code == 409 and "already proves another milestone" in r.json()["detail"]
    assert asyncio.run(models.get_milestone_proof(1, eid, 1)) is None
    agg.blobs[BLOB_2] = b"second deliverable"
    assert _post(client, h, eid, 1, {"blob_id": BLOB_2, "sha256": hashlib.sha256(b"second deliverable").hexdigest()}).status_code == 200


def test_the_same_blob_is_reused_across_escrows_of_one_business_only_by_refusal(client, agg):
    h, eid, _ = _seed()
    _, eid_b, _ = _seed(wallet=V2, escrow=ESC_B, name="Other")
    assert _post(client, h, eid, 0).status_code == 200
    hb = {"Authorization": "Bearer " + vendor_auth.start_session(1, 2, V2.lower())["token"]}
    assert _post(client, hb, eid_b, 0).status_code == 409


def test_a_proof_can_be_replaced_until_a_release_starts(client, agg):
    h, eid, _ = _seed()
    assert _post(client, h, eid).status_code == 200
    agg.blobs[BLOB_2] = b"fixed deliverable"
    new = {"blob_id": BLOB_2, "sha256": hashlib.sha256(b"fixed deliverable").hexdigest()}
    assert _post(client, h, eid, 0, new).status_code == 200
    assert asyncio.run(models.get_milestone_proof(1, eid, 0))["blob_id"] == BLOB_2
    assert _post(client, h, eid, 0, BODY).status_code == 200            # the first blob is free again once replaced
    assert asyncio.run(models.claim_escrow_release(1, eid, 0, "0x" + "ad" * 20, "0x" + "ab" * 32)) is True
    r = _post(client, h, eid, 0, new)
    assert r.status_code == 409 and "can no longer change" in r.json()["detail"]
    assert asyncio.run(models.get_milestone_proof(1, eid, 0))["blob_id"] == BLOB   # untouched
    asyncio.run(models.finish_escrow_release(eid, 0, "failed"))
    assert _post(client, h, eid, 0, new).status_code == 200                 # a failed release does not lock the proof


def test_a_released_or_missing_milestone_takes_no_proof(client, agg):
    h, eid, _ = _seed()
    assert _post(client, h, eid, 2).status_code == 409
    assert _post(client, h, eid, 7).status_code == 404
    assert agg.urls == []


def test_a_wrong_hash_a_missing_blob_and_a_down_aggregator_record_nothing(client, agg):
    h, eid, _ = _seed()
    assert _post(client, h, eid, 0, {"blob_id": BLOB, "sha256": "0" * 64}).status_code == 422
    assert _post(client, h, eid, 0, {"blob_id": BLOB_2, "sha256": SHA}).status_code == 502
    agg.status = 503
    assert _post(client, h, eid, 0).status_code == 502
    assert asyncio.run(models.get_milestone_proof(1, eid, 0)) is None


def test_an_unreadable_chain_records_nothing(client, agg):
    h, eid, _ = _seed()
    FakeEscrow.registry[ESC.lower()].broken = True
    r = _post(client, h, eid)
    assert r.status_code == 503 and agg.urls == [] and asyncio.run(models.get_milestone_proof(1, eid, 0)) is None


@pytest.mark.parametrize("body", [{}, {"blob_id": BLOB}, {"sha256": SHA}, {**BODY, "extra": 1}, {"blob_id": "x" * 43 + "!", "sha256": SHA},
                                  {"blob_id": BLOB, "sha256": "G" * 64}, {"blob_id": BLOB, "sha256": SHA.upper()}])
def test_bad_bodies_are_refused_before_anything_is_read(client, agg, body):
    h, eid, _ = _seed()
    assert _post(client, h, eid, 0, body).status_code == 422 and agg.urls == []


def test_the_proof_route_is_rate_limited(client, agg):
    h, eid, _ = _seed()
    codes = [_post(client, h, eid, 0, {"blob_id": BLOB, "sha256": "0" * 64}).status_code for _ in range(main.PROOF_PER_VENDOR_PER_MIN + 2)]
    assert codes[:main.PROOF_PER_VENDOR_PER_MIN] == [422] * main.PROOF_PER_VENDOR_PER_MIN and codes[-1] == 429


def test_a_proof_moves_no_public_figure_and_writes_no_decision(client, agg):
    h, eid, _ = _seed()
    before = client.get("/stats").json()
    assert _post(client, h, eid).status_code == 200
    assert client.get("/stats").json() == before

    async def count():
        async with aiosqlite.connect(config.db_path) as db:
            cur = await db.execute("SELECT name FROM sqlite_master WHERE name IN ('decisions', 'ledger')")
            tables = [r[0] for r in await cur.fetchall()]
            return {t: (await (await db.execute(f"SELECT COUNT(*) FROM {t}")).fetchone())[0] for t in tables}
    assert all(n == 0 for n in asyncio.run(count()).values())   # a proof is a fact, not a decision


def test_the_table_stores_nothing_but_what_gates_something():
    async def cols():
        async with aiosqlite.connect(config.db_path) as db:
            return [r[1] for r in await (await db.execute("PRAGMA table_info(milestone_proofs)")).fetchall()]
    assert asyncio.run(cols()) == ["id", "business_id", "escrow_id", "milestone_index", "vendor_id", "blob_id", "sha256", "size", "verified_at", "network"]


# ---- W3: what the contractor sees (GET /vendor/escrows)

def _get_escrows(client, h):
    return client.get("/vendor/escrows", headers=h)


def test_a_vendor_sees_only_the_escrows_where_their_wallet_is_the_contractor(client, agg):
    h1, eid, _ = _seed()                                   # V1 is ESC's contractor
    _, eid_b, _ = _seed(wallet=V2, escrow=ESC_B, name="Other")   # V2 is ESC_B's contractor
    j = _get_escrows(client, h1).json()
    assert [e["id"] for e in j["escrows"]] == [eid] and j["unreadable"] == 0 and j["max_proof_bytes"] == 1024 * 1024
    assert [(m["index"], m["amount_usdc"], m["status"], m["proof"]) for m in j["escrows"][0]["milestones"]] == [
        (0, "0.1", "pending", None), (1, "0.1", "pending", None), (2, "0.2", "released", None)]
    assert set(j["escrows"][0]) == {"id", "address", "milestones"}                      # no balance, approver, limits or hashes
    assert set(j["escrows"][0]["milestones"][0]) == {"index", "amount_usdc", "status", "proof"}
    assert eid_b not in [e["id"] for e in j["escrows"]]


def test_the_vendor_list_shows_a_recorded_proof_and_nothing_secret(client, agg):
    h, eid, vid = _seed()
    assert _post(client, h, eid).status_code == 200
    m = _get_escrows(client, h).json()["escrows"][0]["milestones"][0]
    assert set(m["proof"]) == {"blob_id", "sha256", "size", "verified_at", "network", "view_url"}
    assert m["proof"]["network"] == "testnet"
    assert m["proof"]["blob_id"] == BLOB and m["proof"]["sha256"] == SHA and m["proof"]["view_url"].endswith("/v1/blobs/" + BLOB)
    assert "vendor_id" not in str(m)


def test_the_vendor_list_needs_a_session_and_is_denied_across_businesses(client, agg):
    h1, eid1, _ = _seed()
    assert client.get("/vendor/escrows").status_code == 401
    two = _business_two()
    vendor_id = asyncio.run(models.save_vendor(two, "Same wallet", V1))
    h2 = {"Authorization": "Bearer " + vendor_auth.start_session(two, vendor_id, V1.lower())["token"]}
    j = _get_escrows(client, h2).json()
    assert j["escrows"] == [] and j["unreadable"] == 0        # business 2 has no escrows; business 1's are not visible to it


def test_an_unreadable_escrow_is_counted_not_guessed(client, agg):
    h, eid, _ = _seed()
    FakeEscrow.registry[ESC.lower()].broken = True
    j = _get_escrows(client, h).json()
    assert j["escrows"] == [] and j["unreadable"] == 1


def test_the_contractor_match_ignores_case_and_a_proof_row_of_another_business_is_not_shown(client, agg):
    FakeEscrow.registry[ESC.lower()].view["contractor"] = V1.upper().replace("0X", "0x")
    h, eid, _ = _seed()
    assert asyncio.run(models.set_milestone_proof(99, eid, 0, 1, BLOB, SHA, len(CONTENT))) == "ok"   # filed under another business
    j = _get_escrows(client, h).json()
    assert [e["id"] for e in j["escrows"]] == [eid] and j["escrows"][0]["milestones"][0]["proof"] is None


def test_the_vendor_list_is_rate_limited(client, agg):
    h, eid, _ = _seed()
    codes = [_get_escrows(client, h).status_code for _ in range(main.VENDOR_ESCROW_READS_PER_MIN + 1)]
    assert codes[:-1] == [200] * main.VENDOR_ESCROW_READS_PER_MIN and codes[-1] == 429


def test_only_the_newest_escrows_are_read(client, agg, monkeypatch):
    h, eid, _ = _seed()
    monkeypatch.setattr(main, "VENDOR_ESCROWS_MAX", 1)
    other = "0x" + "e3" * 20
    FakeEscrow.registry[other.lower()] = FakeEscrow(other)          # also V1's escrow, registered after the first
    newest = asyncio.run(models.add_escrow(1, other, "0x" + "ad" * 20))
    assert [e["id"] for e in _get_escrows(client, h).json()["escrows"]] == [newest]


# ---- v1.3.4.5: the proof names its network, and the host for each network comes from the server's configuration

TESTNET_HOST = "aggregator.walrus-testnet.walrus.space"
MAINNET_HOST = "aggregator.walrus-mainnet.walrus.space"


class TwoNetworks:
    """Fake aggregators for both networks, told apart by host: each serves only the blobs stored on its own network."""

    def __init__(self, monkeypatch):
        self.blobs, self.hosts = {TESTNET_HOST: {}, MAINNET_HOST: {}}, []
        monkeypatch.setattr(safe_fetch, "_transport", httpx.MockTransport(self.serve))

        async def resolver(host):
            return [PUBLIC]
        monkeypatch.setattr(safe_fetch, "_resolver", resolver)
        monkeypatch.setattr(safe_fetch, "_peer_ip", lambda response: PUBLIC)

    def serve(self, request):
        self.hosts.append(request.url.host)
        body = self.blobs.get(request.url.host, {}).get(request.url.path.rsplit("/", 1)[-1])
        return httpx.Response(200 if body is not None else 404, content=body or b"")


@pytest.fixture
def nets(monkeypatch):
    return TwoNetworks(monkeypatch)


def test_the_two_configured_hosts_are_the_documented_ones():
    assert (walrus.aggregator_host("testnet"), walrus.aggregator_host("mainnet")) == (TESTNET_HOST, MAINNET_HOST)   # literals on purpose
    assert walrus.NETWORKS == ("testnet", "mainnet") and walrus.DEFAULT_NETWORK == "testnet"


def test_a_mainnet_proof_is_read_from_the_mainnet_aggregator_only(nets):
    nets.blobs[MAINNET_HOST][BLOB] = CONTENT
    facts = asyncio.run(walrus.verify(BLOB, SHA, "mainnet"))
    assert facts == {"kind": "walrus_blob", "blob_id": BLOB, "sha256": SHA, "size": len(CONTENT), "network": "mainnet"}
    assert nets.hosts == [MAINNET_HOST]
    assert walrus.view_url(BLOB, "mainnet") == f"https://{MAINNET_HOST}/v1/blobs/{BLOB}"
    assert walrus.view_url(BLOB) == f"https://{TESTNET_HOST}/v1/blobs/{BLOB}"          # no network named: testnet, as before


def test_a_blob_is_only_found_on_the_network_it_was_uploaded_to(nets):
    nets.blobs[TESTNET_HOST][BLOB] = CONTENT                  # uploaded to testnet only
    with pytest.raises(safe_fetch.FetchFailed):
        asyncio.run(walrus.verify(BLOB, SHA, "mainnet"))      # so a mainnet proof of it is no proof
    assert nets.hosts == [MAINNET_HOST]                       # and the testnet aggregator was never asked
    assert asyncio.run(walrus.verify(BLOB, SHA, "testnet"))["network"] == "testnet"


@pytest.mark.parametrize("network", ["devnet", "", "MAINNET", "mainnet ", "main", None, 1, ["mainnet"], "testnet/../mainnet"])
def test_an_unsupported_network_is_refused_before_any_request(nets, network):
    with pytest.raises(walrus.ProofRefused):
        asyncio.run(walrus.verify(BLOB, SHA, network))
    with pytest.raises(walrus.ProofRefused):
        walrus.view_url(BLOB, network)
    assert nets.hosts == []


def test_the_host_comes_from_the_servers_configuration_and_is_the_only_one_allowed(nets, monkeypatch):
    monkeypatch.setattr(config, "walrus_aggregator_mainnet", "walrus.example.org")
    seen = {}

    async def spy(url, hosts, max_bytes, headers=None):
        seen.update(url=url, hosts=set(hosts))
        return CONTENT
    monkeypatch.setattr(safe_fetch, "fetch_bytes", spy)
    asyncio.run(walrus.verify(BLOB, SHA, "mainnet"))
    assert seen == {"url": f"https://walrus.example.org/v1/blobs/{BLOB}", "hosts": {"walrus.example.org"}}


@pytest.mark.parametrize("host", ["", "https://walrus.example.org", "walrus.example.org/path", "a b.example.org", "user@walrus.example.org",
                                  "walrus.example.org:8443", "-walrus.example.org", "walrus.example.org\nevil.example"])
def test_a_bad_aggregator_setting_fails_closed(nets, monkeypatch, host):
    monkeypatch.setattr(config, "walrus_aggregator_mainnet", host)
    with pytest.raises(walrus.ProofRefused, match="could not be checked"):
        asyncio.run(walrus.verify(BLOB, SHA, "mainnet"))
    assert nets.hosts == []


def test_the_request_cannot_choose_the_host(client, nets, monkeypatch):
    h, eid, _ = _seed()
    nets.blobs[MAINNET_HOST][BLOB] = CONTENT
    for extra in ({"network": "mainnet", "host": "evil.example"}, {"network": "https://evil.example"}, {"aggregator": "evil.example"}):
        assert _post(client, h, eid, 0, {**BODY, **extra}).status_code == 422
    assert nets.hosts == []


def test_a_contractor_records_a_mainnet_proof_and_the_network_is_kept(client, nets):
    h, eid, vid = _seed()
    nets.blobs[MAINNET_HOST][BLOB] = CONTENT
    r = _post(client, h, eid, 0, {**BODY, "network": "mainnet"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["network"] == "mainnet" and j["view_url"] == f"https://{MAINNET_HOST}/v1/blobs/{BLOB}" and "Walrus mainnet" in j["note"]
    assert asyncio.run(models.get_milestone_proof(1, eid, 0))["network"] == "mainnet"
    m = _get_escrows(client, h).json()["escrows"][0]["milestones"][0]["proof"]
    assert m["network"] == "mainnet" and m["view_url"] == j["view_url"]
    assert nets.hosts == [MAINNET_HOST]


def test_a_proof_without_a_network_is_a_testnet_proof(client, nets):
    h, eid, _ = _seed()
    nets.blobs[TESTNET_HOST][BLOB] = CONTENT
    r = _post(client, h, eid)                      # BODY names no network
    assert r.status_code == 200 and r.json()["network"] == "testnet" and nets.hosts == [TESTNET_HOST]
    assert asyncio.run(models.get_milestone_proof(1, eid, 0))["network"] == "testnet"


@pytest.mark.parametrize("network", ["devnet", "", "Mainnet", None, 7])
def test_a_bad_network_is_refused_before_anything_is_read(client, nets, network):
    h, eid, _ = _seed()
    assert _post(client, h, eid, 0, {**BODY, "network": network}).status_code == 422
    assert nets.hosts == [] and asyncio.run(models.get_milestone_proof(1, eid, 0)) is None


def test_naming_the_wrong_network_records_nothing_and_says_which(client, nets):
    h, eid, _ = _seed()
    nets.blobs[TESTNET_HOST][BLOB] = CONTENT       # the file is on testnet; the contractor says mainnet
    r = _post(client, h, eid, 0, {**BODY, "network": "mainnet"})
    assert r.status_code == 502 and "Walrus mainnet could not be read" in r.json()["detail"] and "other network" in r.json()["detail"]
    assert asyncio.run(models.get_milestone_proof(1, eid, 0)) is None
    assert nets.hosts == [MAINNET_HOST]


def test_a_testnet_proof_can_be_replaced_by_a_mainnet_one_until_a_release_starts(client, nets):
    h, eid, _ = _seed()
    nets.blobs[TESTNET_HOST][BLOB] = CONTENT
    assert _post(client, h, eid).status_code == 200
    nets.blobs[MAINNET_HOST][BLOB_2] = b"the mainnet deliverable"
    new = {"blob_id": BLOB_2, "sha256": hashlib.sha256(b"the mainnet deliverable").hexdigest(), "network": "mainnet"}
    assert _post(client, h, eid, 0, new).status_code == 200
    row = asyncio.run(models.get_milestone_proof(1, eid, 0))
    assert (row["blob_id"], row["network"]) == (BLOB_2, "mainnet")
    assert asyncio.run(models.claim_escrow_release(1, eid, 0, "0x" + "ad" * 20, "0x" + "ab" * 32)) is True
    assert _post(client, h, eid, 0, BODY).status_code == 409           # locked once a release starts, on either network


def test_the_public_proof_list_names_the_network_and_links_to_that_network(client, nets):
    h, eid, vid = _seed()
    assert asyncio.run(models.set_milestone_proof(1, eid, 2, vid, BLOB, SHA, len(CONTENT), "mainnet")) == "ok"   # milestone 2 is released in the snapshot
    j = client.get(f"/escrows/{ESC}/proofs").json()
    assert [(p["milestone"], p["network"], p["view_url"]) for p in j["proofs"]] == [(2, "mainnet", f"https://{MAINNET_HOST}/v1/blobs/{BLOB}")]


def test_a_bad_aggregator_setting_does_not_break_the_page_that_lists_proofs(client, nets, monkeypatch):
    h, eid, vid = _seed()
    asyncio.run(models.set_milestone_proof(1, eid, 2, vid, BLOB, SHA, len(CONTENT), "mainnet"))
    monkeypatch.setattr(config, "walrus_aggregator_mainnet", "not a host")
    r = client.get(f"/escrows/{ESC}/proofs")
    assert r.status_code == 200 and r.json()["proofs"][0]["network"] == "mainnet" and r.json()["proofs"][0]["view_url"] is None


def test_a_database_from_before_v1_3_4_5_gains_the_network_column_and_reads_testnet(tmp_path, monkeypatch):
    import sqlite3
    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE milestone_proofs (id INTEGER PRIMARY KEY AUTOINCREMENT, business_id INTEGER NOT NULL, escrow_id INTEGER NOT NULL, "
                "milestone_index INTEGER NOT NULL, vendor_id INTEGER NOT NULL, blob_id TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, "
                "verified_at REAL NOT NULL, UNIQUE (business_id, escrow_id, milestone_index), UNIQUE (business_id, blob_id))")
    con.execute("INSERT INTO milestone_proofs (business_id, escrow_id, milestone_index, vendor_id, blob_id, sha256, size, verified_at) "
                "VALUES (1, 1, 0, 1, ?, ?, 48, 1.0)", (BLOB, SHA))
    con.commit()
    con.close()
    monkeypatch.setattr(config, "db_path", str(path))
    asyncio.run(models.init_db())
    asyncio.run(models.init_db())     # running it again changes nothing
    assert asyncio.run(models.get_milestone_proof(1, 1, 0))["network"] == "testnet"
    assert [p["network"] for p in asyncio.run(models.list_milestone_proofs(1, 1))] == ["testnet"]
