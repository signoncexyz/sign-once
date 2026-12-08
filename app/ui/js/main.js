// Boot, routing and the shell (sidebar). Screens are plain functions: render(root, ctx) -> optional cleanup.
import { h, icon, clear, toast } from "./dom.js";
import * as state from "./state.js";
import { session, subscribe } from "./state.js";
import { accountsScreen } from "./screens/accounts.js";
import { signScreen } from "./screens/sign.js";
import { agentsScreen } from "./screens/agents.js";
import { guardiansScreen } from "./screens/guardians.js";
import { settingsScreen } from "./screens/settings.js";
import { helpScreen } from "./screens/help.js";
import { welcomeScreen, unlockScreen } from "./screens/gate.js";
import { createScreen } from "./screens/create.js";
import { restoreScreen } from "./screens/restore.js";

const NAV = [
  { id: "accounts", label: "Accounts", ic: "accounts", screen: accountsScreen },
  { id: "sign", label: "Sign", ic: "sign", screen: signScreen },
  { id: "agents", label: "Agents", ic: "agents", screen: agentsScreen },
  { id: "guardians", label: "Guardians", ic: "guardians", screen: guardiansScreen },
];
const NAV2 = [
  { id: "settings", label: "Settings", ic: "settings", screen: settingsScreen },
  { id: "help", label: "Help", ic: "help", screen: helpScreen },
];
const GATE = { welcome: welcomeScreen, create: createScreen, restore: restoreScreen };

const appEl = document.getElementById("app");
const railEl = document.getElementById("rail");
const mainEl = document.getElementById("main");
const demoBar = document.getElementById("demo-bar");

let cleanup = null;
let current = "";
let flowActive = false; // create/restore keep the screen while the vault gets built

export const ctx = {
  go(route) { if (location.hash !== `#/${route}`) location.hash = `#/${route}`; else render(true); },
  rerender() { render(true); },
  /** Create and restore hold the screen while a tree is built; call with false when they are done. */
  holdFlow(on) { flowActive = on; if (!on) render(true); },
};

const routeFromHash = () => (location.hash.replace(/^#\/?/, "").split("?")[0] || "");

function brand() {
  return h("div", { class: "brand" }, h("img", { class: "brand-mark", src: "img/ring-96.png", width: 30, height: 30, alt: "" }), h("div", { class: "brand-text" }, h("span", { class: "brand-name" }, "Sign Once"), h("span", { class: "brand-ver mono" }, `v${session.flags.version}`)));
}

function drawRail(active) {
  const item = (n) => h("a", { class: `nav-item${n.id === active ? " active" : ""}`, href: `#/${n.id}`, "aria-current": n.id === active ? "page" : null, onClick: (e) => { if (n.id === active) { e.preventDefault(); render(true); } } }, icon(n.ic, 18), h("span", {}, n.label));
  clear(railEl).append(
    brand(),
    h("nav", { class: "nav", "aria-label": "Main" }, NAV.map(item), h("hr", { class: "nav-sep" }), NAV2.map(item)),
    h("div", { class: "rail-foot" },
      h("button", { class: "offline-chip", type: "button", onClick: () => { location.hash = "#/settings?proof"; }, "aria-label": "This app has no network access. Open the offline check." },
        icon("wifi", 16), h("span", {}, h("strong", {}, "Offline by design"), h("small", {}, "Prove it"))),
      h("div", { class: "rail-id" },
        h("div", { class: "rail-seed" }, h("span", { class: "rail-seed-label" }, "Seed"), h("span", { class: "mono rail-fp" }, state.fingerprintOf())),
        h("button", { class: "icon-btn", type: "button", "aria-label": "Lock now", title: "Lock now", onClick: () => state.lock() }, icon("lock", 16)))));
}

function render(force = false) {
  if (flowActive && !force) return;
  const unlocked = session.unlocked;
  let route = routeFromHash();
  let screen, active = "";
  if (!unlocked) {
    appEl.dataset.state = "gate";
    railEl.hidden = true;
    if (session.hasVault) { route = "unlock"; screen = unlockScreen; }
    else { route = GATE[route] ? route : "welcome"; screen = GATE[route]; }
  } else {
    appEl.dataset.state = "app";
    railEl.hidden = false;
    const found = [...NAV, ...NAV2].find((n) => n.id === route) ?? NAV[0];
    route = found.id; screen = found.screen; active = found.id;
    drawRail(active);
  }
  demoBar.hidden = !session.flags.demo;
  if (session.flags.demo) demoBar.textContent = "Demo seed, fork only. Nothing on this screen is real money.";
  if (typeof cleanup === "function") cleanup();
  cleanup = null;
  current = route;
  clear(mainEl);
  mainEl.dataset.route = route;
  mainEl.scrollTop = 0;
  try {
    cleanup = screen(mainEl, ctx) ?? null;
  } catch (e) {
    mainEl.append(h("div", { class: "fatal" }, h("h1", { class: "display" }, "Something broke"), h("p", { class: "lede" }, String(e?.message ?? e))));
  }
}

async function boot() {
  try {
    await state.init();
  } catch (e) {
    mainEl.append(h("div", { class: "fatal" }, h("h1", { class: "display" }, "Could not open the vault"), h("p", { class: "lede" }, String(e?.message ?? e))));
    return;
  }
  state.armIdleLock();
  // Re-render only when the lock state changes. A vault save (every signature) must never rebuild the screen under the user.
  let wasUnlocked = session.unlocked, hadVault = session.hasVault;
  subscribe(() => {
    if (wasUnlocked === session.unlocked && hadVault === session.hasVault) return;
    wasUnlocked = session.unlocked; hadVault = session.hasVault;
    render();
  });
  globalThis.addEventListener("hashchange", () => render());
  render();
  appEl.dataset.ready = "1";
}

globalThis.addEventListener("unhandledrejection", (e) => toast(String(e.reason?.message ?? e.reason), "danger", 6000));
export const currentRoute = () => current;
boot();
