// Home page below the hero: working examples, data binding, the QR frames and the closing "hold to retire".
import { loadData, mark, fmt, short, FLAGS, TARGET_GAS } from "./data.js";
import { octagonRing } from "./lib/octagon.js";
import { bindDownloads } from "./lib/downloads.js";
import { bindStepper } from "./lib/stepper.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const whenVisible = (el, cb, margin = "300px") => {
  const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { io.disconnect(); cb(); } }, { rootMargin: margin });
  io.observe(el);
};

// ---------------------------------------------------------------- offline signer example
{
  const btn = $("[data-sign]"), out = $("[data-sign-out]"), qr = $("[data-sign-qr]"), keyEl = $("[data-sign-key]");
  let key = 312, signed = false, stop = null;
  const idle = out.textContent;
  btn.addEventListener("click", async () => {
    if (!signed) {
      signed = true;
      out.textContent = `Signed. Key ${key} is spent: the app will not sign with it again.`;
      btn.textContent = "Next action";
      qr.classList.add("on");
      $("[data-qr-title]").textContent = "Signature out, demo bytes.";
      $("[data-qr-sub]").textContent = "The online computer scans these frames and relays the action. The key never crosses.";
      const { animateQr } = await import("/vendor/qr.js");
      stop = animateQr($("canvas", qr), null, { bytes: 2464, chunk: 154 });
    } else {
      signed = false; key++; stop?.(); qr.classList.remove("on");
      const c = $("canvas", qr); c.getContext("2d").clearRect(0, 0, c.width, c.height);
      $("[data-qr-title]").textContent = "Nothing has left this screen.";
      $("[data-qr-sub]").textContent = "After you sign, the signature crosses to the online computer as QR frames or a file.";
      out.textContent = idle;
      btn.textContent = `Sign with key ${key}`;
      keyEl.textContent = `${key} of 1,024`;
    }
  });
}

// ---------------------------------------------------------------- allowance example
{
  const box = $("[data-allow]"), used = $("[data-used]"), bar = $("[data-bar]"), verdict = $("[data-verdict]");
  const CAP = 25;
  let spent = 18, revoked = false;
  const draw = (msg, no) => {
    used.textContent = spent;
    bar.style.setProperty("--v", spent / CAP);
    verdict.textContent = msg;
    verdict.classList.toggle("no", !!no);
    box.classList.toggle("revoked", revoked);
    $("[data-revoke]").textContent = revoked ? "Start over" : "Revoke";
  };
  $$("[data-pay]", box).forEach((b) => b.addEventListener("click", () => {
    const n = +b.dataset.pay;
    if (revoked) return draw(`Refused: the allowance is revoked.`, true);
    if (spent + n > CAP) return draw(`Refused: ${spent} + ${n} passes the daily cap of ${CAP}.`, true);
    spent += n;
    draw(`Paid ${n} USDG to a listed payee. ${CAP - spent} left today.`);
  }));
  $("[data-revoke]").addEventListener("click", () => {
    if (revoked) { revoked = false; spent = 18; return draw("Ends 7 Jan 2027. Two listed payees."); }
    revoked = true;
    draw("Revoked with one signature. The agent key now moves nothing.", true);
  });
}

// ---------------------------------------------------------------- guardians example
{
  const people = $$(".g"), day = $("#gday"), state = $("[data-g-state]"), cancel = $("[data-g-cancel]");
  let cancelled = false;
  const draw = () => {
    const n = people.filter((p) => p.getAttribute("aria-pressed") === "true").length;
    people.forEach((p) => { $("span", p).textContent = p.getAttribute("aria-pressed") === "true" ? "approved" : "press to approve"; });
    const pending = n >= 2 && !cancelled;
    day.disabled = !pending;
    if (!pending) day.value = 0;
    day.style.setProperty("--p", (day.value / 7) * 100 + "%");
    cancel.disabled = !pending && !cancelled;
    cancel.textContent = cancelled ? "Start over" : "Cancel with one key";
    const d = +day.value;
    state.textContent = cancelled ? "Cancelled by the owner. One key spent, nothing changed."
      : !pending ? `${n} of 2 approvals. Nothing is pending.`
      : d < 7 ? `Recovery pending, day ${d} of 7. Finishing now would be refused. Drag the days.`
      : "Day 7: the recovery can finish and set a new root.";
  };
  people.forEach((p) => p.addEventListener("click", () => {
    if (cancelled) return;
    p.setAttribute("aria-pressed", p.getAttribute("aria-pressed") === "true" ? "false" : "true");
    draw();
  }));
  day.addEventListener("input", draw);
  cancel.addEventListener("click", () => {
    if (cancelled) { cancelled = false; people.forEach((p) => p.setAttribute("aria-pressed", "false")); }
    else cancelled = true;
    draw();
  });
}

