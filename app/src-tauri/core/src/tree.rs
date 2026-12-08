//! The 1,024-leaf WOTS+ key tree, computed natively. Must stay byte-identical to `sdk/src/{seed,wots,tree}.ts`
//! (and to `contracts/src/WotsVerifier.sol`): the test at the bottom pins a vector produced by the SDK.
//!
//! keccak256 everywhere. WOTS+ with n = 32, w = 16, 67 chains, leaf-separated masks:
//!   mask = keccak256(pubSeed ++ uint256(leaf << 16 | chain << 8 | step))
//!   next = keccak256(pubSeed ++ (x xor mask))
//! The uint256 is 32 bytes big-endian, so the 26-bit index (leaf is 10 bits) lands in bytes 60..63 of the
//! 64-byte mask input. Bytes 60 and 61 therefore carry the high bits of the leaf.

use sha3::{Digest, Keccak256};
use std::sync::atomic::{AtomicUsize, Ordering};

pub const LEAVES: usize = 1024;
pub const HEIGHT: usize = 10;
pub const CHAINS: usize = 67;
pub const STEPS: usize = 15;
/// 2,047 nodes of 32 bytes: level 0 (1,024 leaves) ... level 10 (the root).
pub const PACKED_LEN: usize = (2 * LEAVES - 1) * 32;

pub type Hash = [u8; 32];

pub fn keccak(data: &[u8]) -> Hash {
    let mut h = Keccak256::new();
    h.update(data);
    h.finalize().into()
}

fn keccak_parts(parts: &[&[u8]]) -> Hash {
    let mut h = Keccak256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

/// The chain every key is made for (Robinhood Chain). It is part of every derivation, so one seed never yields the
/// same one-time key on two chains.
pub const KEY_CHAIN_ID: u64 = 4663;

/// pubSeed = keccak256("ONCE-PUB" ++ seed ++ u64be(chainId) ++ u32be(account) ++ u32be(generation))
pub fn pub_seed_of(seed: &[u8; 32], chain_id: u64, account: u32, generation: u32) -> Hash {
    keccak_parts(&[b"ONCE-PUB", seed, &chain_id.to_be_bytes(), &account.to_be_bytes(), &generation.to_be_bytes()])
}

/// keySeed = keccak256("ONCE-KEY" ++ seed ++ u64be(chainId) ++ u32be(account) ++ u32be(generation) ++ u32be(leaf));
/// sk[i] = keccak256(keySeed ++ u8(i))
fn key_seed_of(seed: &[u8; 32], chain_id: u64, account: u32, generation: u32, leaf: u32) -> Hash {
    keccak_parts(&[
        b"ONCE-KEY",
        seed,
        &chain_id.to_be_bytes(),
        &account.to_be_bytes(),
        &generation.to_be_bytes(),
        &leaf.to_be_bytes(),
    ])
}

fn chain_to_top(mut x: Hash, leaf: u32, i: u32, pub_seed: &Hash) -> Hash {
    let mut mask_in = [0u8; 64];
    let mut step_in = [0u8; 64];
    mask_in[..32].copy_from_slice(pub_seed);
    step_in[..32].copy_from_slice(pub_seed);
    let base = (leaf << 16) | (i << 8);
    for j in 0..STEPS as u32 {
        let idx = base | j;
        mask_in[60..64].copy_from_slice(&idx.to_be_bytes());
        let mask = keccak(&mask_in);
        for k in 0..32 {
            step_in[32 + k] = x[k] ^ mask[k];
        }
        x = keccak(&step_in);
    }
    x
}

/// Leaf hash = keccak256(pubSeed ++ pk[0] ++ ... ++ pk[66])
pub fn leaf_hash(seed: &[u8; 32], pub_seed: &Hash, chain_id: u64, account: u32, generation: u32, leaf: u32) -> Hash {
    let key_seed = key_seed_of(seed, chain_id, account, generation, leaf);
    let mut h = Keccak256::new();
    h.update(pub_seed);
    for i in 0..CHAINS as u32 {
        let sk = keccak_parts(&[&key_seed, &[i as u8]]);
        h.update(chain_to_top(sk, leaf, i, pub_seed));
    }
    h.finalize().into()
}

/// A finished tree: all 2,047 nodes packed leaf level first, plus the two public values a wallet needs.
pub struct Tree {
    pub root: Hash,
    pub pub_seed: Hash,
    pub packed: Vec<u8>,
}

impl Tree {
    /// Wire form for the web view: root (32) ++ pubSeed (32) ++ packed tree (65,504).
    pub fn to_wire(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(64 + self.packed.len());
        out.extend_from_slice(&self.root);
        out.extend_from_slice(&self.pub_seed);
        out.extend_from_slice(&self.packed);
        out
    }
}

/// Build the whole tree. Leaves are spread over the CPU cores; `progress` counts finished leaves.
pub fn build_tree(seed: &[u8; 32], chain_id: u64, account: u32, generation: u32, progress: &AtomicUsize) -> Tree {
    let pub_seed = pub_seed_of(seed, chain_id, account, generation);
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1).clamp(1, 16);
    let next = AtomicUsize::new(0);
    let mut leaves: Vec<Hash> = vec![[0u8; 32]; LEAVES];
    progress.store(0, Ordering::SeqCst);

    std::thread::scope(|s| {
        let mut handles = Vec::new();
        for _ in 0..workers {
            handles.push(s.spawn(|| {
                let mut mine: Vec<(usize, Hash)> = Vec::new();
                loop {
                    let l = next.fetch_add(1, Ordering::SeqCst);
                    if l >= LEAVES {
                        break;
                    }
                    mine.push((l, leaf_hash(seed, &pub_seed, chain_id, account, generation, l as u32)));
                    progress.fetch_add(1, Ordering::SeqCst);
                }
                mine
            }));
        }
        for h in handles {
            for (l, hash) in h.join().expect("tree worker panicked") {
                leaves[l] = hash;
            }
        }
    });

    let mut packed = Vec::with_capacity(PACKED_LEN);
    let mut level = leaves;
    let root;
    loop {
        for n in &level {
            packed.extend_from_slice(n);
        }
        if level.len() == 1 {
            root = level[0];
            break;
        }
        level = level.chunks(2).map(|p| keccak_parts(&[&p[0], &p[1]])).collect();
    }
    Tree { root, pub_seed, packed }
}

