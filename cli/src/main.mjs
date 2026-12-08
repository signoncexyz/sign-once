// once: the online companion to the offline Sign Once app. It reads the chain, shows the QR the signer scans, and relays
// what the signer produced. It never sees a seed, a key tree or a one-time key.
import { CliError } from "./chain.mjs";
import { status, nonce, relay, create, predict } from "./commands.mjs";
import { agent } from "./agent.mjs";
import { watch } from "./watch.mjs";

export const VERSION = "0.1.0";
const BOOL = new Set(["version", "fork", "json", "dry-run", "yes-real", "animate", "once", "verbose", "help"]);

export function parse(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) opts[k] = v;
      else if (BOOL.has(k)) opts[k] = true;
      else opts[k] = argv[++i];
    } else args.push(a);
  }
  return { cmd: args.shift(), args, opts };
}

const HELP = `once ${VERSION}  the online side of Sign Once (the offline app does the signing)

  once status <account>                    keys left, nonce, guardians, recovery state
  once nonce <account> [--send <to>:<eth>] [--token SYM:<to>:<amount>] [--action file.json] [--out file] [--svg file.svg] [--animate]
                                           show the request QR the offline app scans (next key + nonce)
  once relay <signed.json | frames.txt | signed.bin | ->  [--dry-run]
                                           verify a signed bundle offline, check the contract would accept it, submit it
  once agent <account> --key <agent key> --payee <address> [--token USDG] [--price 20] [--count 3]
                                           x402 demo: pay a local 402 endpoint from an allowance; the contract refuses past the cap
  once watch <account> [--interval 30] [--on-alert signed.json] [--once]
                                           alert when a guardian recovery starts; optionally relay a pre-signed response
  once create <root> <pubSeed> --factory <address>
  once predict <root> <pubSeed> --factory <address>

  common: --fork (local anvil fork on :8590)  --rpc <url>  --json  --key <relayer key> (or ONCE_RELAYER_KEY)
  Sending to a network that is not a local fork needs --yes-real. Factory addresses come from config/networks.json (the Robinhood Chain entry is empty until launch).`;

const COMMANDS = { status, nonce, relay, create, predict, agent, watch };

export async function main(argv, out = console.log) {
  const { cmd, args, opts } = parse(argv);
  if (opts.version || cmd === "version") return out(VERSION);
  if (!cmd || cmd === "help" || opts.help) return out(HELP);
  const fn = COMMANDS[cmd];
  if (!fn) throw new CliError(`unknown command "${cmd}"\n\n${HELP}`);
  return fn(args, opts, out);
}
