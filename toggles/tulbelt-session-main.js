// Shared session sniffer. Runs at document_start in the MAIN world so the
// fetch/XHR patches are installed before any Tulip JavaScript executes.
//
// Tulip's own frontend authenticates its private API calls with an
// `Authorization: Basic <base64 of keyId:secret>` header — a session-scoped
// credential the app holds, not something the user configures. Rather than ask
// anyone to paste an API key, we use the one Tulip is using. Same for the
// numeric workspace id: the browser URL carries a slug (`/w/DEFAULT/...`)
// while the API wants the number (`/api/v3/w/1/...`), so the number has to
// come off a real request.
//
// Tulip builds that header from its sign-in, which it keeps in
// localStorage["tulip-session"] (userID, sessionID, token, expiration):
// Basic base64("resume.1_" + sessionID + ":" + token). So the header handed
// out is built the same way, from that entry as it stands when asked. The
// header from Tulip's first API call used to be handed out instead, for as
// long as the page lived; that one can belong to an earlier sign-in, or go
// stale when Tulip renews this one, and Tulip then refuses it while its own
// requests carry on. It is still captured, and is what is handed out when
// there is no tulip-session entry to go on.
//
// The two worlds cannot share window.* properties (they have separate JS
// environments despite sharing the same DOM), so isolated-world scripts need
// another way to get at what this captures:
//
//   * The credential stays in this script and never goes into the DOM, where
//     everything that reads the page's HTML would get it: a saved page, a
//     DOM snapshot, a session recorder, an extension that sends the page
//     somewhere. An isolated-world script asks for it instead (lib.js's
//     sessionAuth): it dispatches SESSION_REQUEST on document, and this
//     answers during that dispatch with a SESSION_EVENT whose detail is the
//     header. (A string detail crosses between the worlds.) When the header
//     is first captured, CAPTURED_EVENT goes out, without it, for anything
//     waiting: that asks. It's a separate event so a waiter that asks when it
//     hears one doesn't hear its own answer, and ask again, without end.
//     Page scripts can ask too, but the page is what made the credential;
//     what this keeps it out of is the HTML.
//   * The workspace id is no secret, so it goes on <html>:
//       data-tulbelt-wsid  = workspace id (e.g. "1")
//
// Nothing is stored, sent anywhere, or persisted across page loads — it all
// lives and dies with the document. tulip-session is Tulip's own, and is only
// read.
//
// submitted-pending-approvals-main.js sniffs the workspace and user ids under
// its own attribute names. The two patches chain (each wraps whatever fetch it
// finds), so both work; folding them together is a later cleanup.

