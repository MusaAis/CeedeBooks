// Run: node portal/portal.test.js   (fake DOM, mocked wallet and API: apply, sign in, dry run and submit end to end)
const assert = require("assert");
const L = require("./lib.js");

function mk(tag) {
  const n = { tag, children: [], className: "", _text: "", attrs: {}, listeners: {}, value: "" };
  Object.defineProperty(n, "textContent", { get() { return n._text + n.children.map((c) => c.textContent).join(""); }, set(v) { n._text = String(v); n.children = []; } });
  n.appendChild = (c) => { n.children.push(c); return c; };
  n.addEventListener = (e, f) => { n.listeners[e] = f; };
  n.setAttribute = (k, v) => { n.attrs[k] = v; }; n.getAttribute = (k) => n.attrs[k];
  n.remove = () => {};
  return n;
}
const walk = (n, f) => { f(n); (n.children || []).forEach((c) => walk(c, f)); };
const findBtn = (n, text) => { let hit = null; walk(n, (x) => { if (!hit && x.tag === "button" && x.textContent === text) hit = x; }); return hit; };
const byId = (id) => { let hit = null; walk(root, (x) => { if (!hit && x.attrs && x.attrs.id === id) hit = x; }); return hit; };
const root = mk("div");
global.document = { getElementById: (id) => (id === "root" ? root : byId(id)), createElement: mk, createTextNode: (t) => ({ textContent: String(t), children: [] }), body: mk("body") };

// ---- business registration helpers (v1.2.8.2)
{
  const fs = require("fs"), path = require("path");
  const artifact = path.join(__dirname, "..", "out", "BudgetFactory.sol", "BudgetFactory.json");
  assert.ok(fs.existsSync(artifact), "run forge build first: the selector is checked against the compiled factory");
  const ids = JSON.parse(fs.readFileSync(artifact, "utf8")).methodIdentifiers;
  assert.strictEqual(L.SEL_CREATE_BUSINESS, ids["createBusiness(address,uint256,uint256,uint256)"], "createBusiness selector matches the compiled factory");
  assert.strictEqual(L.CONFIG.chainIdHex, "0x" + (5042002).toString(16));
  const A = "0x" + "ab".repeat(20), w = (h) => h.padStart(64, "0");
  assert.strictEqual(L.createBusinessData(A, 100000000n, 20000000n, 500000000n),
    "0x" + L.SEL_CREATE_BUSINESS + w("ab".repeat(20)) + w((100000000).toString(16)) + w((20000000).toString(16)) + w((500000000).toString(16)));
  assert.throws(() => L.createBusinessData("0x123", 1n, 1n, 1n));
  assert.throws(() => L.createBusinessData(A, -1n, 1n, 1n));
  assert.deepStrictEqual(L.validateLimits("100", "20", "500"), { daily: 100000000n, perTx: 20000000n, weekly: 500000000n });
  assert.deepStrictEqual(L.validateLimits("20", "20", "20"), { daily: 20000000n, perTx: 20000000n, weekly: 20000000n }); // equal is allowed, as in the contract
  for (const [d, p, wk] of [["10", "20", "500"], ["100", "20", "50"], ["100", "0", "500"], ["abc", "1", "2"], ["1", "1.1234567", "2"], ["", "1", "2"]]) assert.throws(() => L.validateLimits(d, p, wk), d + "/" + p + "/" + wk);
  assert.strictEqual(L.cleanSlug("  Acme Traders Ltd! "), "acme-traders-ltd");
  assert.strictEqual(L.cleanSlug("my_shop--2"), "my-shop-2");
  for (const bad of ["", "a", "!!", "x".repeat(65)]) assert.throws(() => L.cleanSlug(bad), bad);
}

