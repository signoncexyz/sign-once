# Sign Once: user guide

Sign Once keeps your keys on a computer that never goes online (the **offline app**) and sends transactions from a second,
connected computer (the **`once` command**). Between them only two things travel: a *request* (nothing secret) and a
*signature* (useful once, then worthless). This guide takes you from download to a recovered account.

> **Status.** Sign Once is not deployed on Robinhood Chain mainnet yet. Until it is, the app says
> **"Robinhood Chain: not live yet"** and the only network you can use is the local test fork (see "Try it without money").
> There has been no external audit. Do not put money you cannot lose into it. Read `docs/SPEC.md` section 6 (known limits).

## Contents

1. [What you need](#1-what-you-need)
2. [Install](#2-install)
3. [Verify the download](#3-verify-the-download)
4. [First run: create your seed](#4-first-run-create-your-seed)
5. [Back up](#5-back-up)
6. [Fund the account](#6-fund-the-account)
7. [Sign with QR](#7-sign-with-qr)
8. [Relay](#8-relay)
9. [Agents](#9-agents)
10. [Guardians and recovery](#10-guardians-and-recovery)
11. [Rotate before the keys run out](#11-rotate-before-the-keys-run-out)
12. [Try it without money](#12-try-it-without-money)
13. [Troubleshooting](#13-troubleshooting)

---

## 1. What you need

| | |
|---|---|
| **Offline computer** | Windows 10/11 (64-bit) today; Linux builds are provided; macOS from source (see below). It should be a computer you do not browse the web on. A spare laptop is ideal. It needs no internet after you copied the installer to it. |
| **Online computer** | Any computer with Node.js 22 or newer for the `once` command (`npm i -g once-vault` once published; until then `node cli/dist/once.mjs` from this repository). It can be the same machine you use every day: it never sees a secret. |
| **Paper and a pen** | For your 24 words. |
| **Camera (optional)** | The offline computer can scan the request QR with its camera. Without one, paste the text or open the file. |

The offline computer and the online one can be the same PC for a first try. For real money, use two.

## 2. Install

**Windows.** Download `Sign-Once_<version>_x64_en-US.msi` (per-user: no administrator needed, installs into
`%LOCALAPPDATA%\Programs\Sign Once`), or `Sign-Once_<version>_x64-setup.exe`, or the `-portable.exe` (one file, no install).
Double-click it. The installers are not code-signed yet, so Windows SmartScreen may say "Windows protected your PC":
choose **More info, Run anyway** *after* you verified the SHA256 in section 3. To uninstall, use Windows
Settings, Apps. Uninstalling does **not** delete your encrypted vault (it holds your keys); that stays in the app data folder
until you use **Settings, Wipe this computer**.

Silent install for scripts or a locked-down machine: `msiexec /i Sign-Once_<version>_x64_en-US.msi /qn`.

**Linux.** `Sign-Once_<version>_amd64.AppImage`: `chmod +x` it and run it (needs WebKitGTK 4.1: `libwebkit2gtk-4.1-0`).
Or `sudo apt install ./Sign-Once_<version>_amd64.deb`. Linux has no native Save dialog: "Save signed file" writes to
`~/Documents/SignOnce/` and shows the path.

**macOS.** The site shows "macOS build: from source now, signed download at public release". Build it yourself:
`git clone`, `npm install`, `cd app && npx tauri build --target universal-apple-darwin` (needs Xcode command line tools and Rust).
A signed, notarised `.dmg` with a build attestation comes with the public release.

**The `once` command (online computer).** `node cli/dist/once.mjs --help` lists everything. It is a single file with no install-time dependencies.

## 3. Verify the download

Two independent checks. Do both; they take a minute.

**a) The SHA256 of the file.** Every download on the site has its hash next to it (and in `SHA256SUMS`). Compute yours and compare:

```
Windows (PowerShell)   Get-FileHash .\Sign-Once_0.1.0_x64_en-US.msi -Algorithm SHA256
Linux                  sha256sum Sign-Once_0.1.0_amd64.AppImage
macOS                  shasum -a 256 Sign-Once_0.1.0_universal.dmg
```

All characters must match. If one differs, do not run the file. Better still, compare against the hash on a *second* device
that reached the site separately.

**b) "Prove it's offline", inside the app.** Open **Settings** and press **Run the check**. The app tries three real
connections to the internet right now (a fetch, a WebSocket and a beacon). All three must say **BLOCKED by the CSP**. The same
page shows the exact content security policy the window enforces (`connect-src ipc: http://ipc.localhost`: nothing else)
and the short list of things the app is allowed to do (read and write its one vault file, build the key tree, save a file you
chose). It lists what it cannot do: open a connection, run another program, open a link, read other files, check for updates.
This is a check the app runs on itself; the tests in `docs/test-output-e2e-app.txt` run it on the installed Windows build.

## 4. First run: create your seed

1. Start the app. On a new computer it shows the welcome screen. Press **Create**.
2. **Write down the 24 words**, in order, on paper. They are shown once and are never stored in readable form. Whoever has them controls the account.
3. **Prove you wrote them**: type the three words the app asks for (for example numbers 4, 11, 19). A wrong word is refused.
4. **Choose a password** (at least 10 characters). It encrypts the vault file on this computer. It is *not* your recovery: the words are.
5. The app builds your tree of **1,024 one-time keys** (about a second on the installed app). You land on **Accounts**.

Your account address appears under **Accounts** once a network with a factory is chosen (Settings, Network). The **tree root**
and **public seed** shown there are public; neither can sign anything.

## 5. Back up

- **The 24 words on paper** are the backup. Keep two copies in two places. Never type them into any other program, photo or cloud note.
- **Settings, Show my 24 words** shows them again (after your password).
- **Settings, Export encrypted seed file** writes a password-protected copy. It is a convenience, protected only by its own password; the paper is the master.
- **Test the backup** on a spare computer: **Restore** from 24 words (with autocomplete and a checksum check) gives the same address and the same keys. The restored app does not know which keys the old one used, so it follows the chain: each request carries the account's next unused key, and the app never signs with a key below it. You can also enter "keys already used" if you remember.

## 6. Fund the account

The account is a smart contract at the address shown under Accounts. It is created the first time you (or anyone) calls
`once create <root> <pubSeed>` on the online computer (the app shows both values, and the account address is computed from
them, so you can send funds to it *before* it is created and nothing is lost).

```
once predict <root> <pubSeed>                  # the address, worked out offline from the factory
once create  <root> <pubSeed> --key <relayer>  # deploys it (any funded address pays the gas)
once status  <account>                         # keys left, nonce, guardians, recovery state
```

Then send ETH or tokens to the address from any wallet. Start with a small amount and make one full round trip
(sections 7 and 8) before you add more. Compare the first characters of the address on both computers, or use
**Show account QR code** in the app.

## 7. Sign with QR

1. **Online computer: make a request.** For a send of 0.5 ETH:

   ```
   once nonce <account> --send 0xRecipient...:0.5 --animate
   ```

   It prints the next free key and nonce and shows an animated QR (about 7 frames). Other forms: `--token TSLA:0xRecipient...:2.5`,
   `--action file.json`, or no action at all (the app then asks what to sign). `--out request.txt` saves the frames as text.
   A request holds no secret, only the account, the next key, the nonce, a deadline and the action.

2. **Offline app: Sign.** Open **Sign** and choose **Scan** (camera), **Paste** (the frames as text, one per line) or **Open file**.

3. **Read what it will do.** The app turns the action into words ("Send 0.5 ETH to 0x...") and lists every check it ran: the
   account, the key tree, the nonce, the deadline. An unknown call is shown in red and needs you to type SIGN. Check the
   recipient address character by character against what you intended.

4. **Hold the button** to sign. The app writes the key to its record *before* it signs (so a crash wastes a key and never
   reuses one), signs, and shows the result: "Verified offline", "Key #0 retired".

5. **Hand the signature out.** Either let the online computer scan the animated QR, or press **Save signed file** (a normal
   Save dialog) and carry the file on a USB stick.

**The app refuses a request older than what it already signed:** "This request is older than what this computer already
signed. Signing again could reuse a one-time key." Make a new request with `once nonce`. The same nonce with a *new* key is fine.

## 8. Relay

On the online computer:

```
once relay signed-<...>.json        # a saved file, or the QR frames as text, or - for stdin
once relay signed.json --dry-run    # check only, send nothing
```

`once relay` first verifies the signature itself, checks the nonce and deadline, asks the contract whether it would accept the
call, and only then sends the transaction. Anyone can relay a signature; the relayer only pays the gas and cannot change what
was signed. A key is used up when its signature leaves the offline computer, even if the transaction never gets mined: do not
sign the same request twice and then send both; make a new request.

Use `--fork` for the local test network. Any other network needs `--yes-real` and a funded relayer key (`--key` or `ONCE_RELAYER_KEY`).

## 9. Agents

An agent (a script, a bot, an AI assistant) can pay for things from the account **without ever holding your key**, because you
give it an **allowance**: a token, a daily cap, an end date and a list of payees it may pay. The contract enforces every limit, not the app.

- **Agents** screen, **Give an allowance**: enter the agent's ordinary address, the token, the daily cap, the end date and the allowed payees. Sign it like any other action.
- The agent pays with its own key. Past the cap, to a payee not on the list, after the end date or after you stopped it, **the contract refuses**.
- **Stop an agent** signs a revoke. It is also the quickest answer to "my agent key leaked".
- `once agent <account> --key <agent key> --payee <address> --token USDG --price 20 --count 3` runs the x402 demo: a local "shop" answers 402 Payment Required, the agent pays from its allowance and retries.
- A finished guardian recovery voids all earlier allowances.

## 10. Guardians and recovery

Guardians are three addresses you trust (friends, a second device, a hardware wallet). **Two of the three** can start a
recovery to a *new* key tree. It then waits **seven days**, and you can stop it any day with one signature.

**Set them up now, before you need them.** **Guardians, Set guardians** (three addresses). Without guardians, losing both the
24 words and the offline computer means losing the account. Without a tree, only guardians can move control: the app keeps key
#1023 aside so you can always rotate, and tells you at 100 and 20 keys left.

**If you lose your seed:**

1. Make a *new* seed in the app (Create). Note its **tree root** and **public seed** (Accounts).
2. Ask your guardians to call `approveRecovery(newRoot, newPubSeed)` on your account from their own wallets. The second
   distinct guardian for the same proposal starts the 7-day wait.
3. After seven days anyone can call `finishRecovery(newRoot, newPubSeed)`. The new tree is the owner; earlier agent allowances
   are voided. Then **replace the guardians** with a first "Set guardians" (they stay set after a recovery).

**If someone else starts a recovery on your account** (a guardian was tricked or compromised): `once watch <account>` on the online
computer alerts when one starts (exit code 3 from `once status` too). In the app, **Guardians, Cancel a recovery** signs the
cancellation; relay it. Any valid owner action during the wait cancels a recovery, and cancelling is the cheapest. Run
`once watch <account> --interval 30` on a machine that stays on, with `--on-alert cancel.json` pointing at a pre-signed cancel.

## 11. Rotate before the keys run out

Each account has 1,024 keys; every signature uses one up. **Accounts** shows how many are left. The app warns at **100** left
(rotate soon), insists at **20**, and at the end keeps only the reserved key, which can rotate and nothing else. **Rotate keys**
builds the next tree (the same seed, the next generation), signs the move, and after it is relayed the next request names the new
root and the app switches to it. Rotating is an ordinary signed action costing about 240k gas.

## 12. Try it without money

Everything above works against a local copy of the chain, so you can practise with fake funds.

```
npm install
npm run fork                 # anvil fork of Robinhood Chain on :8590 (read-only mainnet proxy on :8591), deploys the factory
```

In the app: **Settings, Network**, choose **Local fork (test only)**. Then use `--fork` on every `once` command (it uses the
factory in `config/networks.json`). The fork has a faucet for ETH and tokens for tests only. **Never put a seed that holds real
money on the fork**: the fork reuses chain id 4663 on purpose, so the same seed would give the same addresses on mainnet.

## 13. Troubleshooting

| You see | Do this |
|---|---|
| "Robinhood Chain: not live yet" | Expected until the factory is deployed (DEPLOY.md). Use the local fork to practise. |
| "This request is older than what this computer already signed" | Run `once nonce <account> ...` again and use the fresh request. |
| "moved to a tree this computer has not built" | The account rotated to a new tree. Press **Look in newer trees** on the refusal screen (the app has built or can build that tree), or restore the generation that matches. |
| `once relay`: "the contract would refuse this (...)" | Nothing was sent. Read the name: `BadSignature` (wrong tree or key already used), `Expired`, `OverDailyCap`, `PayeeNotListed`, `RecoveryNotReady`. |
| `once relay`: "made for nonce N but the account is at nonce M" | Another action went first. Sign a fresh request. |
| Windows SmartScreen warning | The installers are not code-signed yet. Verify the SHA256 (section 3), then **More info, Run anyway**. |
| The camera does not start | Allow camera access in Windows settings, or use **Paste** / **Open file**. (Camera scanning has not been tested on real hardware yet; paste and file are tested.) |
| `once` says "cannot reach http://127.0.0.1:8590" | The fork is not running: `npm run fork`. |
| Forgot the vault password | Restore from the 24 words on this or another computer. |
| Lost the words *and* the computer | Guardian recovery (section 10), if you set guardians. Otherwise the account cannot be recovered. |

More: `docs/SPEC.md` (the exact scheme and its known limits), `docs/gas.md` (what each action costs), `DEPLOY.md` (for the owner), `HANDOFF.md` (what was built and tested).
