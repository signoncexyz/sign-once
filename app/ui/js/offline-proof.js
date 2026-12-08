// "Prove it's offline": three real attempts to reach the network from this very page, judged by the browser's own
// securitypolicyviolation events, not by us. A blocked fetch is indistinguishable from "no internet" unless the
// CSP reports the block, so a result is only BLOCKED when the violation event names the directive.
const HOST = "example.com";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const TESTS = [
  { id: "fetch", name: "fetch()", url: `https://${HOST}/?once=fetch` },
  { id: "ws", name: "WebSocket", url: `wss://${HOST}/?once=ws` },
  { id: "xhr", name: "XMLHttpRequest and sendBeacon", url: `https://${HOST}/?once=xhr` },
];

function attemptFetch(url) {
  return fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => "reached", () => "failed");
}

function attemptWebSocket(url) {
  return new Promise((resolve) => {
    let ws;
    try { ws = new WebSocket(url); } catch { return resolve("failed"); }
    const t = setTimeout(() => { try { ws.close(); } catch { /* closed */ } resolve("failed"); }, 3000);
    ws.onopen = () => { clearTimeout(t); ws.close(); resolve("reached"); };
    ws.onerror = () => { clearTimeout(t); resolve("failed"); };
  });
}

function attemptXhr(url) {
  const xhr = new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.onload = () => resolve("reached");
    x.onerror = () => resolve("failed");
    x.ontimeout = () => resolve("failed");
    x.timeout = 3000;
    try { x.open("GET", url); x.send(); } catch { resolve("failed"); }
  });
  // sendBeacon returns true when it only QUEUES the request, so its return value proves nothing. The CSP event does.
  try { navigator.sendBeacon(`https://${HOST}/?once=beacon`, "x"); } catch { /* blocked up front */ }
  return xhr;
}

const RUN = { fetch: attemptFetch, ws: attemptWebSocket, xhr: attemptXhr };

/** Runs the tests one by one; calls onStart(test) and onResult(result) so the UI can show progress. */
export async function runOfflineProof({ onStart = () => {}, onResult = () => {} } = {}) {
  const seen = [];
  const listener = (e) => seen.push({ blocked: e.blockedURI, directive: e.effectiveDirective || e.violatedDirective, policy: e.originalPolicy });
  document.addEventListener("securitypolicyviolation", listener);
  const results = [];
  try {
    for (const t of TESTS) {
      onStart(t);
      const outcome = await RUN[t.id](t.url);
      await wait(120); // violation events arrive on a later task
      const hits = seen.filter((v) => v.blocked.includes(`once=${t.id}`) || (t.id === "xhr" && v.blocked.includes("once=beacon")));
      const kinds = [...new Set(hits.map((h) => h.directive))];
      const csp = hits.find((h) => h.policy)?.policy ?? "";
      let state;
      if (outcome === "reached") state = "reached";
      else if (t.id === "xhr" ? ["once=xhr", "once=beacon"].every((k) => hits.some((h) => h.blocked.includes(k) && /connect-src/.test(h.directive))) : hits.some((h) => /connect-src/.test(h.directive))) state = "blocked";
      else state = "failed";
      const r = { ...t, state, directive: kinds.join(", ") || "none reported", policy: csp, events: hits.length };
      results.push(r);
      onResult(r);
    }
  } finally {
    document.removeEventListener("securitypolicyviolation", listener);
  }
  return results;
}
