// /docs, /security, /status: outline tracking and everything those pages read from data.js.
import { loadData, mark, fmt, short, FLAGS } from "./data.js";
import { bindGuide, bindCopy } from "./lib/downloads.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// outline: the section nearest the top of the screen is lit
const links = $$(".outline a");
const sections = links.map((a) => document.getElementById(a.getAttribute("href").slice(1))); // guide ids start with a digit
const spy = () => {
  const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  let at = 0;
  sections.forEach((s, i) => { if (s.getBoundingClientRect().top < innerHeight * 0.3) at = i; });
  if (end && scrollY > 0) at = sections.length - 1;
  links.forEach((a, i) => a.classList.toggle("on", i === at));
};
if (links.length) { addEventListener("scroll", spy, { passive: true }); spy(); }

const td = (text, cls) => { const el = document.createElement("td"); el.textContent = text; if (cls) el.className = cls; return el; };

async function main() {
  const d = await loadData();
  bindGuide(d);
  bindCopy();
  if (d.mainnet) for (const e of $$("[data-mn-verify]")) e.textContent = d.mainnet.sourceVerified ? "Source verified on Blockscout" : "Source verification pending";

  if (FLAGS.repoPublic) $$("[data-repo]").forEach((el) => { el.innerHTML = 'The source is public: <a href="https://github.com/signoncexyz/sign-once">github.com/signoncexyz/sign-once</a>.'; });
  for (const a of $$("[data-sums]")) {
    if (d.downloads.sums) {
      a.href = "/dl/SHA256SUMS";
      const note = $("[data-sums-state]");
      if (note) note.textContent = "";
    } else mark(a, true, "SHA256SUMS pending");
  }

  // ---------------------------------------------------------------- security: results from the forge output
  const tests = $("[data-tests]");
  if (tests) {
    if (d.manifest.testForge) {
      const text = await fetch("/docs/test-output-forge.txt").then((r) => r.text());
      const results = [...text.matchAll(/\[(PASS|FAIL)[^\]]*\]\s+((?:test|invariant)\w*)/g)].map((m) => ({ ok: m[1] === "PASS", name: m[2].toLowerCase() }));
      for (const tr of $$("tr", tests)) {
        const re = new RegExp(tr.dataset.match, "i");
        const hit = results.filter((r) => re.test(r.name));
        const bad = hit.filter((r) => !r.ok).length;
        const cell = $("[data-result]", tr);
        cell.textContent = !hit.length ? "no matching test" : bad ? `${bad} of ${hit.length} fail` : `${hit.length} pass`;
        cell.className = !hit.length ? "" : bad ? "fail" : "pass";
      }
      // forge's own summary line; it counts the invariant suite as one test, the name list shows each invariant
      const sum = text.match(/(\d+) tests passed, (\d+) failed/);
      const total = sum ? ` Forge's own summary: ${sum[1]} tests passed, ${sum[2]} failed (the three invariants count as one test there).` : "";
      $("[data-test-note]").innerHTML = `Counted from <a href="/docs/test-output-forge.txt">docs/test-output-forge.txt</a> by matching test names: ${results.filter((r) => r.ok).length} passing, ${results.filter((r) => !r.ok).length} failing in the file.${total}`;
    } else {
      mark(tests, true, "test output pending");
    }
  }

  // ---------------------------------------------------------------- status
  const line = $("[data-fork-line]");
  if (!line) return;
  const check = async () => {
    line.textContent = "Checking the local fork.";
    const s = await fetch("/api/status").then((r) => r.json()).catch(() => null);
    const f = s?.fork;
    line.classList.toggle("up", !!f?.up);
    line.textContent = !s ? "This server did not answer." : f.up
      ? `Fork is up: chain ${f.chainId}, block ${fmt(f.block)}, read ${s.readAt.slice(11, 19)} UTC.`
      : `No fork is running (read ${s.readAt.slice(11, 19)} UTC).`;
  };
  $("[data-recheck]").addEventListener("click", check);

  const mnLine = $("[data-mn-line]");
  const readCode = async () => {
    for (const e of $$("[data-mn-code]")) e.textContent = "code size: reading it from the chain";
    const r = await fetch("/api/mainnet-code").then((x) => x.json()).catch(() => null);
    for (const e of $$("[data-mn-code]")) {
      const c = r?.contracts?.[e.dataset.mnCode];
      e.textContent = c ? (c.bytes > 0 ? "code size: " + fmt(c.bytes) + " bytes, read from chain " + r.chainId + " at " + r.readAt.slice(11, 19) + " UTC" : "no code at this address on chain " + r.chainId) : "code size: the public RPC did not answer, try again";
    }
    const live = r?.ok && Object.values(r.contracts).every((c) => c.bytes > 0);
    mnLine.classList.toggle("up", !!live);
    mnLine.textContent = live ? "Live on Robinhood Chain. Both contracts have code on chain." : r?.ok ? "Warning: an address has no code on chain right now." : "Could not read the chain right now. The addresses below are from the deploy record.";
  };
  $("[data-mn-recheck]")?.addEventListener("click", readCode);
  if (mnLine) readCode();
  check();

  for (const tr of $$("[data-files] tr")) {
    const have = !!d.manifest[tr.dataset.file];
    const cell = tr.lastElementChild;
    cell.textContent = "";
    if (have) { const a = document.createElement("a"); a.href = tr.dataset.href; a.textContent = "open"; cell.append(a); }
    else { cell.textContent = "not yet"; mark(tr, true, "file pending"); }
  }

  const run = d.run;
  const rows = $("[data-contracts]").rows;
  if (!d.fixture.forkRun) {
    if (run.factory) rows[0].cells[1].textContent = `${run.factory} (on the fork run only)`;
    if (run.account) rows[1].cells[1].textContent = `${run.account} (on the fork run only)`;
    $("[data-run-line]").textContent = `${run.txs.length} steps on a fork of chain ${run.chainId}${run.at ? ", " + new Date(run.at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""}. ${run.txs.filter((t) => t.refused).length} refused on purpose.`;
  } else {
    mark($("[data-contracts]"), true, "fork-run.json pending");
    $("[data-run-line]").textContent = "No fork run on this server yet.";
    mark($("[data-run-rows]"), true, "fork-run.json pending");
  }
  $("[data-run-rows]").replaceChildren(...run.txs.map((t) => {
    const tr = document.createElement("tr");
    const th = document.createElement("th"); th.scope = "row"; th.textContent = t.label;
    if (d.fixture.forkRun) tr.append(th, td("not run"), td("not run"));
    else {
      const res = td(t.refused ? "refused " + t.reason : "accepted " + short(t.hash), t.refused ? "no" : "pass");
      if (t.hash) res.title = t.hash;
      tr.append(th, res, td(t.gas ? fmt(t.gas) : "none"));
    }
    return tr;
  }));
}
main();
