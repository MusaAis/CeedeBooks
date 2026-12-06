/* Page wiring for index.html. Depends on verify.js. Decision text is untrusted input, so nothing here uses innerHTML. */
(function () {
  "use strict";
  var V = window.CeedeVerify;
  var C = V.CONFIG;
  var DOMAIN_HASH = "46f65d7786a368e6e0814c938b8af9a7f6bed20bb1196478ac0a32708fa6f14a";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function anchor(text, href) {
    var a = el("a", null, text);
    a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
    return a;
  }
  function sleep(ms) { return reduce ? Promise.resolve() : new Promise(function (r) { setTimeout(r, ms); }); }
  function shortHash(h) { return h.slice(0, 10) + "..." + h.slice(-6); }
  function when(ts) { return new Date(Number(ts) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC"; }
  function usdc(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 }) + " USDC"; }
  async function getJson(path) {
    var res = await fetch(C.api + path);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  // ---------- the check: returns what happened, rendering is separate so the hero and the verifier share it
  async function runCheck(hash) {
    var rec;
    try { rec = await getJson("/decisions/" + hash); }
    catch (e) { return { missing: true }; }

    var steps = [{ s: "ok", t: "Found the record in the audit log." }];
    var local = await V.checkRecord(rec, hash);
    steps.push({ s: local.hashMatches ? "ok" : "bad", t: local.hashMatches
      ? "The fingerprint matches. SHA-256 of the saved text, calculated in your browser, equals the hash."
      : "The fingerprint does not match. The saved text does not hash to this value." });
    steps.push({ s: local.fieldsMatch ? "ok" : "bad", t: local.fieldsMatch
      ? "Nothing was edited. The record shown is exactly the text that was hashed."
      : "The record shown is not what was hashed." });

    var chain = "none";
    if (V.isTxHash(rec.chain_tx_hash)) {
      var tx = { text: shortHash(rec.chain_tx_hash), href: C.explorer + "/tx/" + rec.chain_tx_hash };
      try {
        var got = await V.readReceipt(rec.chain_tx_hash, window.fetch.bind(window));
        var known = await V.isKnownBusiness(local.enforcer, window.fetch.bind(window));
        var target = V.escrowTarget(rec);
        var ev = { found: false }, escrowOk = true;
        if (known && target) {
          // The release event is on the escrow, so the escrow must be one registered to this business (the server's list; the event itself is read from the chain).
          var reg = (await getJson("/escrows")).escrows;
          var owner = (await getJson("/businesses")).businesses.filter(function (b) { return b.id === rec.business_id; })[0];
          escrowOk = !!owner && reg.some(function (r) { return r.address.toLowerCase() === target.address && r.business === owner.slug; });
          if (escrowOk) ev = V.findEscrowRelease(got.receipt, hash, target.address);
        } else if (known) {
          ev = V.findEvent(got.receipt, hash, local.enforcer);
        }
        if (!known) {
          chain = "bad";
          steps.push({ s: "bad", t: "The contract named in this record was not created by the CeedeBooks factory, so its events are not trusted.", link: tx });
        } else if (!escrowOk) {
          chain = "bad";
          steps.push({ s: "bad", t: "The escrow named in this record is not registered to this business, so its events are not trusted.", link: tx });
        } else if (ev.found && ev.success) {
          chain = "ok";
          steps.push({ s: "ok", t: "Found on-chain. A " + ev.event + " event in block " + ev.block + " carries the same hash. Read directly from " + new URL(got.rpc).host + ".", link: tx });
        } else {
          chain = "bad";
          steps.push({ s: "bad", t: "That transaction does not contain an event with this hash.", link: tx });
        }
      } catch (e) {
        chain = "unreachable";
        steps.push({ s: "note", t: "This browser could not reach a public Arc node, so the on-chain match did not run here. You can check the transaction yourself:", link: tx });
        try {
          var srv = (await getJson("/decisions/" + hash + "/verify")).onchain;
          if (srv && srv.checked) steps.push({ s: "note", t: "The CeedeBooks server's own lookup says " + (srv.match ? "it matches" : "it does not match") + ". That is not independent of the server." });
        } catch (e2) { /* keep the note above */ }
      }
    } else {
      steps.push({ s: "skip", t: "No blockchain transaction is linked to this decision. It exists in the off-chain audit log only." });
    }

    var failed = !local.hashMatches || !local.fieldsMatch || chain === "bad";
    var verdict = failed
      ? { k: "bad", t: "Failed. Do not trust this record." }
      : chain === "ok" ? { k: "ok", t: "Verified. The record is unchanged and its hash is on the blockchain." }
      : chain === "unreachable" ? { k: "warn", t: "Partly verified. The record is unchanged, but this browser could not match it on-chain." }
      : { k: "warn", t: "Recorded off-chain only. The record is unchanged, but no blockchain transaction backs it." };
    return { rec: rec, steps: steps, verdict: verdict };
  }

  function stepNode(st) {
    var li = el("li", "s-" + st.s);
    li.appendChild(el("span", "mark", st.s === "ok" ? "PASS" : st.s === "bad" ? "FAIL" : st.s === "skip" ? "N/A" : "NOTE"));
    var body = el("span", null, st.t);
    if (st.link) { body.appendChild(document.createTextNode(" ")); body.appendChild(anchor(st.link.text, st.link.href)); }
    li.appendChild(body);
    return li;
  }

  async function render(list, verdictBox, result) {
    list.textContent = "";
    for (var i = 0; i < result.steps.length; i++) {
      list.appendChild(stepNode(result.steps[i]));
      await sleep(380);
    }
    verdictBox.hidden = false;
    verdictBox.className = "verdict " + result.verdict.k;
    verdictBox.textContent = result.verdict.t;
  }

  // ---------- hero: runs the real check on the domain payment, once, on load
  async function heroCheck() {
    var list = $("hero-checks"), verdict = $("hero-verdict"), state = $("hero-state");
    try {
      var result = await runCheck(DOMAIN_HASH);
      if (result.missing) { state.textContent = "Record unavailable"; list.appendChild(stepNode({ s: "note", t: "The audit log did not return this record just now. Try again in a moment." })); return; }
      await render(list, verdict, result);
      state.textContent = "Checked just now";
    } catch (e) {
      state.textContent = "Could not run";
      list.appendChild(stepNode({ s: "note", t: "The live check could not run. Use the verifier below." }));
    }
  }

  // ---------- verifier
  async function runVerify() {
    var out = $("result");
    out.textContent = "";
    var hash = V.normalizeHash($("hash").value);
    if (!hash) { out.appendChild(el("p", "bad-text", "Enter a 64-character hexadecimal hash.")); return; }
    out.appendChild(el("p", "note", "Checking…"));
    var result = await runCheck(hash);
    out.textContent = "";
    if (result.missing) { out.appendChild(el("p", "bad-text", "No decision with that hash exists in the audit log. Check for a missing or extra character.")); return; }
    var box = el("div", "box");
    var list = el("ol", "checks");
    var verdict = el("p", "verdict");
    verdict.hidden = true;
    box.appendChild(list); box.appendChild(verdict);
    out.appendChild(box);
    var rec = result.rec;
    var card = el("div", "rec");
    card.appendChild(el("div", "meta", rec.action.replace("INVOICE_", "").replace("VENDOR_", "") + " for " + rec.subject + ", " + usdc(rec.amount_usdc) + ", " +
      (rec.model_used === "manual" ? "manual entry, not an agent decision" : "decided by " + rec.model_used) + ", " + when(rec.timestamp)));
    card.appendChild(el("p", null, rec.reasoning));
    if (rec.hash_version === 3 && rec.rules_action) {
      card.appendChild(el("p", "note", rec.model_action
        ? "Rules verdict: " + rec.rules_action + ". The model's second opinion: " + rec.model_action + " (" + (rec.agreed ? "agrees" : "differs") + "). The rules verdict is the one that acted."
        : "Rules verdict: " + rec.rules_action + ". No model second opinion was recorded for this decision."));
    }
    out.appendChild(card);
    await render(list, verdict, result);
  }

  // ---------- stats
  var scope = null; // null = every business; a slug narrows the counts and the feed to that business
  function q(extra) { var parts = (extra || []).concat(scope ? ["business=" + encodeURIComponent(scope)] : []); return parts.length ? "?" + parts.join("&") : ""; }
  async function loadStats() {
    try {
      var s = await getJson("/stats" + q());
      $("n-paid").textContent = s.paid;
      $("n-held").textContent = s.held;
      $("n-esc").textContent = s.escalated;
      $("n-rate").textContent = s.refusal_rate == null ? "n/a" : Math.round(s.refusal_rate * 100) + "%";
      var total = s.decisions || 0;
      var segs = $("bar").children;
      [s.paid, s.held, s.escalated].forEach(function (n, i) { segs[i].style.width = total ? (100 * n / total) + "%" : "0%"; });
      var note = total === 0
        ? "No agent decisions yet. The first one will appear here."
        : "Of " + total + " decisions, the agent refused " + s.refused + ". A refusal is a decision the agent made not to pay."
          + (scope ? "" : (s.businesses && s.businesses.external > 0 ? " Businesses the operator has confirmed as outside parties are marked below." : " All of them so far come from the builder's own invoices."));
      if (s.manual_paid > 0) note += " " + (s.manual_paid === 1 ? "One payment" : s.manual_paid + " payments") + " (" + usdc(s.manual_paid_usdc) + ") run by hand through the contract " + (s.manual_paid === 1 ? "is" : "are") + " shown apart from the agent's decisions.";
      $("stats-note").textContent = note;
      var sub = s.submissions;
      if (sub && sub.by_origin) {
        var a = sub.by_origin.agent, m = sub.by_origin.manual, d = sub.by_origin.demo;
        $("n-inv").textContent = a.invoices_processed;
        $("n-vol").textContent = usdc(a.payment_volume_usdc);
        $("n-dup").textContent = a.duplicates_caught;
        var apart = [];
        if (m.invoices_processed) apart.push(m.invoices_processed + " run by hand (" + usdc(m.payment_volume_usdc) + ")");
        if (d.invoices_processed || d.duplicates_caught) apart.push(d.invoices_processed + " demo runs (" + usdc(d.payment_volume_usdc) + ")");
        $("traffic-note").textContent = "Testnet USDC has no market value. A duplicate caught is a repeated invoice number the system refused to take twice."
          + (apart.length ? " Shown apart, not counted above: " + apart.join(", ") + "." : "");
      }
    } catch (e) {
      $("stats-note").textContent = "The live counts could not be loaded just now.";
    }
  }

  // ---------- outcomes
  async function loadOutcomes() {
    var box = $("outcomes");
    $("outcomes-link").href = C.api + "/outcomes" + q();
    try {
      var v = V.outcomesView(await getJson("/outcomes" + q()));
      $("outcomes-outside").textContent = v.statement;
      box.textContent = "";
      v.rows.forEach(function (r) {
        var item = el("div", "item"), t = el("div", "t");
        t.appendChild(el("strong", null, r.label + ": " + r.processed + " invoices processed, " + usdc(r.volume) + " paid"));
        [r.alone, r.escalated, r.agreement, r.duplicates + " duplicate" + (r.duplicates === 1 ? "" : "s") + " caught", "Submitted to confirmed payment: " + r.median].forEach(function (line) {
          t.appendChild(el("span", null, line));
        });
        item.appendChild(t);
        box.appendChild(item);
      });
      $("outcomes-apart").textContent = v.apart.length ? "Shown apart, not counted above: " + v.apart.join("; ") + "." : "";
    } catch (e) {
      $("outcomes-outside").textContent = "The outcome figures could not be loaded just now.";
    }
  }

  // ---------- escrows
  async function loadEscrows() {
    var sec = $("escrows"), box = $("esc-list");
    try {
      var list = (await getJson("/escrows")).escrows;
      if (!list.length) { sec.hidden = true; return; }
      var bizRows = [];
      try { bizRows = (await getJson("/businesses")).businesses; } catch (e) { /* the kind is simply left out */ }
      sec.hidden = false;
      box.textContent = "";
      for (var i = 0; i < list.length; i++) {
        var pair = await Promise.all([getJson("/escrows/" + list[i].address), getJson("/escrows/" + list[i].address + "/decisions?limit=10")]);
        var proofs = null;
        try { proofs = await getJson("/escrows/" + list[i].address + "/proofs"); } catch (e) { /* the proofs are simply not shown */ }
        var biz = bizRows.filter(function (b) { return b.slug === list[i].business; })[0] || null;
        var v = V.escrowView(pair[0], pair[1], biz, C.explorer, proofs);
        var card = el("div", "item esc");
        card.appendChild(el("span", "chip " + (v.state === "Active" ? "paid" : v.state === "Paused" ? "held" : "own"), v.state));
        var t = el("div", "t");
        var head = el("strong", null, v.business + (v.kind ? " (" + v.kind.toLowerCase() + ")" : ""));
        t.appendChild(head);
        var line = el("span", null, "Escrow "); line.appendChild(anchor(shortHash(v.address), v.addressUrl)); t.appendChild(line);
        if (v.figures) t.appendChild(el("span", null, "Balance " + usdc(v.figures.balance) + ", reserved " + usdc(v.figures.reserved) + ", the agent releases up to " + usdc(v.figures.limit)));
        else t.appendChild(el("span", null, "The chain could not be read just now, so no figures are shown."));
        v.milestones.forEach(function (m) {
          t.appendChild(el("span", null, "Milestone " + m.index + ": " + usdc(m.amount) + ", " + m.status + (m.status === "pending" && !m.agentCanRelease ? ", needs the approver" : "")));
          if (m.status !== "released") return;
          if (!m.proof) { t.appendChild(el("span", "note", "No Walrus proof is recorded for this release.")); return; }
          var pl = el("span", "note", "Walrus proof, blob ");
          pl.appendChild(anchor(m.proof.blobId, m.proof.viewUrl));
          pl.appendChild(document.createTextNode(", SHA-256 " + m.proof.sha256 + ", " + m.proof.size + " bytes"));
          if (m.proof.txUrl) { pl.appendChild(document.createTextNode(", released in ")); pl.appendChild(anchor("this transaction", m.proof.txUrl)); }
          t.appendChild(pl);
        });
        v.roles.forEach(function (r) { var s = el("span", null, r.label + " "); s.appendChild(anchor(shortHash(r.address), r.url)); t.appendChild(s); });
        card.appendChild(t);
        box.appendChild(card);
        if (!v.decisions.length) { box.appendChild(el("p", "note", "No recorded agent decisions on this escrow yet.")); continue; }
        v.decisions.forEach(function (d) {
          var row = el("div", "item");
          row.appendChild(el("span", "chip " + (d.verdict === "released" ? "paid" : d.verdict), d.verdict.toUpperCase()));
          var dt = el("div", "t");
          dt.appendChild(el("strong", null, "Milestone " + d.milestone));
          var meta = el("span", null, usdc(d.amount) + ", " + when(d.timestamp) + (d.txUrl ? ", " : ", no transaction"));
          if (d.txUrl) meta.appendChild(anchor("transaction", d.txUrl));
          dt.appendChild(meta);
          row.appendChild(dt);
          var btn = el("button", "mini", "Verify");
          btn.type = "button";
          btn.addEventListener("click", function () { $("hash").value = d.hash; runVerify(); $("verify").scrollIntoView({ behavior: reduce ? "auto" : "smooth" }); });
          row.appendChild(btn);
          box.appendChild(row);
        });
      }
    } catch (e) {
      sec.hidden = false;
      box.textContent = "The escrows could not be loaded just now.";
    }
  }

  // ---------- feed
  async function loadFeed() {
    var box = $("feed");
    try {
      var list = (await getJson("/decisions" + q(["limit=8"]))).decisions;
      box.textContent = "";
      if (!list.length) { box.textContent = "No decisions yet."; return; }
      list.forEach(function (d) {
        var trust = d.action.indexOf("VENDOR_") === 0;  // graduation, revocation and the owner's autopay switch: records, no payment
        var kind = trust ? d.action.replace("VENDOR_", "").toLowerCase() : d.action.replace("INVOICE_", "").toLowerCase();
        var row = el("div", "item");
        row.appendChild(el("span", "chip " + kind, kind.replace(/_/g, " ").toUpperCase() + (d.is_auto ? " (AUTO)" : "")));
        var t = el("div", "t");
        t.appendChild(el("strong", null, d.subject));
        t.appendChild(el("span", null, usdc(d.amount_usdc) + ", " + (trust ? "vendor trust record, no payment" : d.is_demo ? "demo data, not counted" : d.is_auto ? "autopay by the owner's switch, shadow, not counted" : d.model_used === "manual" ? "manual entry" : "agent decision") + ", " + when(d.timestamp) + (d.chain_tx_hash ? ", on-chain" : ", off-chain only")));
        row.appendChild(t);
        var btn = el("button", "mini", "Verify");
        btn.type = "button";
        btn.addEventListener("click", function () {
          $("hash").value = d.reasoning_hash;
          runVerify();
          $("verify").scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
        });
        row.appendChild(btn);
        box.appendChild(row);
      });
    } catch (e) {
      box.textContent = "The decision feed could not be loaded just now.";
    }
  }

  // ---------- businesses
  async function loadBusinesses() {
    var box = $("biz-list");
    try {
      var data = await getJson("/businesses");
      var rows = V.businessRows(data.businesses, C.explorer);
      box.textContent = "";
      rows.forEach(function (r) {
        var row = el("div", "item");
        row.appendChild(el("span", "chip " + (r.outside ? "outside" : "own"), r.kind));
        var t = el("div", "t");
        t.appendChild(el("strong", null, r.name));
        var addrs = el("div", "addrs");
        var c = el("span", null, "Contract "); c.appendChild(anchor(shortHash(r.contract), r.contractUrl)); addrs.appendChild(c);
        if (r.agentUrl) { var a = el("span", null, "Agent wallet "); a.appendChild(anchor(shortHash(r.agent), r.agentUrl)); addrs.appendChild(a); }
        t.appendChild(addrs);
        row.appendChild(t);
        var btn = el("button", "mini", scope === r.slug ? "Showing" : "Show its decisions");
        btn.type = "button";
        btn.addEventListener("click", function () { scope = scope === r.slug ? null : r.slug; loadStats(); loadOutcomes(); loadFeed(); loadBusinesses(); loadTraction(); loadVendorTrust(); });
        row.appendChild(btn);
        box.appendChild(row);
      });
      var n = data.counts || {};
      $("biz-note").textContent = (n.external > 0 ? n.external + " of " + n.total + " businesses are confirmed outside parties. " : (n.total > 1 ? "None of these is confirmed as an outside party yet. " : "Only the builder's own business so far. "))
        + (n.archived > 0 ? n.archived + (n.archived === 1 ? " archived business is" : " archived businesses are") + " hidden from this list and the totals; its records stay readable and verifiable. " : "")
        + (scope ? "Showing the decisions of one business. Press its button again to see all." : "");
    } catch (e) {
      box.textContent = "The business list could not be loaded just now.";
    }
  }

  // One business's numbers: live and shadow apart, the agreement rate with its n, and links to check the latest payments.
  async function loadTraction() {
    var box = $("biz-traction");
    box.textContent = "";
    if (!scope) return;
    try {
      var v = V.tractionView(await getJson("/businesses/" + scope + "/traction"), C.explorer);
      var card = el("div", "item");
      var head = el("div", "t");
      head.appendChild(el("strong", null, v.kind));
      head.appendChild(el("span", null, "Live (the agent's own traffic): " + v.live));
      if (v.apart) head.appendChild(el("span", null, v.apart));
      head.appendChild(el("span", null, "Shadow (real bills, mirrored as testnet payments after the owner approves): " + v.shadow));
      head.appendChild(el("span", null, "Owner agreement with the agent: " + v.agreement));
      v.paid.forEach(function (p) {
        var line = el("span", null, "Paid " + p.label + " ");
        if (p.txUrl) line.appendChild(anchor("transaction", p.txUrl));
        if (p.hash) {
          var b = el("button", "mini", "Check it");
          b.type = "button";
          b.addEventListener("click", function () { $("hash").value = p.hash; runVerify(); $("verify").scrollIntoView({ behavior: reduce ? "auto" : "smooth" }); });
          line.appendChild(b);
        }
        head.appendChild(line);
      });
      card.appendChild(el("span", "chip shadow", "shadow + live"));
      card.appendChild(head);
      box.appendChild(card);
    } catch (e) {
      box.textContent = "This business's numbers could not be loaded just now.";
    }
  }


  // Each vendor's streak, graduated state, autopay state and revocations for the shown business. Records, not payments: autopay payments
  // are shadow payments and are in no live figure. Each record's Check button verifies its hash like any decision.
  async function loadVendorTrust() {
    var box = $("trust-list"), note = $("trust-note");
    box.textContent = "";
    try {
      var slug = scope || C.home;
      var v = V.vendorTrustView(await getJson("/businesses/" + encodeURIComponent(slug) + "/vendor-trust"));
      note.textContent = v.empty
        ? "No vendor has a streak or a trust record yet. " + v.threshold
        : v.threshold + " A graduation, a revocation and the owner's autopay switch are each one signed ledger record. They are not payments, and autopay payments are shadow payments that no live figure includes.";
      v.vendors.forEach(function (x) {
        var row = el("div", "item");
        row.appendChild(el("span", "chip " + (x.graduated ? "graduated" : "shadow"), x.graduated ? "GRADUATED" : "NOT GRADUATED"));
        var t = el("div", "t");
        t.appendChild(el("strong", null, x.name));
        t.appendChild(el("span", null, x.streak + ". " + x.state + ". " + x.revocations + "."));
        t.appendChild(el("span", null, x.autopay + "."));
        x.records.forEach(function (r) {
          var line = el("span", null, r.label + ", " + when(r.at) + " ");
          var b = el("button", "mini", "Check it");
          b.type = "button";
          b.addEventListener("click", function () { $("hash").value = r.hash; runVerify(); $("verify").scrollIntoView({ behavior: reduce ? "auto" : "smooth" }); });
          line.appendChild(b);
          t.appendChild(line);
        });
        row.appendChild(t);
        box.appendChild(row);
      });
    } catch (e) {
      note.textContent = "The vendors' trust records could not be loaded just now.";
    }
  }

  // ---------- the whole ledger chain
  var chainBiz = [];
  async function loadChainChoices() {
    var sel = $("chain-biz");
    try {
      chainBiz = (await getJson("/businesses")).businesses || [];
      sel.textContent = "";
      chainBiz.forEach(function (b) { var o = el("option", null, b.name); o.value = b.slug; sel.appendChild(o); });
    } catch (e) { sel.textContent = ""; }
  }
  async function runChain() {
    var out = $("chain-result"), slug = $("chain-biz").value;
    out.textContent = "";
    var b = chainBiz.filter(function (x) { return x.slug === slug; })[0];
    if (!b) { out.appendChild(el("p", "bad-text", "Choose a business first.")); return; }
    out.appendChild(el("p", "note", "Checking every entry…"));
    var r;
    try { r = await V.verifyWholeChain(slug, b.contract, function (u, o) { return fetch(u, o); }); }
    catch (e) { out.textContent = ""; out.appendChild(el("p", "bad-text", "The ledger could not be loaded just now.")); return; }
    out.textContent = "";
    var box = el("div", "box"), list = el("ol", "checks");
    var steps = [
      [r.chain.problems.length === 0, r.entries + " entries: each hash, link and sequence re-computed", r.chain.problems.length + " problem(s), first: " + (r.chain.problems[0] ? r.chain.problems[0].detail : "")],
      [r.chain.signatures ? r.chain.problems.every(function (p) { return p.code !== "bad_signature" && p.code !== "wrong_key"; }) : null, "Every signature checked against the published ledger key", "A signature or key does not match"]
    ];
    var a = r.anchor;
    steps.push([a.status === "match" ? true : (a.status === "mismatch" || a.status === "short") ? false : null,
      a.status === "match" ? "Anchored on-chain at entry " + r.onchain.sequence + "; " + a.after + " newer entries are not anchored yet" :
        a.status === "none" ? "Never anchored on-chain yet" : a.status === "unreadable" ? "The on-chain anchor could not be read just now" : "On-chain anchor check",
      a.detail || ""]);
    steps.forEach(function (s) {
      list.appendChild(stepNode({ s: s[0] === true ? "ok" : s[0] === false ? "bad" : "note", t: s[0] === false ? s[2] : s[1] }));
    });
    box.appendChild(list);
    box.appendChild(el("p", "verdict " + (r.fullyVerified ? "ok" : r.ok ? "warn" : "bad"),
      r.fullyVerified ? "Intact, and its head matches the on-chain anchor." :
        r.ok ? "No tampering found, but this is not fully verified: " + (r.chain.signatures ? "no matching on-chain anchor yet." : "your browser cannot check Ed25519 signatures.") :
          "This ledger does not verify."));
    out.appendChild(box);
  }
  $("chain-go").addEventListener("click", runChain);
  loadChainChoices();
  $("go").addEventListener("click", runVerify);
  $("hash").addEventListener("keydown", function (e) { if (e.key === "Enter") runVerify(); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-hash]"), function (b) {
    b.addEventListener("click", function () { $("hash").value = b.getAttribute("data-hash"); runVerify(); });
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-explorer]"), function (a) {
    a.href = C.explorer + a.getAttribute("data-explorer"); a.target = "_blank"; a.rel = "noopener noreferrer";
  });
  heroCheck();
  loadStats();
  loadOutcomes();
  loadFeed();
  loadBusinesses();
  loadVendorTrust();
  loadEscrows();
  // A link from the vendor portal (#check=<64 hex>) opens straight onto that decision's check.
  var deep = /^#check=([0-9a-f]{64})$/.exec(location.hash || "");
  if (deep) { $("hash").value = deep[1]; $("verify").scrollIntoView(); runVerify(); }
})();
