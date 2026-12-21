// Run: node shared/shared.test.js
// Checks the shared layer: config, interface helpers, API client, wallet access, the stylesheet's files and the source rules.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const dir = __dirname;
let n = 0;
const test = async (name, fn) => { await fn(); n++; };

// ---------- a small fake DOM
function mk(tag) {
  const e = { tag, children: [], className: "", _text: "", attrs: {}, listeners: {} };
  Object.defineProperty(e, "textContent", { get() { return e._text + e.children.map((c) => c.textContent).join(""); }, set(v) { e._text = String(v); e.children = []; } });
  e.appendChild = (c) => { e.children.push(c); return c; };
  e.addEventListener = (ev, f) => { e.listeners[ev] = f; };
  e.setAttribute = (k, v) => { e.attrs[k] = v; };
  e.remove = () => { e.removed = true; };
  return e;
}
const body = mk("body"), dlg = mk("dialog");
let shown = 0; dlg.showModal = () => { shown++; }; dlg.close = () => {};
global.document = { createElement: mk, createTextNode: (t) => ({ textContent: String(t), children: [] }), getElementById: (id) => (id === "dlg" ? dlg : null), body };

const Config = require("./config.js"), UI = require("./ui.js"), Api = require("./api.js"), Web3 = require("./web3.js");
const portalLib = require("../portal/lib.js"), adminWallet = require("../admin/wallet.js");

