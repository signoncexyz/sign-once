# Sign Once

A post-quantum smart account for Robinhood Chain. Every key dies after one signature.

Each transaction is signed with a WOTS+ one-time key from a Merkle key tree, on an offline desktop app.
The contract checks the signature, retires that key and moves to the next one. The app decodes the calldata
before you sign, and unknown calls show a red warning.

Site: https://signonce.xyz

## Layout

| Path | What |
|------|------|
| `contracts/` | Foundry contracts (account, factory, WOTS+ tree verifier) + tests |
| `sdk/` | JS SDK (key tree, signing, account calls) |
| `cli/` | `once` command line tool |
| `app/` | Offline desktop app (Tauri: `src-tauri/` Rust, `ui/` front end) |
| `site/` | Website source (`web/src`) and local server |
| `docs/` | Spec, guide, gas table, deploy notes |

## Run

```bash
npm ci
cd contracts && forge install foundry-rs/forge-std --no-git && forge test && cd ..
npm test
cd app/src-tauri && cargo tauri build   # desktop app
```

Installers are attached to GitHub Releases with SHA256 sums.

## License

MIT
