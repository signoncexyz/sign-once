# once-vault

The online companion of **Sign Once**, a post-quantum smart account for Robinhood Chain (4663). The desktop app makes and
guards the keys offline; this CLI reads the chain, shows the request QR the app scans, and relays what the app signed. It
never sees a seed, a key tree or a one-time key. Not on npm yet: build it from this repository (`node scripts/build-cli.mjs`).

```
once status <account>                      keys left, nonce, guardians, recovery state
once nonce  <account> [--send <to>:<eth>]  show the request QR (next key + nonce) for the offline app
once relay  <signed.json|frames.txt|->     verify a signed bundle offline, check the contract accepts it, submit it
once agent  <account> --key K --payee P    x402 demo: an agent pays a 402 endpoint from its allowance
once watch  <account> [--on-alert file]    alert when a guardian recovery starts, optionally relay a pre-signed cancel
once create <root> <pubSeed> --factory F   create the account at its predicted CREATE2 address
```

`--fork` talks to the local anvil fork (`npm run fork`, port 8590). Any other network needs `--yes-real` to send.
Anyone can relay: the relayer (`--key` / `ONCE_RELAYER_KEY`) only pays gas and gets nothing else. MIT.
