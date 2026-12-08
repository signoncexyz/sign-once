// A small W3C WebDriver client (no dependency): talks to tauri-driver, which starts msedgedriver, which starts the app's WebView2.
import { writeFileSync } from "node:fs";

export class Driver {
  constructor(base = "http://127.0.0.1:4444") { this.base = base; this.sid = null; }

  async raw(method, path, body) {
    const r = await fetch(this.base + path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { j = { value: { error: "bad json", message: text } }; }
    if (!r.ok || j.value?.error) throw new Error(`webdriver ${method} ${path}: ${j.value?.error} ${String(j.value?.message ?? "").replace(/\s+/g, " ").slice(0, 500)}`);
    return j.value;
  }

  async start(application) {
    const v = await this.raw("POST", "/session", { capabilities: { alwaysMatch: { browserName: "wry", "tauri:options": { application } } } });
    this.sid = v.sessionId;
    return v;
  }
  cmd(method, path, body) { return this.raw(method, `/session/${this.sid}${path}`, body); }
  async quit() { if (this.sid) { try { await this.cmd("DELETE", ""); } catch { /* the app is already gone */ } this.sid = null; } }

  async find(css) { const v = await this.cmd("POST", "/element", { using: "css selector", value: css }); return Object.values(v)[0]; }
  async findAll(css) { const v = await this.cmd("POST", "/elements", { using: "css selector", value: css }); return v.map((e) => Object.values(e)[0]); }
  async exists(css) { return (await this.findAll(css)).length > 0; }

  /** Wait until a selector is present AND displayed. */
  async wait(css, ms = 20000) {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < ms) {
      try { const id = await this.find(css); if (await this.cmd("GET", `/element/${id}/displayed`)) return id; } catch (e) { last = e; }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`timed out waiting for ${css}${last ? " (" + last.message + ")" : ""}`);
  }
  async waitGone(css, ms = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (!(await this.exists(css))) return; await new Promise((r) => setTimeout(r, 150)); }
    throw new Error(`still there: ${css}`);
  }
  async click(css) { const id = await this.wait(css); await this.cmd("POST", `/element/${id}/click`, {}); }
  async text(css) { const id = await this.wait(css); return this.cmd("GET", `/element/${id}/text`); }
  async value(css) { const id = await this.find(css); return this.cmd("GET", `/element/${id}/property/value`); }
  async attr(css, name) { const id = await this.find(css); return this.cmd("GET", `/element/${id}/attribute/${name}`); }
  async enabled(css) { const id = await this.find(css); return this.cmd("GET", `/element/${id}/enabled`); }
  async type(css, text) { const id = await this.wait(css); await this.cmd("POST", `/element/${id}/clear`, {}); await this.cmd("POST", `/element/${id}/value`, { text }); }
  async typeInto(id, text) { await this.cmd("POST", `/element/${id}/clear`, {}); await this.cmd("POST", `/element/${id}/value`, { text }); }
  run(script, ...args) { return this.cmd("POST", "/execute/sync", { script, args }); }
  runAsync(script, ...args) { return this.cmd("POST", "/execute/async", { script, args }); }
  /** Hold a key for ms milliseconds, like a person holding the button. */
  async hold(key, ms) {
    await this.cmd("POST", "/actions", { actions: [{ type: "key", id: "kbd", actions: [{ type: "keyDown", value: key }, { type: "pause", duration: ms }, { type: "keyUp", value: key }] }] });
    await this.cmd("DELETE", "/actions");
  }
  async press(key) { await this.cmd("POST", "/actions", { actions: [{ type: "key", id: "kbd", actions: [{ type: "keyDown", value: key }, { type: "keyUp", value: key }] }] }); await this.cmd("DELETE", "/actions"); }
  async screenshot(file) { const b64 = await this.cmd("GET", "/screenshot"); writeFileSync(file, Buffer.from(b64, "base64")); }
  async size() { return this.run("return [innerWidth, innerHeight, isSecureContext, location.origin]"); }
}
