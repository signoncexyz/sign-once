# Gas per action

Two measurements, both reproducible. Gas is EVM execution gas on a local anvil fork of Robinhood Chain (chain id 4663).
Robinhood Chain is an Arbitrum-based chain: its fee also includes a charge for posting calldata to Ethereum, which anvil does not model, so read these as EVM gas, not as a fee quote.

- **forge** (`contracts/test/Gas.t.sol`, one test per action, cold account and cold storage): what a transaction doing this uses, including the 21,000 base cost and the calldata (Foundry charges a top-level call the intrinsic cost).
- **fork run** (`scripts/fork-run.mjs`, labelled "fork run" on the site): `gasUsed` of the real mined receipt (tx hashes in `data/fork-run.json`) and, from a call trace, the gas of the contract's own execution without the base and calldata part.

| action | fork run: tx gasUsed | fork run: contract execution only | forge: tx gasUsed | calldata bytes |
|---|---:|---:|---:|---:|
| execute: send ETH | 287,364 | 225,269 | 289,416 | 2,692 |
| execute: ERC-20 transfer (mock token) | n/a | n/a | 275,497 | 2,788 |
| execute: transfer a Robinhood stock token (TSLA) | 261,448 | 198,635 | n/a | 2,788 |
| batch of 3 calls, one signature | 314,907 | 248,969 | 358,024 | 3,204 |
| rotate to a fresh tree of 1,024 keys | 240,157 | 178,099 | 239,896 | 2,596 |
| set 3 guardians | 275,735 | 213,567 | 325,676 | 2,628 |
| grant an agent allowance (1 payee) | 280,582 | 217,733 | 313,957 | 2,756 |
| revoke an allowance | 201,806 | 140,036 | 232,151 | 2,596 |
| cancel a guardian recovery | 210,136 | 158,667 | 239,010 | 2,532 |
| agent pays (ordinary key, no one-time signature) | 93,119 | n/a | 82,744 | 100 |
| create the account (factory, once) | 203,573 | n/a | 189,400 | 68 |

## Reading the numbers

- A single `execute` (send ETH) uses **287,364** gas as a whole transaction on the fork (289,416 in the cold-account forge test); the contract's own execution is 225,269 of that, the rest is the 21,000 base cost and about 2.7 KB of calldata. The target was about 300k per action; every owner action lands between about 215k and 330k.
- Most of it is the signature check: 67 hash chains walked to their end (on average about half of 15 steps each, two keccak256 per step), then 10 Merkle hashes.
- About 2.7 KB of calldata (the 67-element signature plus the 10-hash path) is paid for on every owner action. That is the price of a post-quantum signature; the agent path (`agentPay`) is a normal transaction and costs about 70k to 90k.
- A batch of 3 costs far less than 3 separate executes: one signature authorises all calls.
- The cost moves by roughly +/-30k from one signature to the next: the verifier walks each of the 67 chains from the digit the message reveals to the end, so a digest with small digits costs more than one with large digits.
- Warm-account numbers (a second action in the same block) are lower; the table is the cold, worst case.

Fork run: 2026-12-08T05:30:20.587Z, fork block 132,832,572, account 0x36a02100CcbaE07b3cAf4698DCE7ba4b4ff67617.
