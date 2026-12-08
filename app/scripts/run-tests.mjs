// Runs every test of the app and writes the literal output to app/test-output.txt:
//   1. node: logic, vault, signer, config audit   2. cargo test (Rust tree + vault)   3. browser CSP test (Edge)
//   4. the REAL built exe over CDP (skipped with a loud line if it is not built)
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("..", import.meta.url));
const cargo = join(homedir(), ".cargo", "bin", "cargo.exe");
const stamp = new Date().toISOString();
let log = `Sign Once app tests, ${stamp}\nnode ${process.version}\n`;
const summary = [];

function run(title, cmd, args, cwd = app) {
  log += `\n${"=".repeat(78)}\n${title}\n$ ${cmd.split(/[\\/]/).pop()} ${args.join(" ")}\n${"=".repeat(78)}\n`;
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")};${process.env.PATH}` } });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  log += out;
  const pass = Number(/ℹ pass (\d+)/.exec(out)?.[1] ?? /test result: ok\. (\d+) passed/.exec(out)?.[1] ?? 0);
  const fail = Number(/ℹ fail (\d+)/.exec(out)?.[1] ?? /(\d+) failed/.exec(out)?.[1] ?? 0);
  const skipped = Number(/ℹ skipped (\d+)/.exec(out)?.[1] ?? 0);
  summary.push({ title, pass, fail, skipped, status: r.status });
  return r.status;
}

run("1. node: pure logic, vault, signer, config audit", process.execPath, ["--test", "test/logic.test.mjs", "test/signer.test.mjs", "test/config-audit.test.mjs"]);
run("2. cargo test: native key tree (SDK vector) + vault files", cargo, ["test", "--locked", "--release", "-p", "sign-once-core"], join(app, "src-tauri"));
run("3. browser: same CSP header, external fetch/WebSocket/XHR blocked (Edge)", process.execPath, ["--test", "test/browser-csp.test.mjs"]);
run("4. the real built app over CDP", process.execPath, ["--test", "test/real-app.test.mjs"]);

const total = summary.reduce((a, s) => ({ pass: a.pass + s.pass, fail: a.fail + s.fail, skipped: a.skipped + s.skipped }), { pass: 0, fail: 0, skipped: 0 });
log += `\n${"=".repeat(78)}\nSUMMARY\n${"=".repeat(78)}\n`;
for (const s of summary) log += `${s.status === 0 ? "PASS" : "FAIL"}  ${String(s.pass).padStart(3)} passed ${String(s.fail).padStart(2)} failed ${String(s.skipped).padStart(2)} skipped  ${s.title}\n`;
log += `TOTAL ${total.pass} passed, ${total.fail} failed, ${total.skipped} skipped\n`;
writeFileSync(join(app, "test-output.txt"), log.replace(/\r\n/g, "\n"));
console.log(log.split("SUMMARY")[1]);
process.exitCode = total.fail || summary.some((s) => s.status !== 0) ? 1 : 0;
