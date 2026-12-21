/* CeedeBooks shared configuration: the one place that names hosts, the chain and the Walrus aggregators.
   No dependencies; testable in Node. A page picks its set from location.hostname because the pages carry no inline script. */
(function (root) {
  "use strict";
  var PRODUCTION = {
    env: "production",
    api: "https://api.ceedebooks.xyz",
    main: "https://ceedebooks.xyz",
    proof: "https://proof.ceedebooks.xyz",
    admin: "https://admin.ceedebooks.xyz",
    explorer: "https://explorer.testnet.arc.io",
    // The contracts and the USDC token on Arc Testnet.
    enforcer: "0x47D8a05a0d31aFA492A9F4A37A8991ED4aa683fB",
    factory: "0x97b9A3802bA6B258cBeF6070532a265656bb391C",
    usdc: "0x3600000000000000000000000000000000000000",
    chainIdHex: "0x4cef52", // Arc Testnet, 5042002
    chainName: "Arc Testnet",
    rpc: "https://rpc.testnet.arc.network",
    rpcs: ["https://rpc.testnet.arc.network", "https://rpc.testnet.arc.io", "https://rpc.blockdaemon.testnet.arc.network", "https://rpc.drpc.testnet.arc.network"],
    nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
    walrus: {
      testnet: "https://aggregator.walrus-testnet.walrus.space/v1/blobs/",
      mainnet: "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/"
    }
  };

  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  // The set for a hostname. Every known host, and local development, uses the production API: there is no second backend.
  // An unknown host gets the production set too, so a mistyped host never points a wallet somewhere new.
  function forHost(hostname) {
    var c = copy(PRODUCTION);
    var h = String(hostname || "").toLowerCase();
    c.host = h === "ceedebooks.xyz" || h === "proof.ceedebooks.xyz" || h === "admin.ceedebooks.xyz" || h === "portal.ceedebooks.xyz" ? h : (h || "localhost");
    c.local = h === "localhost" || h === "127.0.0.1" || h === "";
    // Old name kept while pages move: the vendor pages live on the main host after the cutover.
    c.portal = c.main;
    return c;
  }

  // The link to read a Walrus blob. Built here from the blob ID and the network, never taken from a server answer.
  function blobUrl(cfg, blobId, network) {
    var n = network === undefined ? "testnet" : network;
    if (n !== "testnet" && n !== "mainnet") throw new Error("Choose the Walrus network the blob is on: mainnet or testnet.");
    if (!/^[A-Za-z0-9_-]{43}$/.test(String(blobId || ""))) throw new Error("The blob ID is 43 characters (letters, digits, - and _).");
    return cfg.walrus[n] + blobId;
  }

  var here = typeof location !== "undefined" && location && location.hostname !== undefined ? location.hostname : "";
  var api = { forHost: forHost, blobUrl: blobUrl, CONFIG: forHost(here) };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CeedeConfig = api;
})(typeof window !== "undefined" ? window : globalThis);