// ---------------------------------------------------------------- tabs (arrow keys, home, end) + nav anchors
{
  const tabs = $$('[role="tab"]', $("#t-acc").parentElement); // this tablist only: the download stepper has its own
  const select = (tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(tabs[(j + tabs.length) % tabs.length], true);
    });
  });
}

// ---------------------------------------------------------------- the quantum switch
{
  const sw = $("[data-quantum]"), box = $("[data-threat]");
  sw.addEventListener("click", () => {
    const on = sw.getAttribute("aria-checked") !== "true";
    sw.setAttribute("aria-checked", on);
    box.classList.toggle("on", on);
    $("[data-a-key]").textContent = on ? "taken" : "live";
    $("[data-a-note]").textContent = on ? "private key derived from it" : "public key already on chain";
    $("[data-a-out]").textContent = on ? "The attacker signs as you. Everything behind this key can leave." : "Funds sit behind a key that never changes.";
    $("[data-b-out]").textContent = on ? "It can derive spent keys only, and the contract refuses every one of them." : "Only the root of the tree is public before a key is used.";
  });
}

// ---------------------------------------------------------------- download: animated QR, platform, files
{
  const canvas = $("[data-qr]"), label = $("[data-qr-frame]");
  whenVisible(canvas, async () => {
    const { animateQr } = await import("/vendor/qr.js");
    animateQr(canvas, label, { bytes: 2464, chunk: 154 });
  });
  bindDownloads($("#download"));
  bindStepper($("[data-stepper]"));
}

// ---------------------------------------------------------------- holder relay preview
{
  const box = $("[data-relay]");
  $$("[data-mode]", box).forEach((b) => b.addEventListener("click", () => {
    const holder = b.dataset.mode === "holder";
    $$("[data-mode]", box).forEach((x) => x.setAttribute("aria-pressed", x === b));
    box.classList.toggle("holder", holder);
    $("[data-relayer]").textContent = holder ? "The relay sends it" : "You send it";
    $("[data-relayer-sub]").textContent = holder ? "if your account holds the minimum" : "or anyone you like";
    $("[data-payer]").textContent = holder ? "the Sign Once relay, not you" : "whoever relays: usually you";
    $("[data-relay-note]").textContent = holder ? "A preview of how it will work. Holder relay is off today." : "Holder relay is off. The token and its minimum are announced at launch.";
  }));
}