const ME = "0x" + "aa".repeat(20);
const calls = [], posts = [];
let expire = false, approved = true, received = true;
const provider = { request: async ({ method, params }) => {
  calls.push({ method, params });
  if (method === "eth_requestAccounts") return [ME];
  if (method === "personal_sign") return "0x" + "11".repeat(65);
  throw new Error("unexpected wallet call " + method);   // a vendor never sends a transaction
}, on: () => {} };
global.window = global; global.ethereum = provider;
global.addEventListener = () => {}; global.removeEventListener = () => {}; global.dispatchEvent = () => true;
global.CeedePortalLib = L;
const ok = (o) => ({ ok: true, status: 200, json: async () => o });
const PO = { id: 1, po_number: "PO-1", amount_usdc: 5, category: 2, category_name: "Research", received: 1, invoiced: 0 };
global.fetch = async (url, opt = {}) => {
  const path = url.replace(L.CONFIG.api, ""), method = opt.method || "GET", auth = (opt.headers || {}).Authorization;
  if (path.endsWith("/challenge")) return ok({ nonce: "n".repeat(32), message: "sign me" });
  if (path === "/apply") { posts.push({ path, body: JSON.parse(opt.body) }); return ok({ id: 1, status: "pending" }); }
  if (path === "/vendor/auth/verify") { assert.strictEqual(JSON.parse(opt.body).signature.length, 132); return ok({ token: "tok" }); }
  if (auth !== "Bearer tok" || expire) return { ok: false, status: 401, json: async () => ({ detail: "no" }) };
  if (path === "/vendor/me") return ok({ vendor: { id: 7, name: "Acme", wallet_address: ME }, approved_onchain: approved,
    purchase_orders: [{ ...PO, received: received ? 1 : 0 }], invoices: [{ id: 3, invoice_number: "OLD-1", amount_usdc: 2, status: "paid", reasoning_hash: "ab".repeat(32), created_at: 1 }] });
  if (path === "/invoices/preflight") { posts.push({ path, body: JSON.parse(opt.body) }); return ok({ outcome: "hold", reasons: ["No receipt on file"], dry_run: true }); }
  if (path === "/invoices" && method === "POST") { posts.push({ path, body: JSON.parse(opt.body) }); return ok({ invoice_id: 9, decision: "pay" }); }
  if (path === "/invoices/9") return ok({ id: 9, status: "paid", reasoning_hash: "cd".repeat(32) });
  if (path === "/vendor/escrows") {
    if (escrowMode === "down") return { ok: false, status: 500, json: async () => ({ detail: "boom" }) };
    if (escrowMode === "none") return ok({ escrows: [], unreadable: 0, max_proof_bytes: 1048576 });
    if (escrowMode === "unreadable") return ok({ escrows: [], unreadable: 2, max_proof_bytes: 1048576 });
    return ok(escrowsBody());
  }
  if (path === "/vendor/escrows/5/milestones/0/proof" && method === "POST") {
    proofPosts.push(JSON.parse(opt.body));
    if (proofReply) return { ok: false, status: 422, json: async () => ({ detail: proofReply }) };
    proofAfter = true;
    return ok({ escrow_id: 5, milestone: 0, verified: true });
  }
  throw new Error("unexpected fetch " + method + " " + path);
};
const BLOB1 = "XwOOvzMx4Cv8FXH1fVJbsiK9Dlfyg16dNG1kQYS7eYQ", SHA1 = "9b5b790c52ade03409d78b3f6f5a6a941040f10ed42b74d00a7b17387488538d";
const BLOB2 = "B".repeat(43), BLOB3 = "C".repeat(43);
let escrowMode = "none", proofAfter = false, proofReply = null;
const proofPosts = [];
const escrowsBody = () => ({ escrows: [{ id: 5, address: "0x" + "e1".repeat(20), milestones: [
  { index: 0, amount_usdc: "0.1", status: "pending", proof: proofAfter ? { blob_id: BLOB1, sha256: SHA1, size: 48, verified_at: 1796478957, view_url: "ignored" } : null },
  { index: 1, amount_usdc: "0.1", status: "pending", proof: { blob_id: escrowMode === "evil" ? "<img src=x onerror=alert(1)>" : BLOB2, sha256: "ab".repeat(32), size: 5, verified_at: 1796478957, view_url: "https://evil.example/x" } },
  { index: 2, amount_usdc: "0.2", status: "released", proof: { blob_id: BLOB3, sha256: "cd".repeat(32), size: 9, verified_at: 1796478957, network: escrowMode === "badnet" ? "devnet" : "mainnet", view_url: "ignored" } }] }], unreadable: 0, max_proof_bytes: 1048576 });
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // helpers
  assert.strictEqual(L.cleanDocHash("0x" + "AB".repeat(32)), "ab".repeat(32));
  assert.throws(() => L.cleanDocHash("not a hash")); assert.throws(() => L.cleanInvoiceNumber("  "));
  assert.strictEqual(L.cleanAmount(" 12.5 "), "12.5");
  ["", "   ", "0", "0.000000", "-1", "abc", "1.1234567", "1e3", "1,5"].forEach((bad) => assert.throws(() => L.cleanAmount(bad), bad + " is not an amount"));
  assert.strictEqual(await L.sha256Hex(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

  // Walrus proof helpers (v1.3.4.1)
  assert.strictEqual(L.cleanBlobId("  " + BLOB1 + " "), BLOB1);
  // networks (v1.3.4.5): the link follows the network the server read the blob from; a proof with no network is a testnet one
  assert.strictEqual(L.blobUrl(BLOB1, "mainnet"), "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/" + BLOB1);
  assert.strictEqual(L.blobUrl(BLOB1, "testnet"), "https://aggregator.walrus-testnet.walrus.space/v1/blobs/" + BLOB1);
  assert.strictEqual(L.blobUrl(BLOB1), L.blobUrl(BLOB1, "testnet"));
  [null, "", "devnet", "MAINNET", "main net", "https://evil.example", 7, {}].forEach((bad) => assert.throws(() => L.blobUrl(BLOB1, bad), String(bad)));
  assert.strictEqual(L.cleanNetwork(" mainnet "), "mainnet"); assert.strictEqual(L.cleanNetwork("testnet"), "testnet");
  ["", "devnet", "Mainnet", null, undefined, "mainnet,testnet"].forEach((bad) => assert.throws(() => L.cleanNetwork(bad), String(bad)));
  assert.strictEqual(L.networkOf({}), "testnet"); assert.strictEqual(L.networkOf({ network: "mainnet" }), "mainnet");
  assert.strictEqual(L.networkOf({ network: "devnet" }), null); assert.strictEqual(L.networkOf(null), null);
  ["", "short", BLOB1 + "x", BLOB1.slice(0, 42) + "=", BLOB1.slice(0, 42) + "/", "<img src=x onerror=alert(1)>" + "A".repeat(20), null, undefined].forEach((bad) => assert.throws(() => L.cleanBlobId(bad), String(bad)));
  assert.strictEqual(L.blobUrl(BLOB1), "https://aggregator.walrus-testnet.walrus.space/v1/blobs/" + BLOB1);
  assert.throws(() => L.blobUrl("../../etc/passwd"));
  assert.strictEqual(L.MAX_PROOF_BYTES, 1024 * 1024, "the same cap as the server");
  assert.strictEqual(L.checkProofFile(1), 1); assert.strictEqual(L.checkProofFile(1024 * 1024), 1024 * 1024);
  [0, 1024 * 1024 + 1, undefined].forEach((bad) => assert.throws(() => L.checkProofFile(bad), String(bad)));
  assert.deepStrictEqual(L.milestoneState({ status: "pending", proof: null }), { chip: ["warn", "Proof needed"], canProve: true, note: "The agent will not release this milestone until a proof of the deliverable is recorded." });
  assert.strictEqual(L.milestoneState({ status: "pending", proof: {} }).chip[1], "Proof recorded");
  assert.strictEqual(L.milestoneState({ status: "released", proof: null }).canProve, false);
  assert.strictEqual(L.milestoneState({ status: "rejected", proof: null }).chip[1], "Rejected");
  assert.strictEqual(L.milestoneState({ status: "rejected", proof: null }).canProve, false, "a closed milestone takes no proof");

  require("./portal.js");
  await tick(400);
  assert.ok(/Connect wallet/.test(root.textContent) && !/purchase orders/i.test(root.textContent), "before connect only the connect button shows");
  await findBtn(root, "Connect wallet").listeners.click(); await tick();
  assert.ok(/Wallet connected/.test(root.textContent));

  // apply: one signature, one POST, no transaction
  await findBtn(root, "Apply to become a vendor").listeners.click(); await tick();
  byId("app-name").value = "Acme Data"; byId("app-contact").value = "acme@example.com";
  await findBtn(root, "Sign and apply").listeners.click(); await tick();
  assert.deepStrictEqual(posts[0], { path: "/apply", body: { business_name: "Acme Data", wallet_address: ME, nonce: "n".repeat(32), signature: "0x" + "11".repeat(65), contact: "acme@example.com" } });
  assert.ok(/Application received/.test(root.textContent));
  await findBtn(root, "Back").listeners.click(); await tick();

  // sign in: own data appears
  await findBtn(root, "Sign in as a vendor").listeners.click(); await tick();
  assert.ok(/Acme/.test(root.textContent) && /PO-1/.test(root.textContent) && /Approved to be paid/.test(root.textContent) && /OLD-1/.test(root.textContent));
  assert.ok(calls.every((c) => c.method !== "eth_sendTransaction"), "a vendor never sends a transaction");

  // ---- escrow milestones and the proof form (v1.3.4.1)
  assert.ok(!/Your escrow milestones/.test(root.textContent), "a vendor who is not a contractor on any escrow sees no escrow section");
  const cancelProof = async () => { await findBtn(root, "Cancel").listeners.click(); await tick(); };
  const hrefs = () => { const a = []; walk(root, (x) => { if (x.tag === "a" && x.attrs.href) a.push(x.attrs.href); }); return a; };
  escrowMode = "down";
  await findBtn(root, "Sign out").listeners.click(); await tick();
  await findBtn(root, "Connect wallet").listeners.click(); await tick();
  await findBtn(root, "Sign in as a vendor").listeners.click(); await tick();
  assert.ok(/could not be loaded just now/.test(root.textContent) && /OLD-1/.test(root.textContent) && /PO-1/.test(root.textContent), "a failed escrow read never hides the rest of the dashboard");
  escrowMode = "unreadable";
  await findBtn(root, "Invoice this").listeners.click(); await tick();
  assert.ok(/2 escrow\(s\) could not be read from the chain/.test(root.textContent), "an unreadable escrow is said, not guessed");
  escrowMode = "ok";
  await findBtn(root, "Invoice this").listeners.click(); await tick();
  assert.ok(/Your escrow milestones/.test(root.textContent) && /Milestone 0/.test(root.textContent) && /Milestone 2/.test(root.textContent));
  assert.ok(/Proof needed/.test(root.textContent) && /Proof recorded/.test(root.textContent) && /Released/.test(root.textContent));
  assert.ok(/does not show that the work is good/.test(root.textContent), "the section says what a proof does not show");
  assert.ok(hrefs().includes(L.blobUrl(BLOB2)) && hrefs().includes(L.blobUrl(BLOB3, "mainnet")), "blob links are built from the blob ID and its network");
  assert.ok(!hrefs().includes(L.blobUrl(BLOB3, "testnet")), "a mainnet blob is never linked on the testnet aggregator");
  assert.ok(/Walrus mainnet/.test(root.textContent) && /Walrus testnet/.test(root.textContent), "each recorded proof names its network (none sent means testnet)");
  assert.ok(!hrefs().some((u) => /evil\.example/.test(u)), "the server's view_url is never used as a link");
  assert.ok(hrefs().includes(L.CONFIG.explorer + "/address/0x" + "e1".repeat(20)));
  assert.strictEqual(findBtn(root, "Add the proof") !== null, true);

  // open the form for milestone 0; the file picker hashes in the browser and refuses a file the server could not read
  await findBtn(root, "Add the proof").listeners.click(); await tick();
  assert.ok(/Proof for milestone 0/.test(root.textContent) && /morse --json file upload/.test(root.textContent) && /morse --network mainnet --json file upload/.test(root.textContent) && /real SUI for gas and WAL for storage/.test(root.textContent) && /--upload-relay auto/.test(root.textContent) && /read by anyone/.test(root.textContent));
  assert.strictEqual(byId("proof-network").value, "mainnet", "the network defaults to mainnet and is always sent");
  const fileIn = byId("proof-file");
  fileIn.files = [{ size: 2 * 1024 * 1024, arrayBuffer: async () => { throw new Error("must not be read"); } }];
  await fileIn.listeners.change(); await tick();
  assert.strictEqual(byId("proof-sha").value, "", "a file over 1 MiB is not hashed");
  assert.ok(/over 1 MiB/.test(document.body.textContent));
  fileIn.files = [{ size: 3, arrayBuffer: async () => new TextEncoder().encode("abc").buffer }];
  await fileIn.listeners.change(); await tick();
  assert.strictEqual(byId("proof-sha").value, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

  // bad input is refused in the browser, before any request
  byId("proof-blob").value = "short"; byId("proof-sha").value = SHA1;
  await findBtn(root, "Verify and record the proof").listeners.click(); await tick();
  byId("proof-blob").value = BLOB1; byId("proof-sha").value = "not a hash";
  await findBtn(root, "Verify and record the proof").listeners.click(); await tick();
  assert.strictEqual(proofPosts.length, 0, "a malformed blob ID or hash sends nothing");
  assert.ok(/43 characters/.test(document.body.textContent) && /64 hex characters/.test(document.body.textContent));

  // the server's refusal is shown and the form stays open
  proofReply = "The blob's content does not match the SHA-256 you gave";
  byId("proof-blob").value = BLOB1; byId("proof-sha").value = SHA1.toUpperCase();
  await findBtn(root, "Verify and record the proof").listeners.click(); await tick();
  assert.strictEqual(proofPosts.length, 1);
  assert.ok(/does not match the SHA-256 you gave/.test(document.body.textContent) && byId("proof-form"), "a refused proof keeps the form open");

  // success: the hash is sent in lower case, the form closes and the milestone shows its proof
  proofReply = null;
  await findBtn(root, "Verify and record the proof").listeners.click(); await tick();
  assert.deepStrictEqual(proofPosts[1], { blob_id: BLOB1, sha256: SHA1, network: "mainnet" });
  assert.strictEqual(byId("proof-form"), null, "the form closes after a recorded proof");
  assert.ok(hrefs().includes(L.blobUrl(BLOB1)) && /48 bytes/.test(root.textContent));
  assert.strictEqual(findBtn(root, "Add the proof"), null, "no milestone still needs a proof");

  // the contractor can name testnet instead; what is sent is exactly the chosen network
  await findBtn(root, "Replace the proof").listeners.click(); await tick();
  byId("proof-network").value = "testnet"; byId("proof-blob").value = BLOB1; byId("proof-sha").value = SHA1;
  await findBtn(root, "Verify and record the proof").listeners.click(); await tick();
  assert.deepStrictEqual(proofPosts[2], { blob_id: BLOB1, sha256: SHA1, network: "testnet" });
  await findBtn(root, "Replace the proof").listeners.click(); await tick();
  byId("proof-network").value = "devnet"; byId("proof-blob").value = BLOB1; byId("proof-sha").value = SHA1;
  await findBtn(root, "Verify and record the proof").listeners.click(); await tick();
  assert.strictEqual(proofPosts.length, 3, "a network that is not mainnet or testnet sends nothing");
  assert.ok(/Choose the Walrus network/.test(document.body.textContent));
  await cancelProof();

  // a recorded proof can be replaced; the form can be cancelled
  await findBtn(root, "Replace the proof").listeners.click(); await tick();
  assert.ok(/Proof for milestone 0/.test(root.textContent));
  await cancelProof();
  assert.strictEqual(byId("proof-form"), null);

  // a network the page does not know is shown as unknown, with no link: a blob is never presented on a network it was not read from
  escrowMode = "badnet";
  await findBtn(root, "Replace the proof").listeners.click(); await tick();
  await cancelProof();
  assert.ok(/unknown network/.test(root.textContent) && !hrefs().includes(L.blobUrl(BLOB3, "mainnet")) && !hrefs().includes(L.blobUrl(BLOB3, "testnet")));

  // malformed data from the server is shown as text only: no link, no element, no crash
  escrowMode = "evil";
  await findBtn(root, "Replace the proof").listeners.click(); await tick();
  await cancelProof();
  assert.ok(root.textContent.includes("<img src=x onerror=alert(1)>"), "shown as plain text");
  let injected = false; walk(root, (x) => { if (x.tag === "img" && x.attrs && x.attrs.onerror) injected = true; });
  assert.ok(!injected && !hrefs().some((u) => /onerror|evil\.example/.test(u)));
  escrowMode = "none";
  await findBtn(root, "Invoice this").listeners.click(); await tick();

  // invoice: PO values are fixed by the server's record, dry run first, then submit
  await findBtn(root, "Invoice this").listeners.click(); await tick();
  assert.strictEqual(byId("inv-amount").value, "5", "the amount is filled in from the order so the vendor sees it");
  assert.ok(/The order is for 5 USDC/.test(root.textContent) && /0\.01 USDC away/.test(root.textContent), "the order amount and the allowance are shown");
  byId("inv-number").value = "INV-9"; byId("inv-hash").value = "AB".repeat(32);
  await findBtn(root, "Check first (dry run)").listeners.click(); await tick();
  assert.deepStrictEqual(posts[1], { path: "/invoices/preflight", body: { invoice_number: "INV-9", vendor_id: 7, amount_usdc: "5", category: 2, doc_hash: "ab".repeat(32), po_number: "PO-1" } });
  assert.ok(/Would be held/.test(root.textContent) && /No receipt on file/.test(root.textContent) && /nothing was saved/.test(root.textContent));
  await findBtn(root, "Submit invoice").listeners.click(); await tick();
  assert.strictEqual(posts[2].path, "/invoices"); assert.ok(!("origin" in posts[2].body), "the portal never labels its own origin");
  assert.ok(/Decision: pay/.test(root.textContent) && /Check this decision on the proof page/.test(root.textContent));
  let links = []; walk(root, (x) => { if (x.tag === "a" && x.attrs.href) links.push(x.attrs.href); });
  assert.ok(links.includes(L.CONFIG.proof + "/#check=" + "cd".repeat(32)));

  // the amount is whatever the vendor enters: a changed value is what is sent, an empty or malformed one sends nothing
  await findBtn(root, "Invoice this").listeners.click(); await tick();
  byId("inv-number").value = "INV-11"; byId("inv-hash").value = "ab".repeat(32);
  const beforeAmounts = posts.length;
  byId("inv-amount").value = "";
  await findBtn(root, "Check first (dry run)").listeners.click(); await tick();
  await findBtn(root, "Submit invoice").listeners.click(); await tick();
  assert.strictEqual(posts.length, beforeAmounts, "an empty amount sends nothing, not a default");
  assert.ok(/Enter the amount on your invoice/.test(document.body.textContent), "the vendor is told to enter it");
  byId("inv-amount").value = "abc";
  await findBtn(root, "Check first (dry run)").listeners.click(); await tick();
  assert.strictEqual(posts.length, beforeAmounts, "a malformed amount sends nothing");
  byId("inv-amount").value = "5.01";
  await findBtn(root, "Check first (dry run)").listeners.click(); await tick();
  assert.strictEqual(posts[posts.length - 1].body.amount_usdc, "5.01", "the amount the vendor typed is what is sent, not the order's 5");

  // a bad hash is refused in the browser, before any request
  const before = posts.length;
  await findBtn(root, "Invoice this").listeners.click(); await tick();
  byId("inv-number").value = "INV-10"; byId("inv-hash").value = "not a hash";
  await findBtn(root, "Check first (dry run)").listeners.click(); await tick();
  assert.strictEqual(posts.length, before, "no request is sent for a malformed document hash");

  // submit is disabled until the receipt is confirmed
  received = false; approved = false;
  await findBtn(root, "Sign out").listeners.click(); await tick();
  await findBtn(root, "Connect wallet").listeners.click(); await tick();
  await findBtn(root, "Sign in as a vendor").listeners.click(); await tick();
  assert.ok(/Waiting for on-chain approval/.test(root.textContent));
  await findBtn(root, "Invoice this").listeners.click(); await tick();
  assert.strictEqual(findBtn(root, "Submit invoice").attrs.disabled, "disabled");

  // a session the server ends sends the vendor back to the gate
  expire = true;
  await findBtn(root, "Sign out").listeners.click(); await tick();
  assert.ok(/Connect wallet/.test(root.textContent) && !/PO-1/.test(root.textContent));
    // no form sends a hidden amount: no default and no fixed 0.01 in the portal sources
  const fs = require("fs");
  ["portal.js", "lib.js", "business.js"].forEach((f) => {
    const src = fs.readFileSync(__dirname + "/" + f, "utf8");
    assert.ok(!/amount_usdc:\s*String\(po\./.test(src), f + ": no invoice body takes the amount straight from the purchase order");
    assert.ok(!/(amount_usdc|\.value)\s*[:=]\s*["']?0\.01\b/.test(src), f + ": no fixed 0.01 amount");
    assert.ok(!/\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write\(|\beval\(/.test(src), f + ": data is written with textContent only");
  });
  console.log("PORTAL_SMOKE_OK");
})().catch((e) => { console.error(e); process.exit(1); });