(async () => {
  // ---------- config
  await test("every known host gets the production set", () => {
    for (const h of ["ceedebooks.xyz", "proof.ceedebooks.xyz", "admin.ceedebooks.xyz", "portal.ceedebooks.xyz"]) {
      const c = Config.forHost(h);
      assert.strictEqual(c.api, "https://api.ceedebooks.xyz"); assert.strictEqual(c.host, h); assert.strictEqual(c.local, false);
      assert.strictEqual(c.main, "https://ceedebooks.xyz"); assert.strictEqual(c.proof, "https://proof.ceedebooks.xyz"); assert.strictEqual(c.admin, "https://admin.ceedebooks.xyz");
      assert.strictEqual(c.portal, c.main);
    }
  });
  await test("local and unknown hosts use the production API, never a new backend", () => {
    assert.strictEqual(Config.forHost("localhost").local, true);
    assert.strictEqual(Config.forHost("127.0.0.1").api, "https://api.ceedebooks.xyz");
    assert.strictEqual(Config.forHost("evil.example").api, "https://api.ceedebooks.xyz");
    assert.strictEqual(Config.forHost("evil.example").local, false);
  });
  await test("forHost returns a copy: changing one result changes no other", () => {
    const a = Config.forHost("ceedebooks.xyz"); a.walrus.mainnet = "x"; a.rpcs.push("x");
    assert.notStrictEqual(Config.forHost("ceedebooks.xyz").walrus.mainnet, "x");
    assert.strictEqual(Config.forHost("ceedebooks.xyz").rpcs.length, 4);
  });
  await test("the shared values match the ones the pages still carry (drift check)", () => {
    const c = Config.forHost("ceedebooks.xyz"), P = portalLib.CONFIG, A = adminWallet.CONFIG;
    for (const k of ["api", "explorer", "factory", "chainIdHex", "chainName", "rpc"]) assert.strictEqual(c[k], P[k], "portal " + k);
    for (const k of ["api", "enforcer", "usdc", "chainIdHex", "chainName", "rpc", "explorer"]) assert.strictEqual(c[k], A[k], "admin " + k);
    assert.deepStrictEqual(c.nativeCurrency, P.nativeCurrency); assert.deepStrictEqual(c.nativeCurrency, A.nativeCurrency);
  });
  await test("blobUrl builds each network's link and refuses anything else", () => {
    const c = Config.forHost("ceedebooks.xyz"), id = "w3EhzGimuxh_BChbfJ4PzxXYEbTCtnJnJ8eWNSvLfEU";
    assert.strictEqual(Config.blobUrl(c, id, "mainnet"), "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/" + id);
    assert.strictEqual(Config.blobUrl(c, id, "testnet"), portalLib.blobUrl(id, "testnet"));
    assert.strictEqual(Config.blobUrl(c, id, "mainnet"), portalLib.blobUrl(id, "mainnet"));
    assert.strictEqual(Config.blobUrl(c, id), portalLib.blobUrl(id));        // no network means testnet, as for a proof recorded before v1.3.4.5
    assert.throws(() => Config.blobUrl(c, id, "devnet"), /mainnet or testnet/);
    assert.throws(() => Config.blobUrl(c, id, null), /mainnet or testnet/);
    assert.throws(() => Config.blobUrl(c, "short", "mainnet"), /43 characters/);
    assert.throws(() => Config.blobUrl(c, id + "/../x", "mainnet"), /43 characters/);
  });

  // ---------- ui
  await test("h builds nodes with text, attributes, classes and listeners; null children and false attributes are skipped", () => {
    let clicked = 0;
    const a = UI.h("a", { class: "x", href: "/y", hidden: false, onclick: () => clicked++ }, ["hi ", null, UI.h("b", null, ["there"])]);
    assert.strictEqual(a.className, "x"); assert.strictEqual(a.attrs.href, "/y"); assert.ok(!("hidden" in a.attrs));
    assert.strictEqual(a.textContent, "hi there"); a.listeners.click(); assert.strictEqual(clicked, 1);
    assert.strictEqual(UI.h("input", { disabled: true }).attrs.disabled, "");
  });
  await test("markup in a value stays text", () => {
    const x = UI.h("p", null, ["<img src=x onerror=alert(1)>"]);
    assert.strictEqual(x.children.length, 1); assert.strictEqual(x.children[0].textContent, "<img src=x onerror=alert(1)>");
  });
  await test("formatters", () => {
    assert.strictEqual(UI.short("0x" + "ab".repeat(32)), "0xababab...ababab"); assert.strictEqual(UI.short("0x12"), "0x12"); assert.strictEqual(UI.short(null), "");
    assert.strictEqual(UI.when(1796478957), "2026-12-05 13:55 UTC");
    assert.strictEqual(UI.usdc("1234.5"), "1,234.5 USDC"); assert.strictEqual(UI.usdc(0.1), "0.1 USDC");
    assert.strictEqual(UI.errText({ code: 4001 }), "You cancelled in your wallet."); assert.strictEqual(UI.errText(new Error("boom")), "boom"); assert.strictEqual(UI.errText(null), "Something went wrong.");
    assert.strictEqual(UI.hostOf("https://api.ceedebooks.xyz/x"), "api.ceedebooks.xyz"); assert.strictEqual(UI.hostOf("not a url"), "");
  });
  await test("say shows one toast at a time and clears with null", () => {
    const t1 = UI.say("first", "ok"); const t2 = UI.say("second", "err");
    assert.ok(t1.removed); assert.strictEqual(t2.attrs.role, "alert"); assert.ok(/status err/.test(t2.className));
    UI.say(null); assert.ok(t2.removed);
  });
  await test("guard shows an error toast, but stays quiet when only the session ended", async () => {
    UI.say(null); const before = body.children.length;
    await UI.guard(() => { throw new Error("session ended"); })();
    assert.strictEqual(body.children.length, before);
    await UI.guard(() => Promise.reject(new Error("nope")))();
    assert.strictEqual(body.children[body.children.length - 1].textContent, "nope"); UI.say(null);
  });
  await test("confirmAction resolves true on Continue and false on Cancel, and rebuilds the dialog each time", async () => {
    const press = (label) => { let b = null; const w = (x) => { if (x.tag === "button" && x.textContent === label) b = x; (x.children || []).forEach(w); }; w(dlg); b.listeners.click(); };
    let p = UI.confirmAction("Pause payments", ["Line one", "Line two"]); assert.strictEqual(shown, 1);
    assert.ok(/Pause paymentsLine oneLine two/.test(dlg.textContent)); press("Continue to wallet"); assert.strictEqual(await p, true);
    p = UI.confirmAction("Second", []); assert.ok(!/Pause payments/.test(dlg.textContent)); press("Cancel"); assert.strictEqual(await p, false);
  });

  // ---------- api
  const reply = (status, data) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => { if (data === undefined) throw new Error("no body"); return data; } });
  await test("detailText covers a string, a validation list and no body", () => {
    assert.strictEqual(Api.detailText({ detail: "Nope" }, 400), "Nope");
    assert.strictEqual(Api.detailText({ detail: [{ loc: ["body", "amount_usdc"], msg: "Input should be greater than 0" }] }, 422), "amount_usdc: Input should be greater than 0");
    assert.strictEqual(Api.detailText({ detail: [{ msg: "bad" }] }, 422), "bad");
    assert.strictEqual(Api.detailText(null, 502), "Request failed (502)"); assert.strictEqual(Api.detailText({ detail: [] }, 500), "Request failed (500)");
  });
  await test("the client sends the token and a JSON body, and returns the answer", async () => {
    let seen = null;
    const api = Api.createApi({ base: "https://api.example", getToken: () => "tok", fetch: async (url, o) => { seen = { url, o }; return reply(200, { ok: 1 })(); } });
    assert.deepStrictEqual(await api("/x", { method: "POST", body: { a: 1 } }), { ok: 1 });
    assert.strictEqual(seen.url, "https://api.example/x"); assert.strictEqual(seen.o.headers.Authorization, "Bearer tok"); assert.strictEqual(seen.o.headers["Content-Type"], "application/json"); assert.strictEqual(seen.o.body, '{"a":1}');
    await api("/y"); assert.strictEqual(seen.o.method, "GET"); assert.ok(!("Content-Type" in seen.o.headers)); assert.strictEqual(seen.o.body, undefined);
  });
  await test("a 401 with a token ends the session once; without a token it is an ordinary error", async () => {
    let ended = [];
    let tok = "tok";
    const api = Api.createApi({ base: "", getToken: () => tok, onUnauthorized: (m) => ended.push(m), fetch: reply(401, { detail: "Not signed in" }) });
    await assert.rejects(api("/a"), /session ended/); assert.deepStrictEqual(ended, ["Your session ended. Sign in again."]);
    tok = null;
    await assert.rejects(api("/a"), (e) => e.message === "Not signed in" && e.status === 401); assert.strictEqual(ended.length, 1);
  });
  await test("an error answer keeps its status and survives a body that is not JSON", async () => {
    const api = Api.createApi({ base: "", fetch: reply(502, undefined) });
    await assert.rejects(api("/z"), (e) => e.message === "Request failed (502)" && e.status === 502);
  });

  // ---------- web3
  const provider = (script) => { const calls = []; return { calls, request: async (r) => { calls.push(r.method); return script(r, calls); } }; };
  const cfg = Config.forHost("ceedebooks.xyz");
  await test("discover collects announced wallets and falls back to window.ethereum", async () => {
    const ls = {};
    const win = { addEventListener: (e, f) => { ls[e] = f; }, removeEventListener: (e) => { delete ls[e]; }, dispatchEvent: () => { ls["eip6963:announceProvider"]({ detail: { info: { name: "A" }, provider: {} } }); } };
    assert.strictEqual((await Web3.discover(win, 0)).length, 1); assert.ok(!ls["eip6963:announceProvider"]);
    const win2 = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, ethereum: { request() {} } };
    const f = await Web3.discover(win2, 0); assert.strictEqual(f[0].info.name, "Browser wallet");
    assert.deepStrictEqual(await Web3.discover({ addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, 0), []);
  });
  await test("connect returns the first account and refuses an empty list", async () => {
    assert.strictEqual(await Web3.connect(provider(() => ["0xabc"])), "0xabc");
    await assert.rejects(Web3.connect(provider(() => [])), /no account/);
  });
  await test("ensureChain does nothing on the right chain, adds an unknown chain, and throws any other refusal", async () => {
    const same = provider(() => "0x4CEF52"); await Web3.ensureChain(same, cfg); assert.deepStrictEqual(same.calls, ["eth_chainId"]);
    let added = null;
    const unknown = provider((r) => { if (r.method === "eth_chainId") return "0x1"; if (r.method === "wallet_switchEthereumChain") { const e = new Error("x"); e.code = 4902; throw e; } added = r.params[0]; });
    await Web3.ensureChain(unknown, cfg); assert.strictEqual(added.chainId, "0x4cef52"); assert.deepStrictEqual(added.rpcUrls, [cfg.rpc]); assert.deepStrictEqual(added.blockExplorerUrls, [cfg.explorer]);
    const refused = provider((r) => { if (r.method === "eth_chainId") return "0x1"; const e = new Error("User rejected"); e.code = 4001; throw e; });
    await assert.rejects(Web3.ensureChain(refused, cfg), (e) => e.code === 4001);
    assert.ok(!refused.calls.includes("wallet_addEthereumChain"));
  });
  await test("signMessage signs the UTF-8 bytes of the challenge for the account", async () => {
    let got = null; const p = provider((r) => { got = r; return "0xsig"; });
    assert.strictEqual(await Web3.signMessage(p, "0xabc", "hi"), "0xsig");
    assert.strictEqual(got.method, "personal_sign"); assert.deepStrictEqual(got.params, ["0x6869", "0xabc"]);
  });
  await test("waitReceipt polls, then gives up with a clear message", async () => {
    let i = 0; assert.deepStrictEqual(await Web3.waitReceipt(provider(() => (++i < 3 ? null : { status: "0x1" })), "0xh", { delay: 0 }), { status: "0x1" });
    await assert.rejects(Web3.waitReceipt(provider(() => null), "0xh", { tries: 2, delay: 0 }), /Still pending/);
  });
  await test("sendTx returns the hash on status 1 and throws on a failed transaction", async () => {
    const steps = [];
    const ok = provider((r) => (r.method === "eth_sendTransaction" ? "0xhash" : { status: "0x1" }));
    assert.strictEqual(await Web3.sendTx(ok, { from: "0xa", to: "0xb", data: "0x" }, { onStep: (s) => steps.push(s), delay: 0 }), "0xhash"); assert.strictEqual(steps.length, 2);
    const bad = provider((r) => (r.method === "eth_sendTransaction" ? "0xhash" : { status: "0x0" }));
    await assert.rejects(Web3.sendTx(bad, { from: "0xa", to: "0xb", data: "0x" }, { delay: 0 }), /failed on-chain/);
  });

  // ---------- files and rules
  await test("the stylesheet loads only local fonts, and every file it names exists", () => {
    const css = fs.readFileSync(path.join(dir, "brand.css"), "utf8");
    assert.ok(!/https?:\/\//.test(css), "no external URL in brand.css");
    assert.ok(!/@import/.test(css));
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
    assert.strictEqual(urls.length, 4);
    for (const u of urls) { assert.ok(u.startsWith("/shared/fonts/"), u); assert.ok(fs.existsSync(path.join(dir, u.replace("/shared/", ""))), u); }
    assert.ok(/font-display:swap/.test(css));
  });
  await test("hashes and addresses wrap instead of widening the page on a phone", () => {
    const css = fs.readFileSync(path.join(dir, "brand.css"), "utf8");
    assert.ok(/\.mono,code\{[^}]*overflow-wrap:anywhere/.test(css)); assert.ok(/\.addr\{[^}]*overflow-wrap:anywhere/.test(css));
  });
  await test("the fonts are real woff2 files and their licences ship with them", () => {
    for (const f of fs.readdirSync(path.join(dir, "fonts")).filter((x) => x.endsWith(".woff2"))) assert.strictEqual(fs.readFileSync(path.join(dir, "fonts", f)).slice(0, 4).toString(), "wOF2", f);
    assert.ok(/SIL Open Font License/.test(fs.readFileSync(path.join(dir, "fonts", "OFL-Bricolage-Grotesque.txt"), "utf8")));
    assert.ok(/SIL Open Font License/.test(fs.readFileSync(path.join(dir, "fonts", "OFL-JetBrains-Mono.txt"), "utf8")));
  });
  await test("the brand images are the ones the pages carry today", () => {
    for (const f of ["logo.png", "favicon.png", "apple-touch-icon.png"]) {
      const a = fs.readFileSync(path.join(dir, "brand", f));
      for (const d of ["site", "portal", "admin"]) assert.ok(a.equals(fs.readFileSync(path.join(dir, "..", d, f))), d + "/" + f);
    }
  });
  await test("no shared script writes markup or runs text as code", () => {
    for (const f of ["config.js", "ui.js", "api.js", "web3.js"]) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(src), f);
    }
  });
  await test("the nginx snippet sets the four shared headers", () => {
    const s = fs.readFileSync(path.join(dir, "..", "deploy", "nginx", "snippets", "security.conf"), "utf8");
    for (const h of ["X-Content-Type-Options", "Referrer-Policy", "Strict-Transport-Security", "Permissions-Policy"]) assert.ok(new RegExp("add_header " + h + " .* always;").test(s), h);
  });

  console.log("SHARED_OK " + n);
})().catch((e) => { console.error(e); process.exit(1); });
