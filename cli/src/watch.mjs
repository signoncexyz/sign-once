// once watch: polls an account and shouts when a guardian recovery starts (or a guardian has approved). With --on-alert it
// submits a PRE-SIGNED bundle (made offline earlier, usually "cancel recovery" or a send to a safe address).
import { CliError, connect } from "./chain.mjs";
import { needAddress, readSigned, relay } from "./commands.mjs";

const when = (t) => new Date(t * 1000).toISOString().replace(".000Z", "Z").replace("T", " ") + " UTC";

export async function watch(args, opts, out) {
  const account = needAddress(args[0]);
  const chain = connect(opts);
  const every = Number(opts.interval || 30) * 1000;
  const bundle = opts["on-alert"] ? readSigned(opts["on-alert"]) : null;
  if (bundle && bundle.request.account.toLowerCase() !== account.toLowerCase()) throw new CliError("the pre-signed bundle is for a different account");
  out(`watching ${account} every ${every / 1000} s on ${chain.url}${bundle ? ` (pre-signed response: ${bundle.request.action.kind}, key ${bundle.leaf})` : ""}`);
  let alerted = "";
  for (let round = 0; ; round++) {
    let s;
    try {
      s = await chain.state(account);
    } catch (e) {
      out(`${new Date().toISOString()} cannot read the account: ${e.message}`);
      if (opts.once) throw e;
    }
    if (s) {
      const sig = `${s.recoveryReadyAt}|${s.recoveryCollecting}|${s.recoveryEpoch}`;
      const line = `${new Date().toISOString()} nonce ${s.nonce}, ${s.leavesLeft} keys left`;
      if (s.recoveryReadyAt || s.recoveryCollecting) {
        if (sig !== alerted) {
          alerted = sig;
          out(`${line}\n!! ALERT: ${s.recoveryReadyAt ? `guardian recovery STARTED, it can finish at ${when(s.recoveryReadyAt)}` : "a guardian approved a recovery, waiting for the second one"}`);
          process.exitCode = 3;
          if (bundle) {
            if (bundle.request.nonce !== s.nonce) out(`!! the pre-signed bundle is for nonce ${bundle.request.nonce}, the account is at ${s.nonce}: it can no longer be used. Sign a new one offline.`);
            else await relay([opts["on-alert"]], opts, out);
          } else out("   Cancel it by signing any action offline and relaying it (a plain send works).");
        }
      } else {
        if (alerted) out(`${line}\n   recovery is no longer pending`);
        else if (opts.verbose || round === 0) out(`${line}, no recovery pending`);
        alerted = "";
      }
    }
    if (opts.once) return s;
    await new Promise((t) => setTimeout(t, every));
  }
}
