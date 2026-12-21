/* CeedeBooks shared wallet access: find wallets (EIP-6963), sign a challenge, switch to Arc Testnet, send one
   transaction and wait for its receipt. The page never holds a key. Contract call encoding stays in admin/wallet.js
   and portal/lib.js, next to the tests that check each selector against the compiled contracts. */
(function (root) {
  "use strict";

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function utf8Hex(text) {
    return "0x" + Array.prototype.map.call(new TextEncoder().encode(text), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  // Wallets that announce themselves; the plain window.ethereum only when none did.
  function discover(win, waitMs) {
    win = win || root;
    return new Promise(function (resolve) {
      var found = [];
      function onAnnounce(e) { if (e.detail && e.detail.provider) found.push(e.detail); }
      win.addEventListener("eip6963:announceProvider", onAnnounce);
      win.dispatchEvent(new Event("eip6963:requestProvider"));
      setTimeout(function () {
        win.removeEventListener("eip6963:announceProvider", onAnnounce);
        if (!found.length && win.ethereum) found.push({ info: { name: "Browser wallet" }, provider: win.ethereum });
        resolve(found);
      }, waitMs === undefined ? 300 : waitMs);
    });
  }

  async function connect(provider) {
    var accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!accounts || !accounts.length) throw new Error("The wallet returned no account.");
    return accounts[0];
  }

  // Switch to the chain in cfg; add it when the wallet does not know it (code 4902). Any other refusal is thrown.
  async function ensureChain(provider, cfg) {
    var id = await provider.request({ method: "eth_chainId" });
    if (String(id).toLowerCase() === cfg.chainIdHex) return;
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: cfg.chainIdHex }] });
    } catch (e) {
      if (e && e.code === 4902) {
        await provider.request({ method: "wallet_addEthereumChain", params: [{
          chainId: cfg.chainIdHex, chainName: cfg.chainName, nativeCurrency: cfg.nativeCurrency, rpcUrls: [cfg.rpc], blockExplorerUrls: [cfg.explorer] }] });
      } else throw e;
    }
  }

  // A signature costs nothing and sends no transaction.
  function signMessage(provider, account, text) {
    return provider.request({ method: "personal_sign", params: [utf8Hex(text), account] });
  }

  async function waitReceipt(provider, hash, o) {
    var tries = (o && o.tries) || 60, delay = (o && o.delay !== undefined) ? o.delay : 2000;
    for (var i = 0; i < tries; i++) {
      var rc = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
      if (rc) return rc;
      await sleep(delay);
    }
    throw new Error("Still pending after two minutes. Check the explorer, then refresh this page.");
  }

  // Sends one transaction and returns its hash once it is confirmed with status 1. onStep(text) is told what the person should do.
  async function sendTx(provider, tx, o) {
    var say = (o && o.onStep) || function () {};
    say("Confirm the transaction in your wallet...");
    var hash = await provider.request({ method: "eth_sendTransaction", params: [{ from: tx.from, to: tx.to, data: tx.data }] });
    say("Waiting for the chain to confirm...", hash);
    var rc = await waitReceipt(provider, hash, o);
    if (rc.status !== "0x1") throw new Error("The transaction failed on-chain.");
    return hash;
  }

  var api = { discover: discover, connect: connect, ensureChain: ensureChain, signMessage: signMessage, waitReceipt: waitReceipt, sendTx: sendTx, utf8Hex: utf8Hex };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CeedeWeb3 = api;
})(typeof window !== "undefined" ? window : globalThis);
