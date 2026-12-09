# Sign Once

A post-quantum smart account for Robinhood Chain. Every key dies after one signature.

Each transaction is signed with a WOTS+ one-time key from a Merkle key tree, on an offline desktop app.
The contract checks the signature, retires that key and moves to the next one. The app decodes the calldata
before you sign, and unknown calls show a red warning.

Site: https://signonce.xyz

## Deployed (Robinhood Chain mainnet, chain id 4663)

| Contract | Address |
|---|---|
| OnceFactory | [`0x5Af7a1510cFf3dd8683054F5049740D828A7f3A3`](https://robinhoodchain.blockscout.com/address/0x5Af7a1510cFf3dd8683054F5049740D828A7f3A3) |
| OnceAccount (implementation) | [`0x16218a241951F12242f6Ad8D8b823CcdDd6Feb00`](https://robinhoodchain.blockscout.com/address/0x16218a241951F12242f6Ad8D8b823CcdDd6Feb00) |

Deploy tx [`0xe112d9b9…0cbb`](https://robinhoodchain.blockscout.com/tx/0xe112d9b9848d9953415ec43fbdc9796021dccc6c6732f0c49ccb91803b550cbb),
block 133839413, built with solc 0.8.28 (optimizer 10000 runs, evm cancun) from `contracts/`. No owner, no admin, no upgrade
path. No external audit yet. Values also in `data/mainnet.json` and `config/networks.json`.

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
