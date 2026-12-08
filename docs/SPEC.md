# Sign Once specification (v0.1)

This is the exact scheme the contracts (`contracts/src`), the SDK (`sdk/src`) and the offline app implement. Every byte
here is cross-tested: `contracts/test/CrossSdk.t.sol` has Foundry call the SDK through `vm.ffi` on full 1,024-key trees,
and `test/sdk.test.mjs` pins vectors. If this file and the code disagree, the code and the tests win; open an issue.

## 1. Signature: WOTS+ over keccak256

| parameter | value |
|---|---|
| hash | keccak256, n = 32 bytes |
| Winternitz w | 16 (4-bit digits) |
| len1 / len2 / len | 64 / 3 / 67 chains |
| signature | 67 x 32 bytes = 2,144 bytes |
| keys per tree | 1,024 (Merkle height 10) |

Digits of a 32-byte message `m`: `d[0..63]` are its 64 nibbles, high nibble first. `csum = sum(15 - d[i])` for `i < 64`
(0 to 960), `d[64..66] = csum >> 8, (csum >> 4) & 15, csum & 15`.

Chain step for leaf `l`, chain `i`, position `j` (to move `j -> j + 1`):

```
mask(l,i,j) = keccak256(pubSeed ++ uint256(l << 16 | i << 8 | j))
F(x)        = keccak256(pubSeed ++ (x xor mask(l,i,j)))
```

The 32-byte index word has the leaf number in bits 16 to 25, so it spans bytes 60 to 63 of the 64-byte hash input
(a bug that only showed for leaf numbers above 255 was caught by the cross test and fixed in `wots.ts`).

- Secret `sk[i]`, public `pk[i] = F^15(sk[i])` (15 steps, positions 0 to 15).
- Signature element `sig[i] = F^{d[i]}(sk[i])` (`d[i]` steps from position 0).
- Verifier walks every element from position `d[i]` to 15, then
  `leafHash = keccak256(pubSeed ++ pk[0] ++ ... ++ pk[66])`.

Differences from RFC 8391 (XMSS), stated plainly: the chain key is the tree-wide `pubSeed` (RFC 8391 derives a key per
address); the bitmask is derived per address as in XMSS; the message is a 32-byte keccak digest, not randomised hashing.
It is hash-based and in the same family as NIST SP 800-208 (XMSS / LMS); it is **not** claimed to be a NIST-certified or
externally audited implementation.

## 2. Keys from a seed

`seed` = 32 random bytes, shown as 24 BIP-39 words (256 entropy bits + 8-bit sha256 checksum, English list).

```
tree id            = (chainId uint64, account uint32, generation uint32)      chainId = 4663
pubSeed            = keccak256("ONCE-PUB" ++ seed ++ uint64 chainId ++ uint32 account ++ uint32 generation)
keySeed(leaf)      = keccak256("ONCE-KEY" ++ seed ++ uint64 chainId ++ uint32 account ++ uint32 generation ++ uint32 leaf)
sk[i]              = keccak256(keySeed ++ uint8 i)
```

