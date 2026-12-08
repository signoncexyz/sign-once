// The "making your keys" step shared by Create, Restore and rotation: a real progress bar fed by the tree build.
import { h, icon } from "../dom.js";
import { btn } from "../kit.js";

export function buildStep({ title, lede, run, doneLabel, onDone }) {
  const bar = h("div", { class: "build-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "1024", "aria-valuenow": "0", "aria-label": "Keys made" }, h("i", {}));
  const fill = bar.firstChild;
  const count = h("span", { class: "mono build-count" }, "0 / 1,024");
  const status = h("p", { class: "build-status", "aria-live": "polite" }, "Starting...");
  const action = h("div", { class: "gate-actions" });
  const t0 = performance.now();
  const set = (p) => {
    const n = Math.round(p * 1024);
    fill.style.setProperty("transform", `scaleX(${p})`);
    bar.setAttribute("aria-valuenow", String(n));
    count.textContent = `${n.toLocaleString("en-US")} / 1,024`;
  };
  run(set).then((engine) => {
    set(1);
    const s = ((performance.now() - t0) / 1000).toFixed(1);
    status.textContent = `Done in ${s} s (${engine === "native" ? "native build" : "JavaScript fallback"}). Tree root stored in your vault.`;
    status.classList.add("ok");
    action.append(btn({ label: doneLabel, variant: "primary", size: "lg", id: "build-done", ic: "arrow", onClick: onDone }));
    action.querySelector("button")?.focus();
  }).catch((e) => {
    status.textContent = `Could not finish: ${e.message}`;
    status.classList.add("bad");
    action.append(btn({ label: "Go back", variant: "ghost", size: "lg", onClick: () => location.reload() }));
  });
  return h("div", {},
    h("h1", { class: "display" }, ...title),
    h("p", { class: "lede" }, lede),
    h("div", { class: "build" }, h("div", { class: "build-top" }, icon("key", 16), count), bar, status),
    action);
}
