// THE ONE DATA MODULE. Every number, screenshot and download on the site comes through here.
// /api/manifest says which files the product build has handed over. What has not arrived yet gets data-fixture on
// its element and a visible "pending" note. Nothing here invents a number or stands one in.

// Flip these when they become true (see LARP-AUDIT.md).
export const FLAGS = {
  npmPublished: false,  // `npx once-vault` works from the npm registry
  repoPublic: true,     // github.com/signoncexyz holds the source
  ca: "",               // token contract address, empty until launch
  buyUrl: "",
  perkLive: false,      // relayed actions for holders
  mainnet: null,        // data/mainnet.json once loaded (loadData): the contracts live on Robinhood Chain; null while unknown
};
export const TARGET_GAS = 300000; // brand.json: "about 300k per action" (a target, not a measurement)

let cache;
export function loadData() {
  cache ||= (async () => {
    const manifest = await fetch("/api/manifest").then((r) => r.json()).catch(() => ({ downloads: [] }));
    const [run, gasText, mainnet] = await Promise.all([
      manifest.forkRun ? fetch("/data/fork-run.json").then((r) => r.json()).catch(() => ({})) : {},
      manifest.gas ? fetch("/docs/gas.md").then((r) => r.text()).catch(() => "") : "",
      manifest.mainnet ? fetch("/data/mainnet.json").then((r) => r.json()).catch(() => null) : null,
    ]);
    FLAGS.mainnet = normaliseMainnet(mainnet);
    const data = normaliseRun(run), gas = parseGas(gasText);
    return {
      manifest,
      fixture: { forkRun: !data.txs.length, gas: !gas.rows.length },
      run: data,
      mainnet: FLAGS.mainnet,
      gas,
      downloads: await loadDownloads(manifest),
    };
  })();
  return cache;
}

/** data/mainnet.json -> what the pages need, or null when it is missing or malformed. Addresses must look like addresses. */
export function normaliseMainnet(raw) {
  const addr = (a) => (/^0x[0-9a-fA-F]{40}$/.test(a || "") ? a : "");
  if (!raw || !addr(raw.factory) || !addr(raw.implementation)) return null;
  const explorer = /^https:[/][/][a-z0-9.-]+$/i.test(raw.explorer || "") ? raw.explorer : "https://robinhoodchain.blockscout.com";
  return {
    chainId: raw.chainId ?? 4663, factory: addr(raw.factory), implementation: addr(raw.implementation),
    deployTx: /^0x[0-9a-fA-F]{64}$/.test(raw.deployTx || "") ? raw.deployTx : "", block: raw.block ?? null, gasUsed: raw.gasUsed ?? null,
    deployedAt: raw.deployedAt || null, explorer, sourceVerified: raw.sourceVerified === true, compiler: raw.compiler || "", owner: raw.owner || "",
  };
}

// where each refusal of data/fork-run.json belongs in the story, by the error the contract gave
const REFUSED_AFTER = [
  [/OverDailyCap/, "agent-pay-2"], [/PayeeNotListed/, "agent-pay-2"], [/after the revoke/, "revoke_allowance-4"],
  [/someone else/, "grant_allowance-3"], [/RecoveryNotReady/, "guardian-approve-2"],
];

export function normaliseRun(raw) {
  const list = (raw.txs || raw.steps || raw.transactions || []).map((t) => {
    const status = String(t.status ?? "").toLowerCase();
    const refused = /revert|refus|fail|0x0$/.test(status) || t.ok === false || t.refused === true || t.expect === "refused";
    const gas = Number(t.gas ?? t.gasUsed);
    return {
      id: t.id || "",
      step: t.kind || t.step || t.name || t.action || "",
      label: t.label || t.title || humanise(t.kind || t.step || t.name || ""),
      hash: t.hash || t.tx || t.txHash || null,
      gas: Number.isFinite(gas) && gas > 0 ? gas : null,
      block: t.block ?? null,
      leaf: t.leaf ?? null,
      leavesLeft: t.leavesLeft ?? null,
      refused,
      reason: t.reason || t.error || "",
    };
  });
  for (const r of raw.refusals || []) {
    const key = `${r.observed} ${r.what}`;
    const after = REFUSED_AFTER.find(([re]) => re.test(key))?.[1];
    let at = list.findIndex((t) => t.id === after);
    at = at < 0 ? list.length : at + 1;
    while (list[at]?.refused) at++;
    list.splice(at, 0, {
      id: "refused", step: "refused", label: r.what.replace(/^./, (c) => c.toUpperCase()), hash: r.tx || null,
      gas: Number(r.gasUsed) || null, block: null, leaf: null, leavesLeft: null, refused: r.refused !== false, reason: r.observed || "",
    });
  }
  return {
    fixture: !!raw.fixture,
    chainId: raw.chainId ?? 4663,
    forkBlock: raw.forkBlock ?? raw.block ?? null,
    at: raw.at || raw.ranAt || raw.date || null,
    account: raw.account || raw.accountAddress || null,
    factory: raw.factory || raw.factoryAddress || raw.contracts?.factory || null,
    implementation: raw.implementation || raw.contracts?.implementation || null,
    contracts: raw.contracts || null,
    leaves: raw.accountTree?.leaves ?? null,
    txs: list,
  };
}
const humanise = (s) => s.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/[_-]/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