(() => {
  const ROOT = document.documentElement;
  const WSID_ATTR = "data-tulbelt-wsid";
  const SESSION_REQUEST = "tulbelt:session-request";
  const SESSION_EVENT = "tulbelt:session";
  const CAPTURED_EVENT = "tulbelt:session-captured";

  // The header off Tulip's first API call: the fallback (see currentAuth).
  let auth = "";

  // ── The current sign-in ─────────────────────────────────────────────────────

  // Tulip's sign-in as it is stored right now, or null when there isn't one
  // that can be read.
  function storedSession() {
    try {
      const parsed = JSON.parse(localStorage.getItem("tulip-session") || "null");
      if (!parsed || typeof parsed.sessionID !== "string" || !parsed.sessionID) return null;
      if (typeof parsed.token !== "string" || !parsed.token) return null;
      // ISO 8601, as Tulip stores it. A value that can't be read isn't taken
      // for expired.
      const at = typeof parsed.expiration === "string" ? Date.parse(parsed.expiration) : NaN;
      return {
        userID: typeof parsed.userID === "string" ? parsed.userID : "",
        sessionID: parsed.sessionID,
        token: parsed.token,
        expired: Number.isFinite(at) && at <= Date.now(),
      };
    } catch (_) {
      return null;
    }
  }

  // Who the page itself says is signed in, or "" when it can't say (Meteor
  // isn't up yet, or nobody is). Meteor is found the way
  // record-history-main.js finds it.
  function pageUserId() {
    try {
      const meteor = window.Meteor || window.Package?.meteor?.Meteor;
      const id = meteor?.userId?.();
      return typeof id === "string" ? id : "";
    } catch (_) {
      return "";
    }
  }

  function headerFor(sessionID, token) {
    const bytes = new TextEncoder().encode(`resume.1_${sessionID}:${token}`);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `Basic ${btoa(binary)}`;
  }

  // The session id inside a Basic resume.1_<sessionID>:<token> header, or ""
  // for any other credential.
  function resumeSessionId(header) {
    try {
      if (!header.startsWith("Basic ")) return "";
      const user = atob(header.slice(6).trim());
      const prefix = "resume.1_";
      return user.startsWith(prefix) ? user.slice(prefix.length).split(":", 1)[0] : "";
    } catch (_) {
      return "";
    }
  }

  // The header to hand out now, or "" when there is none that should be sent.
  //   * No stored sign-in: the captured header, as before.
  //   * The stored sign-in is another user's than the page shows (signed in
  //     again in another tab, say): nothing. This tab is out of date, and the
  //     captured header is the old user's.
  //   * The stored sign-in has expired: the captured header only if it is for
  //     that same session, never one from a different sign-in.
  function currentAuth() {
    const stored = storedSession();
    if (!stored) return auth;
    const pageUser = pageUserId();
    if (pageUser && pageUser !== stored.userID) return "";
    if (!stored.expired) return headerFor(stored.sessionID, stored.token);
    return resumeSessionId(auth) === stored.sessionID ? auth : "";
  }

  document.addEventListener(SESSION_REQUEST, () => {
    const now = currentAuth();
    if (now) document.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: now }));
  });

  // Any versioned Tulip API path carrying a numeric workspace segment.
  const WSID_RE = /\/api\/[^/]+\/v\d+\/w\/(\d+)\//;

  // First writer wins: later calls may carry narrower scopes. It is only the
  // fallback now, so it going stale matters far less than it did.
  function setAuth(value) {
    if (typeof value === "string" && value && !auth) {
      auth = value;
      document.dispatchEvent(new CustomEvent(CAPTURED_EVENT));
    }
  }

  function extractFromUrl(url) {
    if (typeof url !== "string") return;
    if (ROOT.hasAttribute(WSID_ATTR)) return;
    const m = WSID_RE.exec(url);
    if (m) ROOT.setAttribute(WSID_ATTR, m[1]);
  }

  // fetch() takes headers as a Headers instance, a plain object, or an array
  // of pairs — and the request may be a Request object carrying its own.
  function authFromHeaders(headers) {
    if (!headers) return null;
    try {
      if (typeof headers.get === "function") return headers.get("authorization");
      if (Array.isArray(headers)) {
        const hit = headers.find(([k]) => String(k).toLowerCase() === "authorization");
        return hit ? hit[1] : null;
      }
      if (typeof headers === "object") {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === "authorization") return headers[k];
        }
      }
    } catch (_) {}
    return null;
  }

  // ── Patch fetch ─────────────────────────────────────────────────────────────

  const origFetch = window.fetch;
  if (typeof origFetch === "function" && !origFetch.__tulbeltSession) {
    const wrapped = async function (...args) {
      try {
        const input = args[0];
        const url = typeof input === "string" ? input : input?.url;
        extractFromUrl(url);
        setAuth(authFromHeaders(args[1]?.headers) || authFromHeaders(input?.headers));
      } catch (_) {}
      return origFetch.apply(this, args);
    };
    wrapped.__tulbeltSession = true;
    window.fetch = wrapped;
  }

  // ── Patch XHR ───────────────────────────────────────────────────────────────

  const XHR = window.XMLHttpRequest;
  if (XHR && !XHR.prototype.__tulbeltSession) {
    const origOpen = XHR.prototype.open;
    const origSetHeader = XHR.prototype.setRequestHeader;

    XHR.prototype.open = function (method, url, ...rest) {
      try {
        extractFromUrl(url);
      } catch (_) {}
      return origOpen.call(this, method, url, ...rest);
    };

    XHR.prototype.setRequestHeader = function (name, value) {
      try {
        if (String(name).toLowerCase() === "authorization") setAuth(value);
      } catch (_) {}
      return origSetHeader.call(this, name, value);
    };

    XHR.prototype.__tulbeltSession = true;
  }
})();
