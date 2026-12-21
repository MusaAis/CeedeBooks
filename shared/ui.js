/* CeedeBooks shared interface helpers. Builds nodes from text only (never from markup), formats values,
   shows one toast at a time and one confirmation dialog. Testable in Node with a fake document. */
(function (root) {
  "use strict";

  function doc() { return root.document; }

  // h("a", { class: "x", href: "...", onclick: fn }, ["text", node, null]) -> element. Strings become text nodes.
  function h(tag, attrs, kids) {
    var n = doc().createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "class") n.className = v;
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? doc().createTextNode(c) : c); });
    return n;
  }
  function field(label, input) { return h("label", null, [label, input]); }
  function chip(text, kind) { return h("span", { class: "chip " + kind }, [text]); }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function errText(e) { return e && e.code === 4001 ? "You cancelled in your wallet." : (e && e.message) || "Something went wrong."; }
  function short(x) { return x && x.length > 14 ? x.slice(0, 8) + "..." + x.slice(-6) : (x || ""); }
  // A Unix time in seconds as "2026-12-13 21:23 UTC".
  function when(ts) { return new Date(Number(ts) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC"; }
  function usdc(n) { return Number(n).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " USDC"; }
  function hostOf(url) { try { return new URL(url).host; } catch (e) { return ""; } }

  // ---- one toast at a time; a success clears itself after 6 seconds
  var toastEl = null;
  function say(text, kind, opts) {
    if (toastEl) { if (toastEl.remove) toastEl.remove(); toastEl = null; }
    if (!text) return null;
    toastEl = h("div", { class: "status" + (kind ? " " + kind : ""), role: kind === "err" ? "alert" : "status", "aria-live": "polite" }, [text]);
    doc().body.appendChild(toastEl);
    var mine = toastEl;
    if (kind === "ok") setTimeout(function () { if (toastEl === mine) say(null); }, (opts && opts.ms) || 6000);
    return mine;
  }

  // ---- run an action; show its error as a toast unless it only ended the session
  function guard(fn) {
    return function () { return Promise.resolve().then(fn).catch(function (e) { if (e && e.message !== "session ended") say(errText(e), "err"); }); };
  }

  // ---- confirmation before anything that sends a transaction: a <dialog id="dlg"> in the page, title, lines, two buttons.
  // Resolves true only when the person presses Continue.
  function confirmAction(title, lines) {
    var dlg = doc().getElementById("dlg");
    return new Promise(function (resolve) {
      dlg.textContent = "";
      var done = function (v) { dlg.close(); resolve(v); };
      dlg.appendChild(h("h2", null, [title]));
      (lines || []).forEach(function (l) { dlg.appendChild(h("p", null, [l])); });
      dlg.appendChild(h("div", { class: "acts" }, [
        h("button", { class: "btn dark sm", type: "button", onclick: function () { done(false); } }, ["Cancel"]),
        h("button", { class: "btn primary sm", type: "button", onclick: function () { done(true); } }, ["Continue to wallet"])
      ]));
      dlg.showModal();
    });
  }

  var api = { h: h, field: field, chip: chip, sleep: sleep, errText: errText, short: short, when: when, usdc: usdc, hostOf: hostOf,
              say: say, guard: guard, confirmAction: confirmAction };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CeedeUI = api;
})(typeof window !== "undefined" ? window : globalThis);