Integers are big-endian. The chain id is in every derivation so that one seed never produces the same one-time key on two
chains (a key that signed on one chain could otherwise sign a second, different message on the other, which breaks WOTS+).
The local fork also uses chain id 4663: never put a real seed on the fork. `generation` increases with every `rotateRoot`. Deriving a full tree takes about 2 million
keccak calls (20 to 30 s in JavaScript, about 2 s in the app's Rust code).

## 3. Merkle tree

`node = keccak256(left ++ right)`; 1,024 leaf hashes, root at level 10. The path of a leaf lists its 10 siblings, leaf level
first; bit `k` of the leaf number says whether the node is the right child at level `k`. The root plus `pubSeed` is what
the account stores.

## 4. The account (`OnceAccount`)

State: `root`, `pubSeed`, `nonce` (all owner actions, all trees), `used[root][word]` bitmaps, guardians, recovery state,
allowances. No owner, no admin, no upgrade. Every owner action carries `Auth{leaf, sig[67], path[10]}`.

Checks, in this order (`_consume`): deadline not passed, `leaf < 1024`, digest computed, WOTS+ leaf hash from `sig`,
Merkle root from `path` equals the stored root, leaf not used, then the leaf is marked used, `nonce++`, and any pending
guardian recovery is cancelled. Then the action runs. Everything reverts together: a call that fails does not consume the key ON CHAIN (so a relayer cannot burn your keys by
sending too little gas). Therefore the rule for signers is: **a key is spent the moment its signature leaves the offline
computer**, whether or not it is ever mined. The app keeps its own record of every leaf it has signed with, never takes a
leaf number from the chain alone, and never signs twice with one leaf. A bundle that fails must be signed again with a
fresh key. (Found by the independent review; two signatures of one leaf would let an attacker forge.)

### Digest

```
domain  = keccak256(abi.encode(DOMAIN_TYPEHASH, chainId, account, root))
digest  = keccak256(abi.encode(ACTION_TYPEHASH, actionTypehash, domain, nonce, deadline, leaf, payload))
```

`payload` per action (`abi.encode` with the action's typehash first):

| action | typehash string | payload fields |
|---|---|---|
| execute | `Once.Execute(address target,uint256 value,bytes32 dataHash,uint256 gasLimit)` | target, value, keccak256(data), gasLimit |
| batch | `Once.Batch(bytes32 callsHash,uint256 gasLimit)` | callsHash (chained: `h = keccak256(h, target, value, keccak256(data))`), gasLimit |
| rotate | `Once.RotateRoot(bytes32 newRoot,bytes32 newPubSeed)` | newRoot, newPubSeed |
| guardians | `Once.SetGuardians(address g0,address g1,address g2)` | g0, g1, g2 |
| grant | `Once.GrantAllowance(address agent,address token,uint256 dailyCap,uint256 endTime,bytes32 payeesHash)` | agent, token, dailyCap, endTime, keccak256(packed payees) |
| revoke | `Once.RevokeAllowance(address agent,address token)` | agent, token |
| cancel | `Once.CancelRecovery()` | (none) |

The digest binds chain id, account address, current root, nonce, deadline, leaf number and the action. `execute` and
`executeBatch` forward exactly the signed `gasLimit` per call (or revert with `NotEnoughGas`).

### Guardian recovery

`setGuardians` (owner) stores three distinct non-zero addresses (or all zero = off). A guardian calls
`approveRecovery(newRoot, newPubSeed)`; the second distinct guardian for the same proposal starts a 7-day timelock.
After it, anyone can `finishRecovery(newRoot, newPubSeed)`: the guardians' tree becomes the owner tree, the nonce moves on,
and every agent allowance granted before is void (`allowanceEpoch`), so an attacker who held the old seed cannot keep spending.
Guardians stay set; the recovered owner should replace them with a first `setGuardians`. Any valid owner
action during the wait (`cancelRecovery` is the cheapest) cancels it, and also voids approvals still being collected.

### Agent allowances

`grantAllowance(agent, token, dailyCap, endTime, payees[])` (owner, one signature). The agent is an ordinary secp256k1
address and calls `agentPay(token, to, amount)` itself. Refused with a named error: no active grant (`AllowanceInactive`),
`endTime` reached (`AllowanceEnded`), payee not listed (`PayeeNotListed`), over the cap for the UTC day
(`OverDailyCap`), zero amount. `revokeAllowance` ends it. A new grant replaces terms and payee list (version counter).

### Factory

`OnceFactory.createAccount(root, pubSeed)` makes an EIP-1167 clone at a CREATE2 address with
`salt = keccak256(abi.encode(root, pubSeed))`. The address can be computed (and funded) before deployment
(`predict`, `predictAccount` in the SDK). No owner, no fee, no upgrade, holds no funds.

### When the keys run out

A tree has 1,024 keys. The app warns at 100 left, insists at 20 and keeps key 1023 for `rotateRoot`. A full tree can sign
nothing (not even a rotate); only guardian recovery can then move control, so set guardians. This is tested.

## 5. Air-gap formats

- **Request** (online to offline): JSON `{v:1, chainId, account, root, nonce, nextLeaf, deadline, action|null}`; numbers that
  can pass 2^53 are `{"$big":"123"}`. `once nonce` prints it as QR frames.
- **Signed** (offline to online): `{v:1, request (with action), leaf, digest, sig[67], path[10]}`. Binary packing:
  `0x02 | u32 metaLen | meta JSON | 67 x 32 sig | 10 x 32 path`.
- **QR frame**: `ONCE1|<id>|<index>|<total>|<base64url chunk>` where `id` = first 8 hex of sha256(payload), 360 base64
  characters per frame; frames can arrive in any order, duplicates are ignored, the id is re-checked at the end.
- **Seed export** (optional): JSON `sign-once-seed` v1, AES-256-GCM, key = PBKDF2-SHA256 (600,000 iterations) of a password
  of at least 10 characters.

## 6. Known limits found in review

- Guardian approvals do not expire; a single guardian can leave a stale approval that a second guardian completes later.
  The owner can always cancel within the 7 days.
- An agent can spend one full daily cap just before and one just after UTC midnight, and can front-run a revoke with one
  day's cap. The loss is bounded by the cap the owner chose.
- The account cannot receive ERC-721 / ERC-1155 safe transfers and has no ERC-1271 support. Plain `transfer()` / `send()`
  (2,300 gas) to the account fails because `receive` runs behind a clone delegatecall; use `call`.
- `execute` keeps 45,000 gas of margin besides the 63/64 rule, so the callee gets the signed `gasLimit` even for a cold,
  value-bearing call to a new account.

## 7. What this does not do

No external audit yet. Not claimed NIST-certified. A leaked seed leaks every key (that is what the 24 words are). An
offline computer that is already compromised can sign something you did not intend, so read the decoded action. The
contract is immutable: a bug cannot be patched, only migrated with `rotateRoot` to a new account.