// ---------------------------------------------------------------- everything that comes from data.js
const bind = async () => {
  const d = await loadData();

  // release pill: "free download" only when a Windows file really answers
  const rel = $("[data-release]");
  const win = d.downloads.files.some((f) => f.os === "win");
  rel.textContent = `Sign Once ${d.downloads.version || "0.1.0"}, ${win ? "free download" : "installer in build"}`;
  mark(rel, !win, "installer pending");
  if (FLAGS.repoPublic) $("[data-repo]").innerHTML = 'Read them at <a href="https://github.com/signoncexyz/sign-once">github.com/signoncexyz/sign-once</a>.';

  // evidence links
  const ev = { run: [d.manifest.forkRun, "/data/fork-run.json"], forge: [d.manifest.testForge, "/docs/test-output-forge.txt"], npm: [d.manifest.testNpm, "/docs/test-output-npm.txt"], gas: [d.manifest.gas, "/docs/gas.md"] };
  for (const a of $$("[data-ev]")) {
    const [real, href] = ev[a.dataset.ev];
    if (real) a.href = href; else { mark(a, true, "evidence file pending"); $("[data-ev-state]").hidden = false; }
  }

  // fork run ledger
  const body = $("[data-ledger]");
  // the home page shows one line per thing that was proven; /status lists every step
  const SHOW = /^(create-0|execute_eth-0|execute_stock-1|batch_3-2|grant_allowance-3|agent-pay-|revoke_allowance-4|set_guardians-5|cancel_recovery-6|rotate_root-0)/;
  const rows = d.run.txs.filter((t) => SHOW.test(t.id) || /OverDailyCap|AllowanceInactive|BadSignature/.test(t.reason) && !/else/.test(t.label));
  body.replaceChildren(...rows.map((t) => {
    const tr = document.createElement("tr");
    if (t.refused) tr.className = "no";
    const cells = [
      [t.label],
      [t.refused ? `refused: ${t.reason}` : "accepted"],
      [t.gas ? fmt(t.gas) : "", "num"],
      [t.hash ? short(t.hash) : "checked by call, not sent", t.hash ? "mono" : "pend"],
    ];
    for (const [text, cls] of cells) {
      const td = document.createElement("td");
      td.textContent = text; if (cls) td.className = cls;
      if (t.hash && text === short(t.hash)) td.title = t.hash;
      tr.appendChild(td);
    }
    return tr;
  }));
  mark(body, d.fixture.forkRun, "fork-run.json pending");
  if (d.fixture.forkRun) {
    $("[data-run-meta]").textContent = "not run on this copy yet";
    $("[data-run-note]").textContent = "Hashes and gas appear here when data/fork-run.json exists.";
    body.innerHTML = '<tr><td colspan="4">No fork run on this server.</td></tr>';
  } else {
    $("[data-run-meta]").textContent = `local anvil fork of chain ${d.run.chainId}${d.run.forkBlock ? ", from block " + fmt(d.run.forkBlock) : ""}${d.run.at ? ", " + new Date(d.run.at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""}`;
  }

  // gas bars, one scale
  const keys = ["execute", "erc20", "batch", "rotate"];
  const max = Math.max(400000, ...keys.map((k) => d.gas[k] || 0)) * 1.04;
  let measured = 0;
  for (const k of keys) {
    const bar = $(`[data-gbar="${k}"]`), num = $(`[data-gnum="${k}"]`), v = d.fixture.gas ? null : d.gas[k];
    bar.style.setProperty("--t", (TARGET_GAS / max) * 100 + "%");
    bar.style.setProperty("--w", v ? (v / max) * 100 + "%" : "0%");
    num.textContent = v ? fmt(v) : "pending";
    mark(num, !v, "docs/gas.md pending");
    if (v) measured++;
  }
  $("[data-gas-note]").textContent = measured
    ? "Gas used by the mined transactions of the fork run (docs/gas.md). The upright mark is the 300,000 design target."
    : "Design target about 300,000 gas per action, the upright mark. Measured numbers land here from our Foundry tests.";
};
bind();

// ---------------------------------------------------------------- closing: hold to retire
{
  const stage = $("[data-last-stage]"), btn = $("[data-hold]"), state = $("[data-hold-state]");
  let ring = null, count = 0, phase = 0, holding = false, raf = 0, last = 0;
  const label = $("span", btn);
  const render = () => {
    ring?.set(count, phase);
    btn.style.setProperty("--h", phase);
  };
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    // past the burn the key is spent: the story finishes even if you let go
    const committed = phase > 0.45;
    phase += (holding || committed ? dt / 2.2 : -dt / 0.5);
    if (phase >= 1) {
      count++; phase = 0; holding = false;
      state.textContent = `${count} ${count === 1 ? "key" : "keys"} retired on this page. A spent key never comes back.`;
      label.textContent = "Hold to retire another";
      render(); raf = 0;
      return;
    }
    if (phase <= 0 && !holding) { phase = 0; render(); raf = 0; label.textContent = "Hold to retire a key"; return; }
    label.textContent = phase > 0.45 ? "Spent. Next key coming" : holding ? "Signing, keep holding" : "Not spent";
    render();
    raf = requestAnimationFrame(loop);
  };
  const start = () => { holding = true; if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } ring?.wake?.(); };
  const end = () => { holding = false; };
  btn.addEventListener("pointerdown", (e) => { btn.setPointerCapture?.(e.pointerId); start(); });
  btn.addEventListener("pointerup", end);
  btn.addEventListener("pointercancel", end);
  btn.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } });
  btn.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") end(); });
  btn.addEventListener("blur", end);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());

  whenVisible(stage, async () => {
    const gl = !reduced && matchMedia("(pointer: fine)").matches && innerWidth > 900 && (navigator.hardwareConcurrency || 8) > 4 && !navigator.connection?.saveData;
    if (gl) {
      try {
        const { createRing } = await import("/vendor/ring.js");
        ring = createRing(stage, { place: (w, h) => ({ cx: w / 2, cy: h * 0.52, d: Math.min(w * 0.66, h * 0.7) }) });
        return;
      } catch (e) { console.warn("ring unavailable, drawing it flat:", e.message); }
    }
    const flat = octagonRing();
    stage.appendChild(flat.svg);
    ring = flat;
  }, "200px");
}