/** Reads the table of docs/gas.md. The "fork run: tx gasUsed" column wins; a row without it falls back to forge. */
export function parseGas(md) {
  const rows = [];
  let fork = -1;
  for (const line of md.split(/\r?\n/)) {
    if (!line.trim().startsWith("|") || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim().replace(/[*`]/g, ""));
    if (cells.length < 2) continue;
    if (/^(action|operation|call|what)$/i.test(cells[0])) { fork = cells.findIndex((c) => /fork run: tx/i.test(c)); continue; }
    const num = (c) => { const n = Number(String(c ?? "").replace(/[,_ ]/g, "")); return Number.isFinite(n) && n >= 1000 ? n : null; };
    const measured = fork > 0 ? num(cells[fork]) : null;
    rows.push({ label: cells[0], gas: measured ?? cells.slice(1).map(num).find(Boolean) ?? null, fork: measured != null });
  }
  const find = (re, not) => rows.find((r) => re.test(r.label) && !(not && not.test(r.label)))?.gas ?? null;
  return {
    rows,
    execute: find(/send eth/i) ?? find(/execute/i, /batch|erc|token/i),
    erc20: find(/stock token/i) ?? find(/erc-?20|token/i, /batch/i),
    batch: find(/batch/i),
    rotate: find(/rotate/i),
  };
}

// ---------------------------------------------------------------- downloads: web/dl/manifest.json
// Entries are {file, os, arch, bytes, sha256, version}, as a list or under files / downloads.
export function normaliseDl(raw) {
  const list = Array.isArray(raw) ? raw : raw.files || raw.downloads || raw.items || (raw.file ? [raw] : []);
  return list
    .filter((f) => typeof f?.file === "string" && /^[\w][\w.+() -]*$/.test(f.file)) // a bare file name, nothing else
    .map((f) => {
      const kind = (f.file.match(/\.(exe|msi|dmg|appimage|deb|tgz)$/i)?.[1] || "").toLowerCase();
      const name = String(f.os || "");
      const os = /mac|darwin|osx/i.test(name) ? "mac" : /win/i.test(name) ? "win" : /linux/i.test(name) ? "linux" : "cli";
      return { file: f.file, os, kind, arch: f.arch || "", bytes: Number(f.bytes) || 0, sha256: /^[0-9a-f]{64}$/i.test(f.sha256 || "") ? f.sha256.toLowerCase() : "", version: f.version || raw.version || "" };
    });
}

async function loadDownloads(manifest) {
  const real = !!manifest.dlManifest;
  const raw = real ? await fetch("/dl/manifest.json").then((r) => r.json()).catch(() => ({})) : {};
  const there = async (name) => (await fetch("/dl/" + encodeURIComponent(name), { method: "HEAD" }).catch(() => null))?.ok === true;
  const listed = real ? normaliseDl(raw) : [];
  const answers = await Promise.all(listed.map((f) => there(f.file)));
  const files = listed.filter((_, i) => answers[i]); // listed but not answering = no button
  const sums = (real || (manifest.downloads || []).some((f) => f.name === "SHA256SUMS")) && (await there("SHA256SUMS"));
  return { fixture: !real, files, sums, version: files[0]?.version || raw.version || "" };
}

// ---------------------------------------------------------------- DOM helpers
export const fmt = (n) => (n == null ? null : n.toLocaleString("en-US"));
export const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
export const short = (h) => (h ? h.slice(0, 10) + "…" + h.slice(-6) : "");

export function mark(el, isFixture, why) {
  if (isFixture) el.setAttribute("data-fixture", why || "pending");
  else el.removeAttribute("data-fixture");
}