/// Merkle path of a leaf (10 siblings, leaf level first), read from a packed tree.
pub fn path_of(packed: &[u8], leaf: usize) -> Vec<Hash> {
    let mut out = Vec::with_capacity(HEIGHT);
    let mut offset = 0usize;
    let mut width = LEAVES;
    let mut i = leaf;
    for _ in 0..HEIGHT {
        let at = offset + (i ^ 1) * 32;
        let mut h = [0u8; 32];
        h.copy_from_slice(&packed[at..at + 32]);
        out.push(h);
        offset += width * 32;
        width /= 2;
        i >>= 1;
    }
    out
}

pub fn to_hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn from_hex(s: &str) -> Result<Vec<u8>, String> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    if s.len() % 2 != 0 || !s.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("bad hex".into());
    }
    Ok((0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Pinned from the SDK (sdk/src/tree.ts buildTree, node 24): seed bytes 1..32, chain 4663, account 0, generation 0.
    // Regenerate with `node app/scripts/pin-vector.mjs`.
    const PIN_ROOT: &str = "ee29445b8582fdaebee08b264be93887e7502e223c3c14824b5aa714a8676807";
    const PIN_PUB_SEED: &str = "88d690f69d6f4a9e0d1da9d3edbc43b4e28bfb0fa6bc6862c8c3f8adfeb318a3";
    const PIN_PACKED_KECCAK: &str = "838f8c5d960cdcf749e8a260cd17b3f0b84d34daf28cdc406e6bc4ff75b0f58d";
    const PIN_LEAF_0: &str = "80fd634ed17da53b7146abe02b3c3eedeaffafa92fe3f6ce0d676a87caf9317d";
    const PIN_LEAF_1023: &str = "f46a28e0b1f675db7ee9a6c1f6079d7f0c0cef778a368e49f5cfe9446f66166a";
    const PIN_PATH_1023: [&str; 2] = [
        "86992cac9c7cebd84f85b32589ac84b95245f63628f20392015481d941e4f92a",
        "5e68a42cbc9440428bcfb761e2134be4821b0b588eceeef2fcfacdc24042002f",
    ];

    fn demo_seed() -> [u8; 32] {
        let mut s = [0u8; 32];
        for (i, b) in s.iter_mut().enumerate() {
            *b = (i + 1) as u8;
        }
        s
    }

    #[test]
    fn tree_matches_the_sdk_vector() {
        let progress = AtomicUsize::new(0);
        let t = build_tree(&demo_seed(), KEY_CHAIN_ID, 0, 0, &progress);
        assert_eq!(progress.load(Ordering::SeqCst), LEAVES);
        assert_eq!(to_hex(&t.pub_seed), PIN_PUB_SEED, "pubSeed differs from the SDK");
        assert_eq!(to_hex(&t.root), PIN_ROOT, "root differs from the SDK");
        assert_eq!(t.packed.len(), PACKED_LEN);
        assert_eq!(to_hex(&keccak(&t.packed)), PIN_PACKED_KECCAK, "some node differs from the SDK");
        assert_eq!(to_hex(&t.packed[0..32]), PIN_LEAF_0);
        assert_eq!(to_hex(&t.packed[1023 * 32..1024 * 32]), PIN_LEAF_1023, "leaf 1023 exercises the high mask bytes");
        let p = path_of(&t.packed, 1023);
        assert_eq!(p.len(), HEIGHT);
        assert_eq!(to_hex(&p[0]), PIN_PATH_1023[0]);
        assert_eq!(to_hex(&p[1]), PIN_PATH_1023[1]);
        assert_eq!(&t.packed[t.packed.len() - 32..], &t.root[..]);
    }

    #[test]
    fn wire_form_is_root_then_pub_seed_then_tree() {
        let progress = AtomicUsize::new(0);
        let t = build_tree(&demo_seed(), KEY_CHAIN_ID, 0, 0, &progress);
        let w = t.to_wire();
        assert_eq!(w.len(), 64 + PACKED_LEN);
        assert_eq!(&w[..32], &t.root);
        assert_eq!(&w[32..64], &t.pub_seed);
    }

    #[test]
    fn generation_and_account_change_the_tree() {
        let a = pub_seed_of(&demo_seed(), KEY_CHAIN_ID, 0, 0);
        assert_ne!(a, pub_seed_of(&demo_seed(), KEY_CHAIN_ID, 0, 1));
        assert_ne!(a, pub_seed_of(&demo_seed(), KEY_CHAIN_ID, 1, 0));
        assert_ne!(a, pub_seed_of(&demo_seed(), 1, 0, 0), "another chain must give another tree");
    }

    #[test]
    fn key_seed_is_derived_per_leaf() {
        let s = demo_seed();
        assert_ne!(key_seed_of(&s, KEY_CHAIN_ID, 0, 0, 0), key_seed_of(&s, KEY_CHAIN_ID, 0, 0, 1));
        assert_ne!(key_seed_of(&s, KEY_CHAIN_ID, 0, 0, 0), key_seed_of(&s, KEY_CHAIN_ID, 0, 1, 0));
        assert_ne!(key_seed_of(&s, KEY_CHAIN_ID, 0, 0, 0), key_seed_of(&s, 1, 0, 0, 0));
    }

    #[test]
    fn hex_round_trip_and_rejects_junk() {
        assert_eq!(from_hex("0x0aff").unwrap(), vec![0x0a, 0xff]);
        assert!(from_hex("0xzz").is_err());
        assert!(from_hex("abc").is_err());
        assert_eq!(to_hex(&[0, 1, 255]), "0001ff");
    }
}
