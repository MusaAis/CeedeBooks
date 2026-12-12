/* CeedeBooks vendor portal. Apply with a wallet signature, sign in with one, then see only your own purchase orders and
   invoices. Nothing here sends a transaction: a signature costs nothing. Data is written with textContent only (no
   innerHTML). The session token lives in this variable, never in storage. The server enforces every rule. */
(function () {
  "use strict";
  var L = window.CeedePortalLib;
  var C = L.CONFIG;
  var root = document.getElementById("root");
  var S = { providers: [], provider: null, account: null, token: null, me: null, bound: false, po: null, escrows: null, proofFor: null };
  // Which business a vendor is dealing with: /?business=<slug> (default: the first business).
  var BIZ = (function () {
    var q = typeof window.location !== "undefined" && window.location.search ? new URLSearchParams(window.location.search).get("business") : null;
    return q && /^[a-z0-9][a-z0-9-]*$/.test(q) ? q : null;
  })();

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
  function when(ts) { return new Date(Number(ts) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC"; }
  function usdc(n) { return Number(n).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " USDC"; }
  function errText(e) { return e && e.code === 4001 ? "You cancelled in your wallet." : (e && e.message) || "Something went wrong."; }
  function chip(text, kind) { return h("span", { class: "chip " + kind }, [text]); }
  function field(label, input) { return h("label", null, [label, input]); }

  var statusEl = null;
  function say(text, kind) {
    if (statusEl) { if (statusEl.remove) statusEl.remove(); statusEl = null; }
    if (!text) return;
    statusEl = h("div", { class: "status" + (kind ? " " + kind : ""), role: "status" }, [text]);
    document.body.appendChild(statusEl);
    if (kind === "ok") setTimeout(function () { if (statusEl && statusEl.textContent === text) say(null); }, 6000);
  }
  function guard(fn) {
    return function () { return Promise.resolve().then(fn).catch(function (e) { if (e && e.message !== "session ended") say(errText(e), "err"); }); };
  }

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

  // ---------- wallet (signatures only)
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
  async function signChallenge(base) {
    var ch = await api(base + "/challenge", { method: "POST", body: BIZ ? { address: S.account, business: BIZ } : { address: S.account } });
    var sig = await S.provider.request({ method: "personal_sign", params: [L.utf8Hex(ch.message), S.account] });
    return { nonce: ch.nonce, signature: sig };
  }

  // ---------- shared chrome
  function brand() {
    return h("a", { class: "brand", href: C.proof, "aria-label": "CeedeBooks" }, [
      h("img", { src: "logo.png", alt: "", width: "30", height: "30" }), h("span", null, ["CeedeBooks"]), h("span", { class: "tag" }, ["Vendors"])]);
  }
  function netPill() { return h("span", { class: "pill net" }, [h("i", { "aria-hidden": "true" }), "Arc Testnet"]); }
  function footer() {
    return h("footer", { class: "foot" }, [h("div", { class: "wrap foot-in" }, [
      h("span", null, ["Testnet USDC has no market value."]),
      h("span", { class: "links" }, [
        h("a", { href: C.proof, target: "_blank", rel: "noopener noreferrer" }, ["Proof page"]),
        h("a", { href: "https://github.com/MusaAis/CeedeBooks", target: "_blank", rel: "noopener noreferrer" }, ["Source"]),
        h("a", { href: C.api + "/.well-known/agent.json", target: "_blank", rel: "noopener noreferrer" }, ["Agent manifest"])])])]);
  }
  function topbar(end) {
    return h("header", { class: "top" }, [h("div", { class: "wrap top-in" }, [brand(), h("div", { class: "top-end" }, [netPill()].concat(end || []))])]);
  }
  function mountPage(nodes) {
    root.textContent = "";
    nodes.forEach(function (n) { root.appendChild(n); });
    root.appendChild(footer());
  }

  // The pause banner: shown on every page while the business's payments are paused. Empty (and hidden) otherwise.
  async function refreshBanner() {
    var el = document.getElementById("pause-banner");
    if (!el) {
      el = h("div", { id: "pause-banner", class: "banner", role: "status" }, []);
      if (document.body.insertBefore && root.parentNode) document.body.insertBefore(el, root); else document.body.appendChild(el);
    }
    var text = "";
    try {
      var r = await fetch(C.api + "/pause-status" + (BIZ ? "?business=" + encodeURIComponent(BIZ) : "")).then(function (x) { return x.ok ? x.json() : null; });
      if (r && r.paused === true) text = "Payments are paused" + (r.reason ? ": " + r.reason : "") + ". Invoices are held until the business resumes them.";
      else if (r && r.paused === null) text = "The payment state could not be read just now.";
    } catch (e) { /* leave the banner empty */ }
    el.textContent = text;
  }

  // ---------- gate: the hero explains, the receipt acts
  function mountGate(title, step, bodyKids) {
    var copy = h("div", { class: "hc" }, [
      h("span", { class: "eyebrow" }, [h("i", { "aria-hidden": "true" }), BIZ ? "For vendors paid by " + BIZ : "For vendors paid by CeedeBooks"]),
      h("h1", null, ["Get paid by an agent that shows its work."]),
      h("p", { class: "lead" }, ["Prove you control your payee wallet, see what you are owed, and check an invoice before you send it. Every decision is written down before any money moves."])]);
    var points = h("ul", { class: "points" }, [
      h("li", null, ["You sign a message. No transaction, no fee, no password."]),
      h("li", null, ["You see only your own orders and invoices."]),
      h("li", null, ["Anyone can check a decision against the blockchain."])]);
    var receipt = h("div", { class: "receipt" }, [
      h("div", { class: "rc-head" }, [h("h2", null, [title]), h("span", { class: "rc-run" }, [step])]),
      h("div", { class: "rc-body" }, bodyKids)]);
    mountPage([topbar(), h("main", { id: "top" }, [h("section", { class: "hero" }, [h("div", { class: "wrap hero-in" }, [copy, receipt, points])])])]);
  }
  function gateIdle(msg, isErr) {
    var kids = [];
    if (msg) kids.push(h("p", { class: isErr ? "err" : "small" }, [msg]));
    kids.push(h("p", null, ["Connect the wallet you want to be paid to. Your wallet asks before sharing anything."]));
    if (!S.providers.length) {
      kids.push(h("p", { class: "small" }, ["No wallet found. Open this page in the MetaMask or Rabby app's browser, or in a browser with the MetaMask or Rabby extension."]));
    } else {
      S.providers.forEach(function (p) {
        kids.push(h("button", { class: "btn primary block", onclick: guardGate(function () { return connect(p); }) }, [S.providers.length > 1 ? "Connect " + p.info.name : "Connect wallet"]));
      });
    }
    mountGate("Vendor access", "Step 1 of 2", kids);
  }
  function guardGate(fn) { return function () { return Promise.resolve().then(fn).catch(function (e) { gateIdle(errText(e), true); }); }; }
  async function connect(p) {
    var accounts = await p.provider.request({ method: "eth_requestAccounts" });
    S.provider = p.provider;
    S.account = String(accounts[0]).toLowerCase();
    if (S.provider.on && !S.bound) { S.bound = true; S.provider.on("accountsChanged", function () { signedOut("Wallet changed. Connect again."); }); }
    gateChoose();
  }
  function gateChoose(msg, isErr) {
    var kids = [];
    if (msg) kids.push(h("p", { class: isErr ? "err" : "small" }, [msg]));
    kids.push(h("p", null, ["Wallet connected."]), h("p", { class: "addr" }, [S.account]),
      h("div", { class: "stack" }, [
        h("button", { class: "btn primary block", onclick: guardChoose(signIn) }, ["Sign in as a vendor"]),
        h("button", { class: "btn dark block", onclick: function () { gateApply(); } }, ["Apply to become a vendor"])]),
      h("p", { class: "small" }, ["Signing a message sends no transaction and costs nothing."]));
    mountGate("Vendor access", "Step 2 of 2", kids);
  }
  function guardChoose(fn) { return function () { return Promise.resolve().then(fn).catch(function (e) { if (e && e.message !== "session ended") gateChoose(errText(e), true); }); }; }
  async function signIn() {
    var s = await signChallenge("/vendor/auth");
    var out = await api("/vendor/auth/verify", { method: "POST", body: s });
    S.token = out.token;
    say(null);
    await renderApp();
  }
  function gateApply(msg, isErr) {
    var name = h("input", { id: "app-name", maxlength: "120", autocomplete: "organization", placeholder: "Acme Data Ltd" });
    var contact = h("input", { id: "app-contact", maxlength: "120", autocomplete: "email", placeholder: "email or handle (optional)" });
    var kids = [];
    if (msg) kids.push(h("p", { class: isErr ? "err" : "small" }, [msg]));
    kids.push(h("p", null, ["Applying with:"]), h("p", { class: "addr" }, [S.account]),
      field("Business name", name), field("Contact (only the admin sees it)", contact),
      h("div", { class: "stack" }, [
        h("button", { class: "btn primary block", onclick: guardApply(async function () {
          var business = name.value.trim();
          if (business.length < 2) throw new Error("Enter your business name.");
          var s = await signChallenge("/apply");
          var body = { business_name: business, wallet_address: S.account, nonce: s.nonce, signature: s.signature };
          if (contact.value.trim().length >= 3) body.contact = contact.value.trim();
          await api("/apply", { method: "POST", body: body });
          mountGate("Application received", "Under review", [
            h("p", { class: "okbox" }, ["Application received."]),
            h("p", null, ["The CeedeBooks admin reviews it, then approves your wallet on-chain. Come back and sign in with this wallet."]),
            h("button", { class: "btn dark block", onclick: function () { gateChoose(); } }, ["Back"])]);
        }) }, ["Sign and apply"]),
        h("button", { class: "btn dark block", onclick: function () { gateChoose(); } }, ["Back"])]));
    mountGate("Apply as a vendor", "Free to sign", kids);
  }
  function guardApply(fn) { return function () { return Promise.resolve().then(fn).catch(function (e) { gateApply(errText(e), true); }); }; }
  function signedOut(msg) {
    S.token = null; S.me = null; S.po = null; S.escrows = null; S.proofFor = null;
    say(null);
    gateIdle(msg, !!msg);
  }

  // ---------- dashboard
  async function renderApp() {
    S.me = await api("/vendor/me");
    try { S.escrows = await api("/vendor/escrows"); } catch (e) { if (e && e.message === "session ended") throw e; S.escrows = null; }
    var me = S.me;
    var open = me.purchase_orders.filter(function (p) { return !p.invoiced; });
    var waiting = open.filter(function (p) { return !p.received; });
    var paid = me.invoices.filter(function (i) { return i.status === "paid"; });
    var approval = me.approved_onchain === true ? chip("Approved to be paid", "ok")
      : me.approved_onchain === false ? chip("Waiting for on-chain approval", "warn") : chip("Approval unknown right now", "bad");
    var stat = function (label, n) { return h("div", { class: "stat" }, [h("dt", null, [label]), h("dd", null, [String(n)])]); };

    var hero = h("section", { class: "hero compact" }, [h("div", { class: "wrap hero-in" }, [
      h("span", { class: "eyebrow" }, [h("i", { "aria-hidden": "true" }), "Signed in"]),
      h("h1", null, [me.vendor.name]),
      h("div", { class: "row" }, [approval, h("span", { class: "pill mono" }, [L.short(me.vendor.wallet_address)])]),
      me.approved_onchain === false ? h("p", { class: "lead" }, ["The contract refuses payments to a wallet the admin has not approved. You can still check an invoice below."]) : null,
      h("dl", { class: "stats" }, [stat("Open orders", open.length), stat("Awaiting receipt", waiting.length), stat("Invoices paid", paid.length)])])]);

    var orders = h("section", { class: "sec wrap" }, [h("h2", { class: "h2" }, ["Your purchase orders"])]);
    if (!me.purchase_orders.length) orders.appendChild(h("p", { class: "empty" }, ["No purchase orders yet. CeedeBooks raises one before it pays you."]));
    var cards = h("div", { class: "cards" });
    me.purchase_orders.forEach(function (po) {
      var state = po.invoiced ? chip("Invoiced", "ok") : po.received ? chip("Receipt confirmed", "ok") : chip("Waiting for receipt", "warn");
      var act = po.invoiced ? null : h("button", { class: "btn primary sm", onclick: guard(function () { S.po = po; return renderApp().then(function () { var f = document.getElementById("inv-form"); if (f && f.scrollIntoView) f.scrollIntoView(); }); }) }, ["Invoice this"]);
      cards.appendChild(h("div", { class: "po " + (po.invoiced ? "done" : po.received ? "ready" : "waiting") }, [
        h("div", { class: "t" }, [h("strong", null, [po.po_number]), h("span", { class: "amt" }, [usdc(po.amount_usdc)])]),
        h("div", { class: "m" }, [po.category_name]),
        h("div", { class: "foot-row" }, [state, act])]));
    });
    if (me.purchase_orders.length) orders.appendChild(cards);

    var parts = [topbar([h("button", { class: "btn ghost sm", onclick: guard(logout) }, ["Sign out"])]), h("main", { id: "view" }, [hero, orders])];
    var main = parts[1];
    if (S.po) main.appendChild(h("section", { class: "form-sec wrap" }, [invoiceForm(S.po)]));

    var escrowsSec = escrowSection();
    if (escrowsSec) main.appendChild(escrowsSec);
    if (S.proofFor) main.appendChild(h("section", { class: "form-sec wrap" }, [proofForm(S.proofFor)]));

    var invoices = h("section", { class: "sec wrap" }, [h("h2", { class: "h2" }, ["Your invoices"])]);
    if (!me.invoices.length) invoices.appendChild(h("p", { class: "empty" }, ["No invoices yet."]));
    var feed = h("div", { class: "feed" });
    var kind = { paid: "ok", held: "warn", escalated: "warn", rejected: "bad", error: "bad", pending: "warn" };
    me.invoices.forEach(function (i) {
      var link = i.reasoning_hash ? h("a", { class: "mini", href: C.proof + "/#check=" + i.reasoning_hash, target: "_blank", rel: "noopener noreferrer" }, ["Check on the proof page"]) : null;
      feed.appendChild(h("div", { class: "item" }, [chip(i.status, kind[i.status] || "warn"),
        h("div", { class: "t" }, [h("strong", null, [i.invoice_number]), h("span", null, [usdc(i.amount_usdc) + " \u00B7 " + when(i.created_at)])]), link]));
    });
    if (me.invoices.length) invoices.appendChild(feed);
    main.appendChild(invoices);
    mountPage(parts);
  }
  // ---------- escrow milestones (v1.3.4.1): the contractor's own milestones and the proof the agent requires before it releases one
  // The link is built from the blob ID in this file, never taken from the server; a malformed ID gets no link and breaks nothing.
  function blobLink(blobId, network) {
    var url = null;
    try { url = L.blobUrl(blobId, network); } catch (e) { /* not a blob ID: show the text only */ }
    return url ? h("a", { class: "mini", href: url, target: "_blank", rel: "noopener noreferrer" }, ["Read the blob on Walrus"]) : null;
  }
  function escrowSection() {
    if (S.escrows === null) return h("section", { class: "sec wrap", id: "escrows" }, [h("h2", { class: "h2" }, ["Your escrow milestones"]), h("p", { class: "empty" }, ["Your escrow milestones could not be loaded just now."])]);
    if (!S.escrows.escrows.length && !S.escrows.unreadable) return null;      // not a contractor on any escrow: show nothing
    var sec = h("section", { class: "sec wrap", id: "escrows" }, [h("h2", { class: "h2" }, ["Your escrow milestones"]),
      h("p", { class: "note" }, ["An escrow holds USDC for a job and pays it out milestone by milestone. The agent releases a milestone only when a pull request is merged and the deliverable's proof is recorded here. A proof shows that a file with those exact bytes was stored on Walrus. It does not show that the work is good."])]);
    if (S.escrows.unreadable) sec.appendChild(h("p", { class: "hint" }, [S.escrows.unreadable + " escrow(s) could not be read from the chain just now, so they are not listed."]));
    S.escrows.escrows.forEach(function (e) {
      var box = h("div", { class: "po ready", "data-escrow": String(e.id) }, [
        h("div", { class: "t" }, [h("strong", null, ["Escrow " + L.short(e.address)]),
          h("a", { class: "mini", href: C.explorer + "/address/" + e.address, target: "_blank", rel: "noopener noreferrer" }, ["View on the explorer"])])]);
      e.milestones.forEach(function (m) {
        var st = L.milestoneState(m);
        var row = h("div", { class: "ms", "data-milestone": String(m.index) }, [
          h("div", { class: "t" }, [h("strong", null, ["Milestone " + m.index]), h("span", { class: "amt" }, [usdc(m.amount_usdc)]), chip(st.chip[1], st.chip[0])]),
          h("div", { class: "m" }, [st.note])]);
        if (m.proof) {
          row.appendChild(h("div", { class: "proof" }, [
            h("div", { class: "kv" }, [h("span", null, ["Network"]), h("span", null, ["Walrus " + (L.networkOf(m.proof) || "(unknown network)")])]),
            h("div", { class: "kv" }, [h("span", null, ["Blob ID"]), h("code", null, [m.proof.blob_id])]),
            h("div", { class: "kv" }, [h("span", null, ["SHA-256"]), h("code", null, [m.proof.sha256])]),
            h("div", { class: "kv" }, [h("span", null, ["Checked"]), h("span", null, [when(m.proof.verified_at) + " \u00B7 " + m.proof.size + " bytes"])]),
            blobLink(m.proof.blob_id, m.proof.network)]));
        }
        if (st.canProve) {
          row.appendChild(h("div", { class: "foot-row" }, [h("button", { class: "btn primary sm", onclick: guard(function () {
            S.proofFor = { escrow: e, milestone: m };
            return renderApp().then(function () { var f = document.getElementById("proof-form"); if (f && f.scrollIntoView) f.scrollIntoView(); });
          }) }, [m.proof ? "Replace the proof" : "Add the proof"])]));
        }
        box.appendChild(row);
      });
      sec.appendChild(box);
    });
    return sec;
  }

  function proofForm(target) {
    var e = target.escrow, m = target.milestone;
    var blob = h("input", { id: "proof-blob", maxlength: "64", autocomplete: "off", spellcheck: "false", placeholder: "43-character blob ID from Morse" });
    var network = h("select", { id: "proof-network" }, [h("option", { value: "mainnet" }, ["Walrus mainnet"]), h("option", { value: "testnet" }, ["Walrus testnet"])]);
    network.value = "mainnet";
    var sha = h("input", { id: "proof-sha", autocomplete: "off", spellcheck: "false", placeholder: "64-character SHA-256, or pick the file" });
    var file = h("input", { id: "proof-file", type: "file" });
    var out = h("div", { id: "proof-out" });
    file.addEventListener("change", guard(async function () {
      var f = file.files && file.files[0];
      if (!f) return;
      L.checkProofFile(f.size);
      sha.value = await L.sha256Hex(await f.arrayBuffer());
      say("Hashed in your browser. The file itself is not uploaded here.", "ok");
    }));
    var submit = h("button", { id: "proof-submit", class: "btn primary sm", onclick: guard(async function () {
      var body = { blob_id: L.cleanBlobId(blob.value), sha256: L.cleanDocHash(sha.value), network: L.cleanNetwork(network.value) };
      var r = await api("/vendor/escrows/" + e.id + "/milestones/" + m.index + "/proof", { method: "POST", body: body });
      S.proofFor = null;
      await renderApp();
      say("Proof verified and recorded: the server read the blob and its SHA-256 matches.", "ok");
      return r;
    }) }, ["Verify and record the proof"]);
    var cancel = h("button", { id: "proof-cancel", class: "btn dark sm", onclick: guard(function () { S.proofFor = null; return renderApp(); }) }, ["Cancel"]);
    return h("div", { class: "receipt", id: "proof-form" }, [
      h("div", { class: "rc-head" }, [h("h2", null, ["Proof for milestone " + m.index]), h("span", { class: "rc-run" }, [usdc(m.amount_usdc)])]),
      h("div", { class: "rc-body" }, [
        h("p", { class: "small" }, ["Escrow " + L.short(e.address) + ". Upload the deliverable to Walrus with Morse, from your own machine and with your own key. Nothing is uploaded from this page."]),
        h("p", { class: "hint" }, ["Testnet upload: ", h("code", null, ["morse --json file upload ./deliverable.zip --public -n milestone-" + m.index])]),
        h("p", { class: "hint" }, ["Mainnet upload (costs real SUI for gas and WAL for storage; Morse uses testnet unless you say so): ", h("code", null, ["morse --network mainnet --json file upload ./deliverable.zip --public -n milestone-" + m.index])]),
        h("p", { class: "hint" }, ["If it fails with \u201CToo many failures\u201D, add ", h("code", null, ["--upload-relay auto"]), " before ", h("code", null, ["file"]), ". Copy the blobId it prints. A file uploaded with --public can be read by anyone, so upload only what you are happy to publish. The server reads at most 1 MiB."]),
        field("Walrus network the blob is on", network), field("Blob ID", blob), field("Or pick the file to hash", file), field("SHA-256 of the file", sha),
        h("div", { class: "stack" }, [submit, cancel]),
        out])]);
  }

  async function logout() {
    try { await api("/vendor/auth/logout", { method: "POST" }); } catch (e) { /* already gone */ }
    signedOut("Signed out.");
  }

  function invoiceForm(po) {
    var num = h("input", { id: "inv-number", maxlength: "64", autocomplete: "off", placeholder: "INV-001" });
    var amount = h("input", { id: "inv-amount", inputmode: "decimal", autocomplete: "off", placeholder: "5.00" });
    amount.value = String(po.amount_usdc);   // filled in from the order so you can see it; you can change it to match your invoice
    var docHash = h("input", { id: "inv-hash", autocomplete: "off", spellcheck: "false", placeholder: "64-character SHA-256, or pick the file" });
    var file = h("input", { id: "inv-file", type: "file" });
    var out = h("div", { id: "inv-out" });
    file.addEventListener("change", guard(async function () {
      var f = file.files && file.files[0];
      if (!f) return;
      docHash.value = await L.sha256Hex(await f.arrayBuffer());
      say("Hashed in your browser. The file itself is not uploaded.", "ok");
    }));
    function body() {
      return { invoice_number: L.cleanInvoiceNumber(num.value), vendor_id: S.me.vendor.id, amount_usdc: L.cleanAmount(amount.value),
               category: po.category, doc_hash: L.cleanDocHash(docHash.value), po_number: po.po_number };
    }
    function show(node) { out.textContent = ""; out.appendChild(node); }
    var submit = h("button", { id: "inv-submit", class: "btn primary sm", onclick: guard(async function () {
      var b = body();
      var r = await api("/invoices", { method: "POST", body: b });
      var inv = await api("/invoices/" + r.invoice_id);
      var kinds = { paid: "ok", held: "warn", escalated: "warn", rejected: "bad" };
      var node = h("div", { class: "verdict " + (kinds[inv.status] || "warn") }, ["Decision: " + r.decision + " (status: " + inv.status + ")"]);
      if (inv.reasoning_hash) node.appendChild(h("p", { class: "hint" }, [h("a", { href: C.proof + "/#check=" + inv.reasoning_hash, target: "_blank", rel: "noopener noreferrer" }, ["Check this decision on the proof page"])]));
      show(node);
      S.po = null;
    }) }, ["Submit invoice"]);
    if (!po.received) submit.setAttribute("disabled", "disabled");
    var check = h("button", { id: "inv-check", class: "btn dark sm", onclick: guard(async function () {
      var r = await api("/invoices/preflight", { method: "POST", body: body() });
      var d = L.describeOutcome(r.outcome);
      var node = h("div", { class: "verdict " + d[0] }, [d[1] + " (dry run, nothing was saved)"]);
      if (r.reasons && r.reasons.length) node.appendChild(h("ul", null, r.reasons.map(function (x) { return h("li", null, [x]); })));
      show(node);
    }) }, ["Check first (dry run)"]);
    return h("div", { class: "receipt", id: "inv-form" }, [
      h("div", { class: "rc-head" }, [h("h2", null, ["Invoice for " + po.po_number]), h("span", { class: "rc-run" }, [usdc(po.amount_usdc)])]),
      h("div", { class: "rc-body" }, [
        h("p", { class: "small" }, [po.category_name + " \u00B7 the category is set by the purchase order. The order is for " + usdc(po.amount_usdc) + "."]),
        field("Invoice number", num), field("Amount on your invoice (USDC)", amount),
        h("p", { class: "hint" }, ["Enter what your invoice says. It is filled in from the order. If it is more than 0.01 USDC away from the order, it goes to the owner for approval instead of being paid."]),
        field("Document hash", docHash), field("Or pick the file to hash", file),
        h("div", { class: "stack" }, [check, submit]),
        po.received ? null : h("p", { class: "hint" }, ["You can submit once CeedeBooks confirms it received your delivery."]),
        out])]);
  }

  discover().then(function (found) { S.providers = found; gateIdle(); refreshBanner(); });
})();
