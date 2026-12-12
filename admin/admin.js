/* CeedeBooks admin site. Everything here is inert until the approver wallet signs in: the server refuses every /admin
   request without a session, so hiding the interface is a courtesy and the checks on the server are the protection.
   Data is written with textContent only (no innerHTML). The session token lives in this variable, never in storage. */
(function () {
  "use strict";
  var W = window.CeedeWallet;
  var C = W.CONFIG;
  var root = document.getElementById("root");
  var S = { providers: [], provider: null, account: null, token: null, overview: null, tab: "overview", bound: false, contract: null };
  // Which business to sign in to: /?business=<slug> (default: the first business). Every business has its own contract.
  var BIZ = (function () {
    var q = typeof window.location !== "undefined" && window.location.search ? new URLSearchParams(window.location.search).get("business") : null;
    return q && /^[a-z0-9][a-z0-9-]*$/.test(q) ? q : null;
  })();
  var TABS = [["overview", "Overview"], ["applications", "Applications"], ["vendors", "Vendors"], ["pos", "Purchase orders"], ["invoices", "Invoices"], ["limits", "Limits and safety"], ["escrows", "Escrows"], ["activity", "Activity"]];

  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (k === "class") n.className = v;
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  // The plain text for `arc-canteen update-traction`. No blank lines: an empty line ends the CLI's input.
  function tractionText(name, t) {
    var live = t.live, sh = t.shadow, ag = sh.agreement;
    var real = Object.keys(sh.real_totals).map(function (c) { return sh.real_totals[c] + " " + c; }).join(", ");
    var lines = [
      name + " traction update (Arc testnet)",
      "Live: " + live.paid + " paid, " + live.held + " held, " + live.escalated + " escalated, " + live.volume_usdc + " USDC paid",
      "Shadow (real bills, each mirrored as a testnet payment only after the owner approved): " + sh.paid + " paid, " + sh.mirrored_usdc + " USDC mirrored" +
        (real ? ", real bills " + real : "") + ", " + sh.held + " held, " + sh.escalated + " escalated, " + sh.awaiting_owner + " waiting for the owner",
      ag.n ? "Owner agreement with the agent: " + Math.round(ag.rate * 100) + "% (" + ag.agree + " agree, " + ag.disagree + " disagree, " + ag.n + " verdicts)" : "Owner agreement with the agent: no verdicts yet"
    ];
    t.latest_paid.slice(0, 3).forEach(function (p) { lines.push("Paid " + p.invoice + (p.mode === "shadow" ? " (shadow)" : "") + ": " + (p.tx_url || "no transaction link yet")); });
    return lines.join("\n");
  }
  async function sha256Hex(bytes) {
    var d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.prototype.map.call(d, function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function when(ts) { return new Date(Number(ts) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC"; }
  function usdc(n) { return Number(n).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " USDC"; }
  function errText(e) { return e && e.code === 4001 ? "You cancelled in your wallet." : (e && e.message) || "Something went wrong."; }
  function txLink(hash) {
    var a = h("a", { href: C.explorer + "/tx/" + hash, target: "_blank", rel: "noopener noreferrer" }, [W.short(hash)]);
    return a;
  }

  // ---------- status bar and confirmation dialog
  var statusEl = null;
  function say(text, kind, hash) {
    if (statusEl) { statusEl.remove ? statusEl.remove() : null; statusEl = null; }
    if (!text) return;
    statusEl = h("div", { class: "status" + (kind ? " " + kind : ""), role: "status" }, [text, hash ? " " : null, hash ? txLink(hash) : null]);
    document.body.appendChild(statusEl);
    if (kind === "ok") setTimeout(function () { if (statusEl && statusEl.textContent.indexOf(text) === 0) say(null); }, 6000);
  }
  function confirmAction(title, lines, okLabel) {
    var dlg = document.getElementById("dlg");
    return new Promise(function (resolve) {
      dlg.textContent = "";
      var done = function (v) { if (dlg.close) dlg.close(); resolve(v); };
      dlg.appendChild(h("h3", { id: "dlg-title" }, [title]));
      lines.forEach(function (l) { dlg.appendChild(h("p", null, [l])); });
      dlg.appendChild(h("div", { class: "acts" }, [
        h("button", { class: "btn ghost sm", onclick: function () { done(false); } }, ["Cancel"]),
        h("button", { class: "btn sm", onclick: function () { done(true); } }, [okLabel || "Continue to wallet"])
      ]));
      if (dlg.showModal) dlg.showModal();
    });
  }
  function guard(fn) {
    return function () { return Promise.resolve().then(fn).catch(function (e) { if (e && e.message !== "session ended") say(errText(e), "err"); }); };
  }

  // ---------- API (the session token is attached when there is one)
  async function api(path, opts) {
    opts = opts || {};
    var headers = {};
    if (opts.body) headers["Content-Type"] = "application/json";
    if (S.token) headers["Authorization"] = "Bearer " + S.token;
    var res = await fetch(C.api + path, { method: opts.method || "GET", headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
    var data = null;
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (res.status === 401 && S.token) { signedOut("Your session ended. Sign in again."); throw new Error("session ended"); }
    if (!res.ok) throw new Error(data && typeof data.detail === "string" ? data.detail : "Request failed (" + res.status + ")");
    return data;
  }

  // ---------- wallet
  function discover() {
    return new Promise(function (resolve) {
      var found = [];
      function onAnnounce(e) { if (e.detail && e.detail.provider) found.push(e.detail); }
      window.addEventListener("eip6963:announceProvider", onAnnounce);
      window.dispatchEvent(new Event("eip6963:requestProvider"));
      setTimeout(function () {
        window.removeEventListener("eip6963:announceProvider", onAnnounce);
        if (!found.length && window.ethereum) found.push({ info: { name: "Browser wallet" }, provider: window.ethereum });
        resolve(found);
      }, 300);
    });
  }
  async function ensureChain() {
    var id = await S.provider.request({ method: "eth_chainId" });
    if (String(id).toLowerCase() === C.chainIdHex) return;
    try {
      await S.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: C.chainIdHex }] });
    } catch (e) {
      await S.provider.request({ method: "wallet_addEthereumChain", params: [{
        chainId: C.chainIdHex, chainName: C.chainName, nativeCurrency: C.nativeCurrency, rpcUrls: [C.rpc], blockExplorerUrls: [C.explorer] }] });
    }
  }
  async function waitReceipt(hash) {
    for (var i = 0; i < 60; i++) {
      var rc = await S.provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
      if (rc) return rc;
      await sleep(2000);
    }
    throw new Error("Still pending after two minutes. Check the explorer, then refresh this page.");
  }
  async function sendTx(data, to) {
    say("Confirm the transaction in your wallet...");
    var hash = await S.provider.request({ method: "eth_sendTransaction", params: [{ from: S.account, to: to || S.contract || C.enforcer, data: data }] });
    say("Waiting for the chain to confirm...", null, hash);
    var rc = await waitReceipt(hash);
    if (rc.status !== "0x1") throw new Error("The transaction failed on-chain.");
    return hash;
  }
  // The server re-checks the transaction on-chain; its node can lag the wallet's, so retry briefly.
  async function record(action, hash, invoiceId, extra) {
    var body = { action: action, tx_hash: hash, invoice_id: invoiceId };
    Object.keys(extra || {}).forEach(function (k) { body[k] = extra[k]; });
    for (var i = 0; i < 6; i++) {
      try { return await api("/admin/actions", { method: "POST", body: body }); }
      catch (e) { if (!/not confirmed/.test(e.message) || i === 5) throw e; await sleep(2000); }
    }
  }
  async function onchain(action, confirmTitle, lines, data, invoiceId, extra) {
    if (!(await confirmAction(confirmTitle, lines))) return false;
    var hash = await sendTx(data);
    var r = await record(action, hash, invoiceId, extra);
    say(r && r.warning ? r.warning : "Done. Recorded in the activity log.", r && r.warning ? "err" : "ok", hash);
    return true;
  }

  // The pause banner: shown on every page while payments are paused. Empty (and hidden) otherwise; an unreadable state says so.
  async function refreshBanner() {
    var el = document.getElementById("pause-banner");
    if (!el) return;
    var text = "";
    try {
      var r = await fetch(C.api + "/pause-status" + (BIZ ? "?business=" + encodeURIComponent(BIZ) : "")).then(function (x) { return x.ok ? x.json() : null; });
      if (r && r.paused === true) text = "Payments are PAUSED" + (r.reason ? ": " + r.reason : " (no reason was recorded)") + (r.by ? " (by " + W.short(r.by) + ")" : "") + ". The agent cannot pay anyone.";
      else if (r && r.paused === null) text = "The payment state could not be read just now.";
    } catch (e) { /* leave the banner empty */ }
    el.textContent = text;
  }

  // ---------- gate: the only thing visible before the admin signs in
  function brand() {
    return h("div", { class: "brand" }, [
      h("img", { src: "logo.png", alt: "", width: "28", height: "28", class: "logo" }), "CeedeBooks admin"]);
  }
  function mountGate(parts) {
    root.textContent = "";
    root.appendChild(h("div", { class: "gate" }, [h("div", { class: "gate-in" }, [brand()].concat(parts))]));
  }
  function gateIdle(msg, isErr) {
    var parts = [];
    if (msg) parts.push(h("p", { class: isErr ? "err" : "" }, [msg]));
    if (!S.providers.length) {
      parts.push(h("p", null, ["No wallet found. Open this page in the MetaMask or Rabby app's browser, or in a browser with the MetaMask or Rabby extension."]));
    } else {
      S.providers.forEach(function (p) {
        var label = S.providers.length > 1 ? "Connect " + p.info.name : "Connect wallet";
        parts.push(h("button", { class: "btn", onclick: guardGate(function () { return connect(p); }) }, [label]));
      });
    }
    mountGate(parts);
  }
  function guardGate(fn) { return function () { return Promise.resolve().then(fn).catch(function (e) { gateIdle(errText(e), true); }); }; }

  async function connect(p) {
    var accounts = await p.provider.request({ method: "eth_requestAccounts" });
    S.provider = p.provider;
    S.account = String(accounts[0]).toLowerCase();
    await ensureChain();
    if (S.provider.on && !S.bound) { S.bound = true; S.provider.on("accountsChanged", function () { signedOut("Wallet changed. Connect again."); }); }
    var st = await fetch(C.api + "/admin/auth/state" + (BIZ ? "?business=" + encodeURIComponent(BIZ) : "")).then(function (r) { if (!r.ok) throw new Error("Could not read the chain right now."); return r.json(); });
    S.contract = st.contract || C.enforcer;
    if (S.account === st.approver) return gateSign();
    if (S.account === st.pending_approver) return gateAccept();
    mountGate([
      h("p", { class: "err" }, ["This wallet is not the admin wallet."]),
      h("p", { class: "addr" }, [S.account]),
      h("button", { class: "btn", onclick: function () { gateIdle(); } }, ["Use another wallet"])
    ]);
  }
  function gateSign() {
    mountGate([
      h("p", null, ["Admin wallet connected."]), h("p", { class: "addr" }, [S.account]),
      h("button", { class: "btn", onclick: guardGate(signIn) }, ["Sign in"]),
      h("p", { class: "note" }, ["Signing a message sends no transaction and costs nothing."])
    ]);
  }
  function gateAccept() {
    mountGate([
      h("p", null, ["This wallet has been proposed as the new admin."]), h("p", { class: "addr" }, [S.account]),
      h("button", { class: "btn", onclick: guardGate(acceptRole) }, ["Accept admin role"]),
      h("p", { class: "note" }, ["This sends one transaction. After it confirms, this wallet is the only admin."])
    ]);
  }
  async function acceptRole() {
    if (!(await confirmAction("Accept the admin role", ["Your wallet becomes the contract's approver.", "The previous approver key loses all admin powers."]))) return;
    await sendTx(W.CALLS.acceptApprover());
    say("You are now the admin. Sign in.", "ok");
    gateSign();
  }
  async function signIn() {
    var ch = await api("/admin/auth/challenge", { method: "POST", body: BIZ ? { address: S.account, business: BIZ } : { address: S.account } });
    var sig = await S.provider.request({ method: "personal_sign", params: [W.utf8Hex(ch.message), S.account] });
    var out = await api("/admin/auth/verify", { method: "POST", body: { nonce: ch.nonce, signature: sig } });
    S.token = out.token;
    say(null);
    await renderApp();
  }
  function signedOut(msg) {
    S.token = null; S.overview = null;
    say(null);
    gateIdle(msg, !!msg);
  }

  // ---------- app shell
  async function renderApp() {
    root.textContent = "";
    await overview();  // also tells us whether this session is the operator's (the home business's admin)
    var tabList = TABS.concat(S.overview.operator ? [["businesses", "Businesses"]] : []);
    var tabs = h("div", { class: "tabs", role: "tablist" }, tabList.map(function (t) {
      return h("button", { role: "tab", "data-tab": t[0], onclick: guard(function () { return show(t[0]); }) }, [t[1]]);
    }));
    var main = h("main", { id: "view" });
    root.appendChild(h("header", { class: "top" }, [
      h("div", { class: "top-in" }, [brand(), h("span", { class: "who" }, [(S.overview.chain && S.overview.chain.business ? S.overview.chain.business + " · " : "") + W.short(S.account)]),
        h("button", { class: "btn ghost sm", onclick: guard(logout) }, ["Sign out"])]),
      tabs]));
    root.appendChild(h("div", { id: "pause-banner", class: "banner", role: "status" }, []));
    root.appendChild(main);
    await show(S.tab);
  }
  async function logout() {
    try { await api("/admin/auth/logout", { method: "POST" }); } catch (e) { /* already gone */ }
    signedOut("Signed out.");
  }
  async function show(tab) {
    S.tab = tab;
    Array.prototype.forEach.call(root.querySelectorAll ? root.querySelectorAll("[data-tab]") : [], function (b) {
      b.setAttribute("aria-current", String(b.getAttribute("data-tab") === tab));
    });
    var view = document.getElementById("view");
    view.textContent = "";
    view.appendChild(h("p", { class: "note" }, ["Loading..."]));
    var node = await VIEWS[tab]();
    view.textContent = "";
    view.appendChild(node);
    await refreshBanner();
  }

  function table(head, rows) {
    return h("div", { class: "scroll" }, [h("table", { class: "tbl" }, [
      h("thead", null, [h("tr", null, head.map(function (c) { return h("th", null, [c]); }))]),
      h("tbody", null, rows.map(function (r) { return h("tr", null, r.map(function (c, i) { return h("td", head[i] ? { "data-label": head[i] } : null, [c]); })); }))])]);
  }
  function chip(text, kind) { return h("span", { class: "chip " + kind }, [text]); }
  function card(label, value) { return h("div", { class: "card" }, [h("div", { class: "l" }, [label]), h("div", { class: "v" }, [String(value)])]); }
  function field(label, input) { return h("label", null, [label, input]); }
  async function overview() { S.overview = await api("/admin/overview"); return S.overview; }
  // Put USDC into this business's contract. It is a token transfer on the USDC contract; the wallet's normal Send button
  // does a native transfer, which the contract rejects.
  function fundPanel() {
    var amount = h("input", { id: "fund-amount", inputmode: "decimal", autocomplete: "off", placeholder: "20" });
    return h("div", { class: "panel" }, [
      h("h3", null, ["Add funds to your pool"]),
      h("p", { class: "note" }, ["Sends USDC from your own wallet into your contract, where the agent can pay approved vendors from it. Use this button: your wallet's normal Send does not work for a contract. Only your owner wallet can ever take the money out."]),
      h("label", null, ["Amount in USDC", amount]),
      h("button", { class: "btn", onclick: guard(async function () {
        var units = W.usdcToUnits(amount.value);
        if (units <= 0n) throw new Error("Enter an amount above zero.");
        var to = S.contract || C.enforcer;
        if (!(await confirmAction("Add funds to your pool", ["Amount: " + amount.value.trim() + " USDC", "From your wallet: " + S.account, "Into your contract: " + to, "This is a USDC token transfer. The funds sit in your contract."]))) return;
        var hash = await sendTx(W.CALLS.usdcTransfer(to, units), W.CONFIG.usdc);
        say("Funds added.", "ok", hash);
        await sleep(2500);  // let the server's node catch up before the balance is read again
        await show("overview");
      }) }, ["Add funds"])]);
  }
  // The owner's setup checklist. Unknown steps are shown as unknown, never as done. Hidden once everything is done.
  async function setupChecklist() {
    var data;
    try { data = await api("/admin/onboarding"); } catch (e) { return null; }
    if (!data || !data.steps || data.steps.every(function (x) { return x.done === true; })) return null;
    var items = data.steps.map(function (x) {
      return h("li", null, [chip(x.done === true ? "Done" : x.done === false ? "To do" : "Unknown", x.done === true ? "ok" : x.done === false ? "warn" : "bad"), " " + x.label]);
    });
    return h("div", { class: "panel" }, [h("h3", null, ["Finish setting up"]), h("ul", { class: "steps" }, items), h("p", { class: "note" }, [data.custody])]);
  }
  function copyPanel(biz) {
    var out = h("textarea", { readonly: "readonly", rows: "6", "aria-label": "Traction update text" });
    return h("div", { class: "panel" }, [h("p", null, ["Traction update for the Canteen CLI, built from your public numbers."]),
      h("button", { class: "btn ghost sm", onclick: guard(async function () {
        var t = await api("/businesses/" + biz.slug + "/traction");
        var text = tractionText(biz.name, t);
        out.value = text;
        try { await navigator.clipboard.writeText(text); say("Copied. Paste it into arc-canteen update-traction.", "ok"); }
        catch (e) { say("Select the text below and copy it.", "ok"); }
      }) }, ["Copy traction update"]), out]);
  }
  // A category's state comes from the chain: its daily limit must be above zero before it can take orders or invoices.
  function categoryStatus(x) {
    return x.usable === true ? chip("Ready", "ok") : x.usable === false ? chip("Needs a limit", "warn") : chip("Unknown", "warn");
  }
  function limitText(x) { return x.daily_limit_usdc == null ? "Unknown" : usdc(x.daily_limit_usdc); }

  // The approver's own actions on an escrow. They are sent from the signed-in wallet, never by the agent, and only the escrow's
  // approver can send them: for anyone else the buttons are not shown. The chain, not this page, decides whether each is allowed.
  function approverPanel(e, s) {
    var box = h("div", null, [h("h3", null, ["Approver actions"])]);
    if (!s.approver || String(s.approver).toLowerCase() !== S.account) {
      box.appendChild(h("p", { class: "note" }, ["Only this escrow's approver (" + W.short(s.approver || "unknown") + ") can send these. You are signed in with " + W.short(S.account) + "."]));
      return box;
    }
    box.appendChild(h("p", { class: "note" }, ["Sent from your own wallet, never by the agent. They are transactions on the escrow contract and are not written to the activity log: the transaction is the record."]));
    var finish = async function (msg, hash) { say(msg, "ok", hash); await sleep(2500); await show("escrows"); };
    // pause or resume
    box.appendChild(h("div", null, [h("p", { class: "note" }, [s.paused
        ? "The escrow is paused: the agent can neither release nor reject. You can still release, reject and withdraw."
        : "Pausing stops the agent from releasing or rejecting. It does not stop you."]),
      h("button", { class: "btn ghost", onclick: guard(async function () {
        var pause = !s.paused;
        if (!(await confirmAction(pause ? "Pause this escrow" : "Resume this escrow", ["Escrow: " + e.address, pause ? "The agent will not be able to release or reject until you resume." : "The agent will be able to release milestones inside its limit again."], pause ? "Pause" : "Resume"))) return;
        var hash = await sendTx(W.CALLS.setPaused(pause), e.address);
        await finish(pause ? "Escrow paused." : "Escrow resumed.", hash);
      }) }, [s.paused ? "Resume the escrow" : "Pause the escrow"])]));
    // release as the approver (the only way to pay a milestone above the agent's limit) and reject
    var open = s.milestones.filter(function (m) { return m.status !== "released"; });
    var pend = s.milestones.filter(function (m) { return m.status === "pending"; });
    var opt = function (m) { return h("option", { value: String(m.index) }, ["#" + m.index + ", " + usdc(m.amount_usdc) + ", " + m.status]); };
    if (open.length) {
      var osel = h("select", { "aria-label": "Milestone to release yourself" }, open.map(opt)); osel.value = String(open[0].index);
      var ev = h("input", { autocomplete: "off", placeholder: "evidence hash (0x and 64 characters)" });
      box.appendChild(h("div", null, [h("h4", null, ["Release a milestone yourself"]),
        h("p", { class: "note" }, ["Pays the contractor now, whatever the agent decided, and works while paused. Use the evidence hash a dry run showed, or any 32-byte key you can point to. A rejected milestone can still be released this way."]),
        field("Milestone", osel), field("Evidence hash", ev),
        h("button", { class: "btn", onclick: guard(async function () {
          var idx = Number(osel.value), m = s.milestones[idx], key = String(ev.value).trim();
          var data = W.CALLS.escrowOverrideRelease(idx, key);
          if (!(await confirmAction("Release as the approver", ["Milestone #" + idx + ": " + usdc(m.amount_usdc) + " to the contractor " + s.contractor, "Evidence: " + key, "This pays the milestone now and cannot be undone. The agent is not involved."], "Release now"))) return;
          var hash = await sendTx(data, e.address);
          await finish("Milestone released by you.", hash);
        }) }, ["Release as approver"])]));
    }
    if (pend.length) {
      var rsel = h("select", { "aria-label": "Milestone to reject" }, pend.map(opt)); rsel.value = String(pend[0].index);
      var why = h("input", { autocomplete: "off", placeholder: "why you are rejecting it" });
      box.appendChild(h("div", null, [h("h4", null, ["Reject a milestone"]),
        h("p", { class: "note" }, ["Frees the reserved amount. Only the SHA-256 of your reason goes on-chain, so keep the text. You can still release a rejected milestone later."]),
        field("Milestone", rsel), field("Reason", why),
        h("button", { class: "btn ghost", onclick: guard(async function () {
          var idx = Number(rsel.value), key = await W.reasonHash(why.value);
          var data = W.CALLS.escrowRejectMilestone(idx, key);
          if (!(await confirmAction("Reject a milestone", ["Milestone #" + idx + ": " + usdc(s.milestones[idx].amount_usdc), "Reason: " + String(why.value).trim(), "On-chain hash of the reason: " + key, "The amount stops being reserved, so it becomes withdrawable."], "Reject"))) return;
          var hash = await sendTx(data, e.address);
          await finish("Milestone rejected.", hash);
        }) }, ["Reject milestone"])]));
    }
    // withdraw: only the unreserved part can leave
    var wto = h("input", { autocomplete: "off", placeholder: "send to (empty: your wallet)" }), wamt = h("input", { inputmode: "decimal", autocomplete: "off", placeholder: "amount to withdraw" });
    box.appendChild(h("div", null, [h("h4", null, ["Withdraw unreserved funds"]),
      h("p", { class: "note" }, ["Withdrawable now: " + usdc(s.withdrawable_usdc) + ". Money reserved for pending milestones cannot be withdrawn."]),
      field("To", wto), field("Amount in USDC", wamt),
      h("button", { class: "btn ghost", onclick: guard(async function () {
        var units = W.usdcToUnits(wamt.value), to = String(wto.value).trim() || S.account;
        if (units <= 0n) throw new Error("Enter an amount above zero.");
        if (units > W.usdcToUnits(s.withdrawable_usdc)) throw new Error("That is more than the unreserved balance (" + usdc(s.withdrawable_usdc) + ").");
        var data = W.CALLS.escrowWithdraw(to, units);
        if (!(await confirmAction("Withdraw from an escrow", ["Amount: " + String(wamt.value).trim() + " USDC", "To: " + to, "From the escrow: " + e.address], "Withdraw"))) return;
        var hash = await sendTx(data, e.address);
        await finish("Funds withdrawn.", hash);
      }) }, ["Withdraw"])]));
    return box;
  }

  // The Walrus proof of a deliverable (v1.3.4.1). The link is built here from the blob ID; a malformed ID gets text and no link.
  var WALRUS_BLOBS = { testnet: "https://aggregator.walrus-testnet.walrus.space/v1/blobs/", mainnet: "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/" };
  // A proof recorded before v1.3.4.5 carries no network and was read from testnet; any other value gets text and no link.
  function networkOf(p) { var n = p && p.network === undefined ? "testnet" : p && p.network; return n === "mainnet" || n === "testnet" ? n : null; }
  function blobHref(id, network) { return typeof id === "string" && /^[A-Za-z0-9_-]{43}$/.test(id) && WALRUS_BLOBS[network] ? WALRUS_BLOBS[network] + id : null; }
  function proofCell(m, proof) {
    if (!proof) return m.status === "pending" ? h("span", { class: "note" }, ["None: the agent will hold"]) : "";
    var href = blobHref(proof.blob_id, networkOf(proof));
    return h("span", null, [h("span", { class: "note" }, [(networkOf(proof) || "unknown network") + " \u00B7 "]), href ? h("a", { href: href, target: "_blank", rel: "noopener noreferrer" }, [W.short(proof.blob_id)]) : h("span", { class: "mono" }, [String(proof.blob_id)]),
      h("span", { class: "note" }, [" \u00B7 SHA-256 " + W.short(proof.sha256) + " \u00B7 " + proof.size + " bytes \u00B7 checked " + when(proof.verified_at)])]);
  }
  function proofLine(w) {
    return w && typeof w === "object" && w.kind === "walrus_blob"
      ? "Deliverable proof: Walrus " + (networkOf(w) || "(unknown network)") + " blob " + w.blob_id + ", SHA-256 " + w.sha256 + ", " + w.size + " bytes (read again just now)."
      : "No Walrus proof verifies for this milestone, so the agent will hold it.";
  }

  // ---------- escrows: one panel per registered escrow. The chain is the source of truth; an unreadable chain is said, never shown as zero.
  function escrowPanel(e) {
    var s = e.escrow;
    var box = h("div", { class: "panel" }, [h("h3", null, ["Escrow " + W.short(e.address)]),
      h("p", { class: "note" }, [h("a", { href: C.explorer + "/address/" + e.address, target: "_blank", rel: "noopener noreferrer" }, [e.address])])]);
    if (!e.chain_ok || !s) { box.appendChild(h("p", { class: "note" }, ["The chain could not be read just now. Refresh in a moment."])); return box; }
    box.appendChild(h("div", { class: "cards" }, [
      card("Balance", usdc(s.balance_usdc)), card("Reserved for pending milestones", usdc(s.pending_usdc)),
      card("Agent release limit", usdc(s.agent_release_limit_usdc)), card("State", s.paused ? "PAUSED" : "Active")]));
    var proofs = {};
    (e.proofs || []).forEach(function (p) { proofs[p.index] = p; });
    box.appendChild(table(["#", "Amount", "Status", "Agent may release", "Walrus proof", "Requirements hash"], s.milestones.map(function (m) {
      return [String(m.index), usdc(m.amount_usdc), chip(m.status, m.status === "released" ? "ok" : m.status === "rejected" ? "bad" : "warn"),
        m.status === "pending" ? (m.agent_can_release ? "Yes" : "No: approver only") : "", proofCell(m, proofs[m.index]), W.short(m.requirements_hash)];
    })));
    var amount = h("input", { inputmode: "decimal", autocomplete: "off", placeholder: "0.5" });
    box.appendChild(h("div", null, [h("h4", null, ["Add funds"]),
      h("p", { class: "note" }, ["Sends USDC from your wallet to the escrow. Only the unreserved part can ever be withdrawn."]),
      field("Amount in USDC", amount),
      h("button", { class: "btn ghost", onclick: guard(async function () {
        var units = W.usdcToUnits(amount.value);
        if (units <= 0n) throw new Error("Enter an amount above zero.");
        if (!(await confirmAction("Add funds to an escrow", ["Amount: " + amount.value.trim() + " USDC", "From your wallet: " + S.account, "Into the escrow: " + e.address, "This is a USDC token transfer."]))) return;
        var hash = await sendTx(W.CALLS.usdcTransfer(e.address, units), W.CONFIG.usdc);
        say("Funds added.", "ok", hash);
        await sleep(2500);
        await show("escrows");
      }) }, ["Add funds"])]));
    box.appendChild(approverPanel(e, s));
    var pending = s.milestones.filter(function (m) { return m.status === "pending"; });
    if (!pending.length) { box.appendChild(h("p", { class: "note" }, ["No milestone is waiting."])); return box; }
    var sel = h("select", { "aria-label": "Milestone" }, pending.map(function (m) { return h("option", { value: String(m.index) }, ["#" + m.index + ", " + usdc(m.amount_usdc)]); }));
    sel.value = String(pending[0].index);
    var owner = h("input", { autocomplete: "off", placeholder: "owner" }), repo = h("input", { autocomplete: "off", placeholder: "repository" }),
        num = h("input", { inputmode: "numeric", autocomplete: "off", placeholder: "pull request number" });
    var out = h("div", { class: "note" }, []);
    var last = null;  // the dry run the Release button is allowed to act on
    function target() {
      var n = Number(String(num.value).trim());
      if (!owner.value.trim() || !repo.value.trim() || !(n >= 1) || String(n) !== String(num.value).trim()) throw new Error("Enter the repository owner, the repository and the pull request number.");
      return { owner: owner.value.trim(), repo: repo.value.trim(), pr_number: n };
    }
    function same(a, b) { return a && a.index === b.index && a.body.owner === b.body.owner && a.body.repo === b.body.repo && a.body.pr_number === b.body.pr_number; }
    function say2(lines) { out.textContent = ""; lines.forEach(function (l) { out.appendChild(h("p", null, [l])); }); }
    var base = function (idx) { return "/admin/escrows/" + e.id + "/milestones/" + idx; };
    box.appendChild(h("div", null, [h("h4", null, ["Decide on a milestone"]),
      h("p", { class: "note" }, ["Dry run first: it shows what the agent would do and writes nothing. Release then records the decision and, if the verdict is release, the agent wallet sends the commit and the release."]),
      field("Milestone", sel), field("Repository owner", owner), field("Repository", repo), field("Pull request number", num),
      h("div", { class: "actions" }, [
        h("button", { class: "btn ghost", onclick: guard(async function () {
          var idx = Number(sel.value), body = target();
          var r = await api(base(idx) + "/decision", { method: "POST", body: body });
          last = { index: idx, body: body, evidence_hash: r.evidence_hash, verdict: r.verdict, proof: r.facts.walrus || null };
          say2(["Verdict: " + r.verdict + ". " + r.reason, "The pull request is " + (r.facts.merged ? "merged" : "not merged") + " (" + r.facts.repo + " #" + r.facts.pr + " by " + r.facts.author + ").", proofLine(r.facts.walrus), "Evidence hash: " + r.evidence_hash, "Nothing was recorded and nothing was sent."]);
        }) }, ["Dry run"]),
        h("button", { class: "btn", onclick: guard(async function () {
          var idx = Number(sel.value), body = target();
          if (!last || !same(last, { index: idx, body: body })) throw new Error("Run the dry run first, with this milestone and this pull request.");
          var m = s.milestones[idx];
          if (!(await confirmAction("Release a milestone", ["Milestone #" + idx + ": " + usdc(m.amount_usdc) + " to the contractor " + s.contractor, "Evidence: " + last.evidence_hash, last.proof ? "Walrus " + (networkOf(last.proof) || "(unknown network)") + " proof: " + last.proof.blob_id + " (SHA-256 " + last.proof.sha256 + ")" : "Walrus proof: none, so the verdict cannot be release", "Dry-run verdict: " + last.verdict,
            "The decision is recorded in the signed ledger first. If the verdict is release, the agent wallet then sends two transactions: commit, then release. The contract re-checks everything.", "Hold and escalate verdicts are recorded and send nothing."], "Record and release"))) return;
          say("Recording the decision and sending the release. This can take a minute...");
          var r = await api(base(idx) + "/release", { method: "POST", body: Object.assign({ evidence_hash: last.evidence_hash }, body) });
          last = null;
          var lines = ["Verdict: " + r.verdict + ". " + r.reason, "Decision hash: " + r.reasoning_hash, r.sent ? "Sent: the milestone now reads " + (r.milestone_status_after || "unknown") + "." : "Nothing was sent."];
          if (r.warning) lines.push(r.warning);
          say2(lines);
          if (r.sent) {
            try {
              var v = await api("/decisions/" + r.reasoning_hash + "/verify");
              var oc = v.onchain || {};
              out.appendChild(h("p", null, ["Record check: hash " + (v.verified ? "matches its stored record" : "does NOT match"), "; on-chain event " + (oc.match === true ? "found" : oc.match === false ? "NOT found" : "not checked") + (oc.chain_tx_hash ? " in " : ""), oc.chain_tx_hash ? txLink(oc.chain_tx_hash) : null]));
            } catch (er) { out.appendChild(h("p", null, ["The record check could not be read just now."])); }
          }
          say(r.sent ? "Released." : "Recorded: " + r.verdict + ".", "ok");
        }) }, ["Release"])]), out]));
    return box;
  }

  // ---------- views
  var VIEWS = {
    overview: async function () {
      var o = await overview(), c = o.chain, inv = o.invoices;
      var wrap = h("div", null, [h("h2", null, ["Overview"])]);
      if (!c.chain_ok) wrap.appendChild(h("p", { class: "note" }, ["The chain could not be read just now. Refresh in a moment."]));
      else {
        wrap.appendChild(h("div", { class: "cards" }, [
          card("Pool balance", usdc(c.balance_usdc)), card("Payments", c.paused ? "PAUSED" : "Active"),
          card("Daily limit", usdc(c.daily_limit_usdc)), card("Per-payment limit", usdc(c.per_tx_limit_usdc)),
          card("Escalations waiting", inv.escalated || 0), card("Paid invoices", inv.paid || 0),
          card("Vendors", o.vendors), card("Purchase orders", o.purchase_orders),
          card("Applications waiting", o.pending_applications || 0),
          card("Gateway balance (agent wallet)", o.gateway && o.gateway.balance_usdc != null ? usdc(o.gateway.balance_usdc) : "Unavailable")]));
        wrap.appendChild(fundPanel());
        wrap.appendChild(copyPanel(o.business));
        wrap.appendChild(h("h3", null, ["Spending categories"]));
        if (!c.categories.length) wrap.appendChild(h("p", { class: "note" }, ["You have no categories yet. Add one in the Limits tab, then set its daily limit."]));
        else wrap.appendChild(table(["Category", "Daily limit", "Left today", "Status"], c.categories.map(function (x) { return [x.name, limitText(x), x.remaining_usdc == null ? "Unknown" : usdc(x.remaining_usdc), categoryStatus(x)]; })));
        wrap.appendChild(h("p", { class: "note" }, ["Admin wallet: " + c.approver]));
      }
      var setup = await setupChecklist();
      if (setup) wrap.insertBefore ? wrap.insertBefore(setup, wrap.children[1] || null) : wrap.appendChild(setup);
      return wrap;
    },

    applications: async function () {
      var data = await api("/admin/applications");
      var kind = { pending: "warn", accepted: "ok", rejected: "bad" };
      var decide = function (a, verb) {
        return h("button", { class: "btn ghost sm", onclick: guard(async function () {
          var accept = verb === "accept";
          if (!(await confirmAction(accept ? "Accept this application" : "Reject this application",
            [a.business_name, a.wallet, accept ? "A vendor record is created. It still cannot be paid until you approve its wallet on-chain in the Vendors tab." : "The applicant can apply again."],
            accept ? "Accept" : "Reject"))) return;
          await api("/admin/applications/" + a.id + "/" + verb, { method: "POST" });
          say(accept ? "Vendor added. Now approve it on-chain in the Vendors tab." : "Application rejected.", "ok");
          await show("applications");
        }) }, [verb === "accept" ? "Accept" : "Reject"]);
      };
      var rows = data.applications.map(function (a) {
        var act = a.status === "pending" ? h("span", { class: "actions" }, [decide(a, "accept"), " ", decide(a, "reject")]) : "";
        return [a.business_name, h("span", { class: "mono" }, [a.wallet]), a.contact || "", when(a.created_at), chip(a.status, kind[a.status] || "warn"), act];
      });
      return h("div", null, [h("h2", null, ["Applications"]),
        h("p", { class: "note" }, ["People who proved they control a payee wallet by signing a message. Contact details are visible only here."]),
        rows.length ? table(["Business", "Wallet", "Contact", "Applied", "Status", ""], rows) : h("p", { class: "note" }, ["No applications yet."])]);
    },

    businesses: async function () {
      var data = await api("/operator/business-applications");
      var kind = { pending: "warn", accepting: "warn", accepted: "ok", registered: "ok", rejected: "bad" };
      var decide = function (a, verb) {
        return h("button", { class: "btn ghost sm", onclick: guard(async function () {
          var accept = verb === "accept";
          if (!(await confirmAction(accept ? "Accept this business" : "Reject this business",
            [a.name + " (" + a.slug + ")", a.owner_wallet, accept ? "A hosted agent wallet is created for it under our Circle account. Its owner then creates the contract from their own wallet. It can only pay that business's own approved vendors within its own limits." : "The applicant can apply again."],
            accept ? "Accept" : "Reject"))) return;
          var out = await api("/operator/business-applications/" + a.id + "/" + verb, { method: "POST" });
          say(accept ? "Accepted. Agent wallet " + out.business.agent_address + ". Tell the owner to open the business page." : "Application rejected.", "ok");
          await show("businesses");
        }) }, [verb === "accept" ? "Accept" : "Reject"]);
      };
      var appRows = data.applications.map(function (a) {
        var act = a.status === "pending" ? h("span", { class: "actions" }, [decide(a, "accept"), " ", decide(a, "reject")]) : "";
        return [a.name, h("span", { class: "mono" }, [a.slug]), h("span", { class: "mono" }, [a.owner_wallet]), a.contact || "", when(a.created_at), chip(a.status, kind[a.status] || "warn"), act];
      });
      var bizRows = data.businesses.map(function (b) {
        var mark = (b.status === "active" && b.id !== 1) ? h("button", { class: "btn ghost sm", onclick: guard(async function () {
          var to = !b.external;
          if (!(await confirmAction(to ? "Mark as an outside business" : "Remove the outside mark",
            [b.name, to ? "Only do this after you have confirmed a real outside party owns it and real money is on the other side of its payments." : "It will no longer count as an outside business."],
            to ? "Mark as outside" : "Remove mark"))) return;
          await api("/operator/businesses/" + b.id + "/external", { method: "POST", body: { external: to } });
          say("Updated.", "ok");
          await show("businesses");
        }) }, [b.external ? "Remove outside mark" : "Mark as outside"]) : "";
        var hide = ((b.status === "active" || b.status === "archived") && b.id !== 1) ? h("button", { class: "btn ghost sm", onclick: guard(async function () {
          var to = b.status === "active";
          if (!(await confirmAction(to ? "Archive this business" : "Bring this business back",
            [b.name, to ? "It disappears from the public pages and totals and becomes read-only: no new invoices, vendors or approvals. Its records and ledger stay readable and every decision still verifies." : "It shows on the public pages again and takes activity again."],
            to ? "Archive" : "Bring back"))) return;
          await api("/operator/businesses/" + b.id + "/archive", { method: "POST", body: { archived: to } });
          say("Updated.", "ok");
          await show("businesses");
        }) }, [b.status === "active" ? "Archive" : "Unarchive"]) : "";
        return [b.name, h("span", { class: "mono" }, [b.slug]), chip(b.status, kind[b.status] || "warn"), b.id === 1 ? "Your own" : (b.external ? "Outside" : "Not marked"),
          h("span", { class: "mono" }, [b.enforcer_address || "not created yet"]), h("span", { class: "mono" }, [b.agent_address || ""]), h("span", { class: "actions" }, [mark, " ", hide])];
      });
      return h("div", null, [h("h2", null, ["Businesses"]),
        h("p", { class: "note" }, ["Only you see this tab. Accepting creates a hosted agent wallet for the business: say so to them (it can only pay their approved vendors within their limits, and they can replace it any time)."]),
        h("h3", null, ["Applications"]),
        appRows.length ? table(["Business", "Name in URL", "Owner wallet", "Contact", "Applied", "Status", ""], appRows) : h("p", { class: "note" }, ["No applications yet."]),
        h("h3", null, ["All businesses"]),
        table(["Business", "Name in URL", "Status", "Counts as", "Contract", "Agent wallet", ""], bizRows)]);
    },

    vendors: async function () {
      var data = await api("/admin/vendors");
      var name = h("input", { maxlength: "120", autocomplete: "off" }), wallet = h("input", { placeholder: "0x...", autocomplete: "off", spellcheck: "false" });
      var form = h("div", { class: "panel" }, [h("div", { class: "row" }, [
        field("Vendor name", name), field("Vendor wallet", wallet),
        h("button", { class: "btn sm", onclick: guard(async function () {
          await api("/vendors", { method: "POST", body: { name: name.value.trim(), wallet_address: wallet.value.trim() } });
          say("Vendor added. Approve it on-chain to let it be paid.", "ok");
          await show("vendors");
        }) }, ["Add vendor"])])]);
      var rows = data.vendors.map(function (v) {
        var state = v.approved_onchain === true ? chip("Approved on-chain", "ok") : v.approved_onchain === false ? chip("Not approved", "warn") : chip("Unknown", "bad");
        var act = v.approved_onchain === null ? "" : h("button", { class: "btn ghost sm", onclick: guard(async function () {
          var approve = v.approved_onchain === false;
          if (await onchain("set_vendor", approve ? "Approve vendor" : "Revoke vendor",
            [v.name, v.wallet_address, approve ? "The agent will be able to pay this wallet within the limits." : "The contract will refuse every payment to this wallet."],
            W.CALLS.setVendor(v.wallet_address, approve))) await show("vendors");
        }) }, [v.approved_onchain ? "Revoke" : "Approve on-chain"]);
        return [String(v.id), v.name, h("span", { class: "mono" }, [v.wallet_address]), state, act];
      });
      var earn = await api("/admin/earned-vendors");
      var n = h("input", { id: "earn-after", inputmode: "numeric", value: String(earn.earn_after), maxlength: "2" });
      var earnRows = earn.vendors.map(function (v) {
        var ap = v.autopay || { on: false }, ctl;
        if (ap.on) {
          ctl = h("span", null, [chip("autopay on, up to " + ap.max_usdc + " USDC", "ok"), " ",
            h("button", { class: "btn ghost sm", onclick: guard(async function () {
              if (!(await confirmAction("Turn autopay off", [v.name + ": the agent goes back to waiting for your approval on every invoice.", "This writes one ledger record. It sends no transaction."], "Turn off"))) return;
              await api("/admin/autopay/" + v.id + "/off", { method: "POST" });
              say("Autopay is off for " + v.name + ".", "ok");
              await show("vendors");
            }) }, ["Turn off"])]);
        } else if (v.graduated) {
          var cap = h("input", { class: "cap", inputmode: "decimal", placeholder: "1.00", maxlength: "12", "aria-label": "Autopay cap in USDC for " + v.name });
          ctl = h("span", null, [cap, " ", h("button", { class: "btn ghost sm", onclick: guard(async function () {
            var amount = String(cap.value).trim();
            W.usdcToUnits(amount);  // checks the shape only; the server checks the rest
            var ch = await api("/admin/autopay/challenge", { method: "POST", body: { vendor_id: v.id, max_usdc: amount } });
            if (!(await confirmAction("Turn autopay on", ["Read the message your wallet will show:", ch.message,
              "Signing sends no transaction. The agent still runs every check on each invoice, and these payments stay in shadow mode."], "Sign and turn on"))) return;
            var sig = await S.provider.request({ method: "personal_sign", params: [W.utf8Hex(ch.message), S.account] });
            await api("/admin/autopay/on", { method: "POST", body: { nonce: ch.nonce, signature: sig } });
            say("Autopay is on for " + v.name + ".", "ok");
            await show("vendors");
          }) }, ["Turn autopay on"])]);
        } else {
          ctl = "";
        }
        var revoked = v.revocations ? v.revocations + (v.revocations === 1 ? " revocation" : " revocations") : "None";
        var paidBy = ap.paid ? " (" + ap.paid + (ap.paid === 1 ? " payment" : " payments") + " made by it)" : "";
        return [v.name, String(v.streak) + " of " + earn.earn_after, v.graduated ? "Graduated" : (v.revocations ? "Not graduated now" : "Not yet"), revoked, ctl, paidBy];
      });
      var trustLabels = { VENDOR_GRADUATED: "Graduated", VENDOR_REVOKED: "Graduation revoked", VENDOR_AUTOPAY_ON: "Autopay switched on", VENDOR_AUTOPAY_OFF: "Autopay switched off" };
      var historyRows = [];
      earn.vendors.forEach(function (v) {
        (v.records || []).forEach(function (r) {
          historyRows.push([v.name, trustLabels[r.action] || r.action, when(r.at), h("span", { class: "mono" }, [r.reasoning_hash.slice(0, 12)])]);
        });
      });
      var earnPanel = h("div", { class: "panel" }, [
        h("h3", null, ["Earned vendors"]),
        h("p", { class: "note" }, ["A vendor graduates after you approve this many of the agent's shadow pay decisions on it in a row. One disagreement (a rejected pay, or an \"I would not\" verdict) ends it and the count starts again. A graduation is a ledger record only: it pays nothing and changes no limit. Lowering the number can graduate vendors at once; raising it never takes a graduation away."]),
        h("div", { class: "row" }, [field("Agreed decisions in a row (" + earn.min + " to " + earn.max + ")", n),
          h("button", { class: "btn sm", onclick: guard(async function () {
            var v = Number(String(n.value).trim());
            if (!/^\d+$/.test(String(n.value).trim()) || v < earn.min || v > earn.max) throw new Error("Enter a whole number from " + earn.min + " to " + earn.max + ".");
            var r = await api("/admin/earned-vendors/settings", { method: "POST", body: { earn_after: v } });
            say(r.written.length ? "Saved. " + r.written.length + " ledger record(s) written." : "Saved.", "ok");
            await show("vendors");
          }) }, ["Save"])]),
        h("p", { class: "note" }, ["Autopay is a per-vendor switch you sign with your wallet. While it is on, the agent pays that graduated vendor's next shadow invoice without waiting for you, up to the cap you set and only if every check passes. A hold, an escalation, a refusal by the contract or a disagreement from you turns it off. These payments stay testnet mirrors labelled auto and never move the public figures."]),
        earnRows.length ? table(["Vendor", "Streak", "State", "Revocations", "Autopay", ""], earnRows) : h("p", { class: "note" }, ["No vendors yet."]),
        h("h3", null, ["Trust records"]),
        h("p", { class: "note" }, ["Each graduation, revocation and autopay switch is one signed ledger record (newest first, up to 10 per vendor). The same records are public on the proof page, where anyone can verify them."]),
        historyRows.length ? table(["Vendor", "Record", "Time", "Hash"], historyRows) : h("p", { class: "note" }, ["No trust records yet."])]);
      return h("div", null, [h("h2", null, ["Vendors"]), form, h("h3", null, ["Registered vendors"]), table(["ID", "Name", "Wallet", "Status", ""], rows), earnPanel]);
    },

    pos: async function () {
      var results = await Promise.all([api("/admin/purchase-orders"), api("/admin/vendors"), api("/admin/categories")]);
      var pos = results[0].purchase_orders, vendors = results[1].vendors, cats = results[2].categories;
      var ready = cats.filter(function (c) { return c.usable === true; });
      var num = h("input", { maxlength: "64", autocomplete: "off" }), amt = h("input", { inputmode: "decimal", placeholder: "5.00" });
      var vsel = h("select", null, vendors.map(function (v) { return h("option", { value: String(v.id) }, [v.name]); }));
      var csel = h("select", null, ready.map(function (c) { return h("option", { value: String(c.id) }, [c.name]); }));
      var form = h("div", { class: "panel" }, [h("div", { class: "row" }, [
        field("PO number", num), field("Vendor", vsel), field("Amount (USDC)", amt), field("Category", csel),
        h("button", { class: "btn sm", onclick: guard(async function () {
          if (!ready.length || csel.value === "") throw new Error("No category can take a purchase order yet. Add one in the Limits tab and set its daily limit.");
          W.usdcToUnits(amt.value);   // the amount is typed by you; this only checks its shape
          await api("/purchase-orders", { method: "POST", body: { po_number: num.value.trim(), vendor_id: Number(vsel.value), amount_usdc: amt.value.trim(), category: Number(csel.value) } });
          say("Purchase order created.", "ok");
          await show("pos");
        }) }, ["Create PO"])]),
        ready.length ? null : h("p", { class: "note" }, ["No category is ready. A category can take purchase orders only after you add it and sign its daily limit in the Limits tab."])]);
      var names = {}; cats.forEach(function (c) { names[c.id] = c.name; });
      var rows = pos.map(function (p) {
        var act = p.received ? chip("Receipt confirmed", "ok") : h("button", { class: "btn ghost sm", onclick: guard(async function () {
          if (!(await confirmAction("Confirm receipt", ["You confirm " + p.vendor_name + " delivered what " + p.po_number + " ordered.", "Only the buyer can do this; it lets the agent pay."]))) return;
          await api("/receipts", { method: "POST", body: { po_id: p.id } });
          say("Receipt confirmed.", "ok");
          await show("pos");
        }) }, ["Confirm receipt"]);
        return [p.po_number, p.vendor_name, usdc(p.amount_usdc), names[p.category] || String(p.category), act];
      });
      return h("div", null, [h("h2", null, ["Purchase orders"]), form, h("h3", null, ["Orders"]), table(["PO", "Vendor", "Amount", "Category", "Receipt"], rows)]);
    },

    invoices: async function () {
      var results = await Promise.all([api("/admin/invoices"), api("/admin/purchase-orders")]);
      var data = results[0], pos = results[1].purchase_orders.filter(function (p) { return p.received; });
      var kinds = { paid: "ok", held: "warn", escalated: "warn", rejected: "bad", error: "bad" };
      var labels = { awaiting_owner: "waiting for you", approving: "paying" };
      var psel = h("select", null, pos.map(function (p) { return h("option", { value: String(p.id) }, [p.po_number + " · " + p.vendor_name + " · " + usdc(p.amount_usdc)]); }));
      var num = h("input", { maxlength: "64", autocomplete: "off", placeholder: "INV-001" });
      var real = h("input", { inputmode: "decimal", placeholder: "1200.50" }), cur = h("input", { maxlength: "3", autocomplete: "off", placeholder: "NGN" });
      var amt = h("input", { inputmode: "decimal", autocomplete: "off", placeholder: "5.00" });
      function prefill() { var po = pos.filter(function (p) { return String(p.id) === psel.value; })[0]; amt.value = po ? String(po.amount_usdc) : ""; }
      psel.addEventListener("change", prefill); prefill();
      var docHash = h("input", { autocomplete: "off", spellcheck: "false", placeholder: "64-character SHA-256, or pick the file" });
      var file = h("input", { type: "file" });
      file.addEventListener("change", guard(async function () {
        var f = file.files && file.files[0];
        if (!f) return;
        docHash.value = await sha256Hex(await f.arrayBuffer());
        say("Hashed in your browser. The file itself is not uploaded.", "ok");
      }));
      var shadow = h("div", { class: "panel" }, [h("div", { class: "row" }, [
        field("Purchase order (receipt confirmed)", psel), field("Invoice number", num), field("Real amount of the bill", real), field("Currency", cur),
        field("Amount to pay (USDC)", amt),
        field("Invoice file", file), field("Document hash", docHash),
        h("button", { class: "btn sm", onclick: guard(async function () {
          var po = pos.filter(function (p) { return String(p.id) === psel.value; })[0];
          if (!po) throw new Error("Create a purchase order and confirm its receipt first.");
          var hash = String(docHash.value || "").trim().toLowerCase().replace(/^0x/, "");
          if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("The document hash must be 64 hex characters (a SHA-256). Pick the file to hash it here.");
          var code = String(cur.value || "").trim().toUpperCase();
          if (!/^[A-Z]{3}$/.test(code)) throw new Error("The currency is three letters, for example NGN.");
          if (!String(amt.value || "").trim()) throw new Error("Enter the USDC amount to pay. It is filled in from the purchase order, and you can change it to match the invoice.");
          W.usdcToUnits(amt.value);
          var r = await api("/invoices", { method: "POST", body: { invoice_number: num.value.trim(), vendor_id: po.vendor_id, amount_usdc: amt.value.trim(),
            category: po.category, doc_hash: hash, po_number: po.po_number, mode: "shadow", real_amount: real.value.trim(), real_currency: code } });
          say("Decision: " + r.decision + (r.decision === "await_owner" ? ". It waits below for your approval." : "."), "ok");
          await show("invoices");
        }) }, ["Submit shadow invoice"])]),
        h("p", { class: "note" }, ["The real amount and currency are shown publicly on your proof page. The testnet payment mirrors the USDC amount you enter here and only goes out after you approve. If it is more than 0.01 USDC away from the purchase order, the agent escalates instead of paying."])]);
      var demo = h("div", { class: "panel" }, [
        h("p", { class: "note" }, ["Try the flow with sample data. It adds a demo vendor paid at your own wallet, a purchase order with its receipt, and three invoices the agent decides for real: one has no purchase order, one is for more than its order, one matches (it is paid if you have already approved the demo vendor on-chain, otherwise escalated as an unregistered vendor). Everything is labelled demo and never counted as traction."]),
        h("button", { class: "btn sm", onclick: guard(async function () {
          if (!(await confirmAction("Load demo data", ["Adds a demo vendor paid at your own wallet, a purchase order, a receipt and three demo invoices to this business.",
            "The agent sends a few small transactions from its own wallet (gas only) while it decides. It takes about a minute, and you can run it twice a day.",
            "Releasing a demo escalation afterwards moves 0.01 USDC from your pool to your own wallet."], "Load demo data"))) return;
          say("Running the demo. This takes about a minute.");
          var r = await api("/demo/seed", { method: "POST" });
          say("Demo run " + r.run + " loaded: " + r.invoices.map(function (x) { return x.invoice_number + " " + x.decision; }).join(", ") + ".", "ok");
          await show("invoices");
        }) }, ["Load demo data"])]);
      var rows = data.invoices.map(function (i) {
        var acts = [], shadowRow = i.mode === "shadow";
        async function judge(path, text, lines, done) {
          if (!(await confirmAction(text, lines))) return;
          await api(path, { method: "POST", body: path.indexOf("/verdict") > -1 ? { verdict: done } : undefined });
          say(done === "approved" ? "Paid on testnet. Recorded: you agreed with the agent." : done === "disagree" ? "Recorded: you would not have done the same." : "Recorded: you would have done the same.", "ok");
          await show("invoices");
        }
        if (shadowRow && i.status === "awaiting_owner") {
          acts.push(h("button", { class: "btn ghost sm", onclick: guard(function () {
            return judge("/admin/invoices/" + i.id + "/shadow-approve", "Approve and pay (testnet)",
              [i.invoice_number + " from " + i.vendor_name, "Real bill: " + i.real_amount + " " + i.real_currency, "Mirrored as " + usdc(i.amount_usdc) + " testnet USDC to the vendor.",
               "The contract still enforces your limits. You also record that you agree with the agent."], "approved");
          }) }, ["Approve and pay"]));
          acts.push(h("button", { class: "btn ghost sm", onclick: guard(function () {
            return judge("/admin/invoices/" + i.id + "/shadow-reject", "Reject payment",
              [i.invoice_number + " from " + i.vendor_name, "Nothing is paid. You also record that you would not have done the same."], "disagree");
          }) }, ["Reject"]));
        }
        if (shadowRow && i.status === "paid" && i.auto && !i.verdict && i.reasoning_hash) {
          [["agree", "I agree"], ["disagree", "I would not"]].forEach(function (v) {
            acts.push(h("button", { class: "btn ghost sm", onclick: guard(function () {
              return judge("/admin/decisions/" + i.reasoning_hash + "/verdict", "Record your verdict",
                [i.invoice_number + ": the agent paid this one by autopay.", v[0] === "agree" ? "You record that you agree with the payment." : "You record that you would not have paid it. Autopay for this vendor ends.", "A verdict cannot be changed."], v[0]);
            }) }, [v[1]]));
          });
        }
        if (shadowRow && (i.status === "held" || i.status === "escalated") && !i.verdict && i.reasoning_hash) {
          [["agree", "I would do the same"], ["disagree", "I would not"]].forEach(function (v) {
            acts.push(h("button", { class: "btn ghost sm", onclick: guard(function () {
              return judge("/admin/decisions/" + i.reasoning_hash + "/verdict", "Record your verdict",
                [i.invoice_number + ": the agent did not pay this one.", v[0] === "agree" ? "You record that you would have done the same." : "You record that you would not have done the same.", "A verdict cannot be changed."], v[0]);
            }) }, [v[1]]));
          });
        }
        if (i.status === "error" || (i.status === "held" && i.held_because === "paused")) {
          acts.push(h("button", { class: "btn ghost sm", onclick: guard(async function () {
            if (!(await confirmAction("Return to the agent", [i.invoice_number + " from " + i.vendor_name, "The agent decides again from the stored invoice. Nothing is paid unless every check passes again."]))) return;
            await api("/admin/invoices/" + i.id + "/rerun", { method: "POST" });
            await show("invoices");
          }) }, ["Re-run"]));
        }
        if (i.status === "escalated") {
          acts.push(h("button", { class: "btn ghost sm", onclick: guard(async function () {
            var esc = await api("/admin/invoices/" + i.id + "/escalation?purpose=reopen");
            if (!esc.can_reopen) throw new Error("This business's contract cannot return an escalation to the agent. Approve or reject it instead.");
            var ok = await onchain("reopen_escalation", "Return to the agent",
              [i.invoice_number + " from " + i.vendor_name, "The escalation is cleared on-chain and the agent decides again, with every limit and check.", "It may pay, hold or escalate again."],
              W.CALLS.reopenEscalation(esc.invoice_key), i.id);
            if (ok) await show("invoices");
          }) }, ["Return to agent"]));
          ["approve", "reject"].forEach(function (verb) {
            if (verb === "approve" && i.submitted_by_you) {  // maker-checker: the server refuses the key too
              acts.push(h("button", { class: "btn ghost sm", disabled: "disabled", title: "You submitted this invoice from your own wallet, so you cannot release it. Reject it or return it to the agent." }, ["Approve and pay"]));
              acts.push(chip("you submitted this", "warn"));
              return;
            }
            acts.push(h("button", { class: "btn ghost sm", onclick: guard(async function () {
              var key = (await api("/admin/invoices/" + i.id + "/escalation?purpose=" + verb)).invoice_key;
              var ok = await onchain(verb + "_escalation", verb === "approve" ? "Approve and pay" : "Reject payment",
                [i.invoice_number + " from " + i.vendor_name, usdc(i.amount_usdc), verb === "approve" ? "USDC leaves the pool to the vendor." : "The invoice will not be paid."],
                verb === "approve" ? W.CALLS.approveEscalation(key) : W.CALLS.rejectEscalation(key), i.id);
              if (ok) await show("invoices");
            }) }, [verb === "approve" ? "Approve and pay" : "Reject"]));
          });
        }
        var kind = shadowRow ? [chip("shadow", "warn")].concat(i.auto ? [chip("auto", "ok")] : []) : (i.origin === "demo" ? chip("demo", "warn") : "");
        var status = [chip(i.status === "held" && i.held_because === "paused" ? "held: payments paused" : (labels[i.status] || i.status), kinds[i.status] || "warn")];
        if (i.verdict) status.push(chip(i.verdict === "agree" ? "you agreed" : "you disagreed", i.verdict === "agree" ? "ok" : "bad"));
        return [i.invoice_number, i.vendor_name, usdc(i.amount_usdc), shadowRow ? i.real_amount + " " + i.real_currency : "", h("span", null, (Array.isArray(kind) ? kind : [kind]).concat(status)),
          h("span", { class: "mono" }, [i.reasoning_hash ? W.short(i.reasoning_hash) : ""]), h("div", { class: "actions" }, acts)];
      });
      return h("div", null, [h("h2", null, ["Invoices"]), h("h3", null, ["Try the demo"]), demo, h("h3", null, ["Submit a shadow invoice"]), shadow,
        h("h3", null, ["All invoices"]), table(["Invoice", "Vendor", "Amount", "Real bill", "Status", "Reasoning hash", ""], rows),
        h("p", { class: "note" }, ["Escalations from before v1.2.4 have no recorded transaction and cannot be settled here."])]);
    },

    limits: async function () {
      var results = await Promise.all([overview(), api("/admin/categories")]);
      var c = results[0].chain, cats = results[1].categories;
      var byId = {}; cats.forEach(function (x) { byId[x.id] = x; });
      var catOptions = function () { return cats.map(function (x) { return h("option", { value: String(x.id) }, [x.name]); }); };
      var list = cats.length
        ? table(["Category", "Id", "Daily limit", "Left today", "Status"], cats.map(function (x) { return [x.name, String(x.id), limitText(x), x.remaining_usdc == null ? "Unknown" : usdc(x.remaining_usdc), categoryStatus(x)]; }))
        : h("p", { class: "note" }, ["You have no categories yet. Add one below, then set its daily limit."]);
      var name = h("input", { maxlength: "40", autocomplete: "off", placeholder: "Hosting" });
      var add = h("div", { class: "panel" }, [h("div", { class: "row" }, [
        field("New category name", name),
        h("button", { class: "btn sm", onclick: guard(async function () {
          var r = await api("/admin/categories", { method: "POST", body: { name: name.value.trim() } });
          say("Added \"" + r.name + "\". It cannot be used until you set its daily limit below.", "ok");
          await show("limits");
        }) }, ["Add category"])]),
        h("p", { class: "note" }, ["Keep names generic, for example Hosting or Software. They can be shown publicly, so put no private data in them. The daily limit is a separate step you sign from your own wallet."])]);
      var rsel = h("select", null, catOptions()), rname = h("input", { maxlength: "40", autocomplete: "off", placeholder: "New name" });
      var rename = cats.length ? h("div", { class: "panel" }, [h("div", { class: "row" }, [
        field("Category", rsel), field("New name", rname),
        h("button", { class: "btn ghost sm", onclick: guard(async function () {
          if (rsel.value === "") throw new Error("Pick a category to rename.");
          await api("/admin/categories/" + Number(rsel.value), { method: "PATCH", body: { name: rname.value.trim() } });
          say("Renamed. Its id and its limit on-chain are unchanged.", "ok");
          await show("limits");
        }) }, ["Rename"])])]) : null;
      var csel = h("select", null, catOptions());
      var amt = h("input", { inputmode: "decimal", placeholder: "20.00" });
      var form = cats.length ? h("div", { class: "panel" }, [h("div", { class: "row" }, [
        field("Category", csel), field("Daily limit (USDC)", amt),
        h("button", { class: "btn sm", onclick: guard(async function () {
          var chosen = byId[Number(csel.value)];
          if (csel.value === "" || !chosen) throw new Error("Pick a category first.");
          var units = W.usdcToUnits(amt.value);
          if (await onchain("set_category_limit", "Set category limit", ["Category: " + chosen.name + " (id " + chosen.id + ")", "New daily limit: " + amt.value.trim() + " USDC"],
            W.CALLS.setCategoryDailyLimit(chosen.id, units))) await show("limits");
        }) }, ["Set limit"])])]) : h("p", { class: "note" }, ["Add a category first, then set its limit here."]);
      var why = h("input", { maxlength: "200", autocomplete: "off", placeholder: "Why (for example: vendor wallet under review)" });
      var pause = h("div", { class: "panel" }, [
        h("p", null, [c.paused ? "Payments are PAUSED. The agent cannot pay anyone." : "Payments are active."]),
        h("div", { class: "row" }, [field(c.paused ? "Reason for resuming" : "Reason for pausing", why),
          h("button", { class: "btn sm" + (c.paused ? "" : " warn"), onclick: guard(async function () {
            var next = !c.paused, reason = String(why.value || "").replace(/\s+/g, " ").trim();
            if (reason.length < 3) throw new Error("Write a reason of at least 3 characters first.");
            if (await onchain("set_paused", next ? "Pause all payments" : "Resume payments",
              [next ? "The agent cannot pay anyone until you resume." : "The agent can pay again within the limits.", "Reason: " + reason,
               "The reason is shown publicly on the banner and in the ledger with the transaction."], W.CALLS.setPaused(next), undefined, { paused: next, reason: reason })) await show("limits");
          }) }, [c.paused ? "Resume payments" : "Pause all payments"])]),
        h("p", { class: "note" }, ["The reason is public: it appears on the banner and in the ledger, so put no private data in it. Pausing never blocks your own approve or reject decisions on an escalation."])]);
      var kids = [h("h2", null, ["Limits and safety"]), h("h3", null, ["Spending categories"]), list, h("h3", null, ["Add a category"]), add];
      if (rename) kids.push(h("h3", null, ["Rename a category"]), rename);
      kids.push(h("h3", null, ["Set a category limit"]), form, h("h3", null, ["Emergency stop"]), pause);
      return h("div", null, kids);
    },

    escrows: async function () {
      var wrap = h("div", null, [h("h2", null, ["Escrows"]),
        h("p", { class: "note" }, ["Milestone escrows for contractor jobs. The agent releases a milestone only when the contractor has recorded a Walrus proof of the deliverable and you run the dry run with the pull request that shows the work, then press Release. Anything above an escrow's agent limit can only be released by the approver from their own wallet. A merged pull request shows that code was merged, and a Walrus proof shows that a file with those bytes was stored; neither shows that the requirements are met."])]);
      var addr = h("input", { id: "escrow-address", autocomplete: "off", placeholder: "0x..." });
      wrap.appendChild(h("div", { class: "panel" }, [
        h("h3", null, ["Register an escrow"]),
        h("p", { class: "note" }, ["Register an escrow that is already deployed. It is accepted only if the contract itself names this business's agent wallet as its agent and your wallet as its approver."]),
        field("Escrow address", addr),
        h("button", { class: "btn", onclick: guard(async function () {
          var a = String(addr.value || "").trim();
          if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error("Enter the escrow's 0x address.");
          await api("/admin/escrows", { method: "POST", body: { address: a } });
          say("Escrow registered.", "ok");
          await show("escrows");
        }) }, ["Register"])]));
      var data = await api("/admin/escrows");
      if (!data.escrows.length) wrap.appendChild(h("p", { class: "note" }, ["No escrow is registered yet."]));
      data.escrows.forEach(function (e) { wrap.appendChild(escrowPanel(e)); });
      return wrap;
    },

    activity: async function () {
      var data = await api("/admin/actions");
      var rows = data.actions.map(function (a) {
        return [when(a.created_at), a.action, a.ref || "", a.tx_hash ? txLink(a.tx_hash) : ""];
      });
      return h("div", null, [h("h2", null, ["Activity"]), table(["When", "Action", "Reference", "Transaction"], rows)]);
    }
  };

  // ---------- start
  discover().then(function (found) { S.providers = found; gateIdle(); });
})();
