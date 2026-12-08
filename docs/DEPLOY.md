# Deploying Sign Once to Robinhood Chain (owner only)

Nothing in this repository has been deployed to mainnet. This page is the exact procedure for the day you decide to.
Everything below was dry-run against the local fork (`npm run fork`, anvil on :8590, chain id 4663); no real transaction was sent.

## What gets deployed

One transaction: `OnceFactory`. Its constructor creates the `OnceAccount` implementation (accounts are minimal clones of it).
There is no owner, no admin key, no upgrade path and no fee switch. After this, nobody (including you) can change the contracts.

## Cost

| | |
|---|---|
| Gas used on the fork run (real deployment receipt) | **3,466,132** (`config/fork.json`, `gasUsed`) |
| Gas price on mainnet when this was measured (`eth_gasPrice`, 2026-12-08) | 0.02 gwei (20,036,000 wei) |
| Execution cost at that price | 3,466,132 x 0.02 gwei = **about 0.00007 ETH** |
| `forge script` simulation, with its safety margin | 4,505,971 gas, "estimated amount required" 0.0045 ETH at an assumed 1 gwei |
| Recommended balance on the deployer address | **0.005 ETH** (covers the 1 gwei worst case and the Ethereum data-posting part of the fee, which anvil cannot model) |

The unused balance stays in your wallet.

## Before you start

1. A fresh deployer address that holds only the ETH for this deployment. Use a Foundry keystore, a Ledger or a Trezor. Never paste a private key into a command line or a file in this folder.
   `cast wallet import sign-once-deployer --interactive`  (asks for the key, stores it encrypted)
2. `forge test` is green (`cd contracts && forge test`) and `git`/folder is exactly what you reviewed. The build is deterministic: same sources, same bytecode.
3. Dry run against the fork (sends nothing) to see the addresses and gas:
   ```
   cd contracts
   forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8590 --sender <deployer address>
   ```
   The script refuses to run on any chain whose id is not 4663.

## The command

```
cd contracts
forge script script/Deploy.s.sol \
  --rpc-url https://rpc.mainnet.chain.robinhood.com \
  --account sign-once-deployer --sender <deployer address> \
  --broadcast
```

It prints two addresses:

```
OnceFactory       0x...
OnceAccount impl  0x...
```

Check both on the block explorer, then verify the source there (`forge verify-contract <address> src/OnceFactory.sol:OnceFactory --chain 4663`, with the explorer's verifier URL and key).

## Make the client live (one file)

Open `config/networks.json`, find the entry with `"id": "robinhood"` and fill in the two addresses:

```json
{ "id": "robinhood", "name": "Robinhood Chain", "chainId": 4663, "test": false,
  "rpc": "https://rpc.mainnet.chain.robinhood.com",
  "factory": "0x<OnceFactory>", "implementation": "0x<OnceAccount impl>" }
```

Then:

```
npm run build:cli                 # the CLI reads the file when it is bundled
(cd app && npx tauri build)       # the offline app copies the file into itself at build time
node app/scripts/package-dist.mjs # new installers + SHA256SUMS + manifest.json in web/dl
```

Publish the new installers and checksums. Until you do this, and while those two fields are empty, the app shows
**"Robinhood Chain: not live yet"** and only the local fork network works; `once` says the same and refuses to guess a factory.

## After deploying

- Do a first real test with a small amount: create an account, fund it with a few dollars, sign one send, relay it.
- Never use the public demo seed or any fork seed on mainnet (the fork reuses chain id 4663 on purpose, so the same seed would give the same addresses).
- The first mainnet relay needs `--yes-real` on the CLI. That flag is the last guard against a mistake.
- There is no external audit yet. Read `docs/SPEC.md` section 6 (known limits) before putting real money in.
