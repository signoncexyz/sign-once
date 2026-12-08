#!/usr/bin/env node
import { main } from "../src/main.mjs";
import { CliError } from "../src/chain.mjs";

main(process.argv.slice(2)).catch((e) => {
  if (e instanceof CliError) console.error("once: " + e.message);
  else console.error("once: " + (e?.shortMessage || e?.message || e));
  process.exitCode = process.exitCode || 1;
});
