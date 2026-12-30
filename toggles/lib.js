// Shared helpers for isolated-world toggle scripts. All scripts in the
// manifest's default and document_start content_scripts arrays run in the same
// isolated world, so this file (listed first, at document_start) can hand them
// helpers via window.__tulbeltLib — no ES modules or build step needed. Scripts
// in the `world: "MAIN"` and `all_frames` arrays run elsewhere and can NOT use it.

(() => {
  const STORAGE_KEY = "toggles";

  // When the extension is reloaded/updated, content scripts in already-open
  // tabs become orphaned: `chrome.runtime.id` goes undefined and any chrome.*
  // call rejects with "Extension context invalidated." These three let a toggle
  // that uses storage for its own data notice, and stop instead of spamming
  // unhandled rejections.

  /** MV3 content scripts usually expose `chrome.storage`; Firefox / some builds use `browser`. */
  function storageLocal() {
    return globalThis.chrome?.storage?.local ?? globalThis.browser?.storage?.local ?? null;
  }

  function isContextValid() {
    try {
      return Boolean(globalThis.chrome?.runtime?.id ?? globalThis.browser?.runtime?.id);
    } catch {
      return false;
    }
  }

  function isContextInvalidatedError(err) {
    return /Extension context invalidated|Extension manifest must request permission/i.test(
      err?.message ?? "",
    );
  }

  // The standard toggle lifecycle: reads the feature's flag once at startup,
  // re-reads on every chrome.storage change, and calls onEnable/onDisable only
  // when the value actually flips.
  function registerToggle(featureId, { onEnable, onDisable }) {
    let enabled = false;
    async function syncFromStorage() {
      let stored;
      try {
        ({ [STORAGE_KEY]: stored = {} } = await chrome.storage.local.get(STORAGE_KEY));
      } catch (err) {
        if (isContextInvalidatedError(err)) return;
        throw err;
      }
      const next = stored[featureId] === true;
      if (next === enabled) return;
      enabled = next;
      if (enabled) onEnable();
      else onDisable();
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[STORAGE_KEY]) syncFromStorage();
    });
    syncFromStorage();
  }

  // Watches the whole body subtree and calls onMatch once per mutation batch
  // that added an element matching (or containing) `selector`. Returns
  // {start, stop}; both are idempotent.
  function addedNodesObserver(selector, onMatch) {
    let observer = null;
    function onMutation(mutations) {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches?.(selector) || node.querySelector?.(selector)) {
            onMatch();
            return;
          }
        }
      }
    }
    return {
      start() {
        if (observer) return;
        observer = new MutationObserver(onMutation);
        observer.observe(document.body, { childList: true, subtree: true });
      },
      stop() {
        observer?.disconnect();
        observer = null;
      },
    };
  }

  // Calls back after every same-document URL change, whoever made it. Patching
  // history.pushState from here can't do that: this world has its own copy of
  // the method, so Tulip's router never runs the patch. The Navigation API's
  // event reaches listeners in every world.
  function onNavigate(callback) {
    window.navigation.addEventListener("currententrychange", () => queueMicrotask(callback));
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function ensureStyles(styleId, cssText) {
    if (document.getElementById(styleId)) return;
    const style = document.createElement("style");
    style.id = styleId;
    style.textContent = cssText;
    (document.head || document.documentElement).appendChild(style);
  }

  function removeStyles(styleId) {
    document.getElementById(styleId)?.remove();
  }

  // The Authorization header Tulip's own API calls carry, from
  // tulbelt-session-main.js: built from Tulip's current sign-in each time it
  // is asked for, so ask per request rather than keep it. "" when there is no
  // sign-in to use and Tulip hasn't made a call to capture one from. That
  // script keeps it out of the DOM and answers this request during the
  // dispatch, so the answer is in by the time dispatchEvent returns. The first
  // answer counts: that script listens from document_start, before any page
  // script.
  function sessionAuth() {
    let auth = "";
    const onAnswer = (e) => {
      if (!auth && typeof e.detail === "string") auth = e.detail;
    };
    document.addEventListener("tulbelt:session", onAnswer);
    document.dispatchEvent(new CustomEvent("tulbelt:session-request"));
    document.removeEventListener("tulbelt:session", onAnswer);
    return auth;
  }

  // The browser URL carries a workspace *slug* (/w/DEFAULT/...) but the API
  // wants the number (/api/v3/w/1/...), so it has to come off a real request.
  // The sniffer catches those live; performance entries cover the case where it
  // ran too late (extension reloaded into an open tab). Workspace 1 is the
  // default on single-workspace instances, which is most of them.
  function workspaceId() {
    const attr = document.documentElement.getAttribute("data-tulbelt-wsid");
    if (attr) return attr;
    try {
      for (const entry of performance.getEntriesByType("resource")) {
        const m = /\/api\/[^/]+\/v\d+\/w\/(\d+)\//.exec(entry.name);
        if (m) return m[1];
      }
    } catch (_) {}
    return "1";
  }

  function timeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch (_) {
      return "UTC";
    }
  }

  // GETs JSON from Tulip's own API as the signed-in user. `path` starts at the
  // root ("/api/..."). An error response throws, with its HTTP code on
  // `err.status`.
  async function apiJson(path) {
    const url = `${location.origin}${path}`;
    const base = { Accept: "application/json", "time-zone": timeZone() };
    const auth = sessionAuth();

    const send = (headers) => fetch(url, { credentials: "include", headers });

    let resp = await send(auth ? { ...base, Authorization: auth } : base);
    // A sniffed header can be stale or scoped to something else. Cookies are
    // same-origin and may carry the session on their own, so a rejected header
    // is worth one retry without it rather than a dead end.
    if (auth && (resp.status === 401 || resp.status === 403)) resp = await send(base);

    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      const err = new Error(`API error ${resp.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
      err.status = resp.status;
      throw err;
    }
    return resp.json();
  }

  // Accept a bare id or anything containing one — a pasted table URL is the
  // obvious thing to reach for, and picking the id out of it is free.
  function parseTableId(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    const fromUrl = /\/table\/([A-Za-z0-9_-]+)/.exec(text);
    if (fromUrl) return fromUrl[1];
    return /^[A-Za-z0-9_-]+$/.test(text) ? text : "";
  }

  // Whether a stored URL belongs to the Tulip instance this tab is on. What we
  // keep in storage is one list across every instance this profile has visited,
  // and each host is a separate instance.
  function sameInstance(url) {
    try {
      return new URL(url, location.href).host === location.host;
    } catch (_) {
      return false;
    }
  }

  window.__tulbeltLib = {
    registerToggle,
    storageLocal,
    isContextValid,
    isContextInvalidatedError,
    addedNodesObserver,
    onNavigate,
    el,
    ensureStyles,
    removeStyles,
    sessionAuth,
    workspaceId,
    apiJson,
    parseTableId,
    sameInstance,
  };
})();
