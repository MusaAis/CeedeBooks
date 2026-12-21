/* CeedeBooks shared API client. One request function with one error text, for every page.
   The session token is held by the caller (in memory only) and read at request time. */
(function (root) {
  "use strict";

  // The message a person sees for a failed answer. The API's detail is a string, or a list of validation problems.
  function detailText(data, status) {
    if (data && typeof data.detail === "string") return data.detail;
    if (data && Array.isArray(data.detail) && data.detail.length) {
      var first = data.detail[0];
      var where = first && Array.isArray(first.loc) ? first.loc.filter(function (p) { return p !== "body"; }).join(".") : "";
      var msg = first && typeof first.msg === "string" ? first.msg : "";
      if (msg) return where ? where + ": " + msg : msg;
    }
    return "Request failed (" + status + ")";
  }

  // createApi({ base, getToken, onUnauthorized, fetch }) -> async api(path, { method, body, headers })
  // A 401 while a token is held calls onUnauthorized(message) once and throws Error("session ended").
  function createApi(opts) {
    var base = opts.base;
    return async function api(path, o) {
      o = o || {};
      var headers = {};
      if (o.body) headers["Content-Type"] = "application/json";
      var token = opts.getToken ? opts.getToken() : null;
      if (token) headers["Authorization"] = "Bearer " + token;
      Object.keys(o.headers || {}).forEach(function (k) { headers[k] = o.headers[k]; });
      var f = opts.fetch || root.fetch;
      var res = await f(base + path, { method: o.method || "GET", headers: headers, body: o.body ? JSON.stringify(o.body) : undefined });
      var data = null;
      try { data = await res.json(); } catch (e) { /* no body */ }
      if (res.status === 401 && token) {
        if (opts.onUnauthorized) opts.onUnauthorized("Your session ended. Sign in again.");
        throw new Error("session ended");
      }
      if (!res.ok) { var err = new Error(detailText(data, res.status)); err.status = res.status; throw err; }
      return data;
    };
  }

  var api = { createApi: createApi, detailText: detailText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CeedeApi = api;
})(typeof window !== "undefined" ? window : globalThis);
