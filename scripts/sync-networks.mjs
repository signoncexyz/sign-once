// Keeps the "fork" entry of config/networks.json equal to config/fork.json (written by `npm run fork`).
// The "robinhood" entry is NEVER touched here: the owner sets its two addresses by hand after deploying (see DEPLOY.md).
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const file = root + "config/networks.json";
const nets = JSON.parse(fs.readFileSync(file, "utf8"));
const fork = JSON.parse(fs.readFileSync(root + "config/fork.json", "utf8"));
const entry = nets.networks.find((n) => n.id === "fork");
const next = { ...entry, factory: fork.OnceFactory.address, implementation: fork.implementation, rpc: fork.rpc };
if (JSON.stringify(entry) !== JSON.stringify(next)) {
  nets.networks = nets.networks.map((n) => (n.id === "fork" ? next : n));
  fs.writeFileSync(file, JSON.stringify(nets, null, 2) + "\n");
  console.log("sync-networks: fork entry updated");
} else console.log("sync-networks: fork entry already current");
