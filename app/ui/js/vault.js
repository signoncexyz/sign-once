// The local vault: one encrypted blob holding the seed, the public trees and the ledger of what this computer signed.
// Format: "ONCEVLT1" | salt(16) | iterations u32be | iv(12) | AES-256-GCM(JSON), key = PBKDF2-SHA256(password).
// The magic is also the GCM additional data, so a swapped header fails to decrypt. WebCrypto only, nothing leaves the device.

export const VAULT_MAGIC = new TextEncoder().encode("ONCEVLT1");
export const VAULT_ITERATIONS = 600_000;
export const MIN_PASSWORD = 10;

const HEADER = VAULT_MAGIC.length + 16 + 4 + 12;
const subtle = () => globalThis.crypto.subtle;

async function deriveKey(password, salt, iterations) {
  const base = await subtle().importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Encrypt `data` (any JSON value) with the key held by `session`; a fresh IV every time. */
export async function sealVault(session, data) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: VAULT_MAGIC }, session.key, plain));
  plain.fill(0);
  const out = new Uint8Array(HEADER + ct.length);
  out.set(VAULT_MAGIC, 0);
  out.set(session.salt, 8);
  new DataView(out.buffer).setUint32(24, session.iterations);
  out.set(iv, 28);
  out.set(ct, HEADER);
  return out;
}

/** A new vault: picks a salt, derives the key once, returns the session and the first blob. */
export async function createVault(password, data, iterations = VAULT_ITERATIONS) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const session = { key: await deriveKey(password, salt, iterations), salt, iterations };
  return { session, blob: await sealVault(session, data) };
}

/** Open a blob. Throws one friendly message for a wrong password and for a damaged file alike. */
export async function openVault(blob, password) {
  if (!(blob instanceof Uint8Array) || blob.length <= HEADER || !VAULT_MAGIC.every((b, i) => blob[i] === b)) throw new Error("This is not a Sign Once vault file.");
  const salt = blob.slice(8, 24);
  const iterations = new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getUint32(24);
  if (iterations < 1000 || iterations > 10_000_000) throw new Error("The vault header is damaged.");
  const iv = blob.slice(28, HEADER);
  const key = await deriveKey(password, salt, iterations);
  let plain;
  try {
    plain = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv, additionalData: VAULT_MAGIC }, key, blob.slice(HEADER)));
  } catch {
    throw new Error("Wrong password, or the vault file is damaged.");
  }
  const data = JSON.parse(new TextDecoder().decode(plain));
  plain.fill(0);
  return { session: { key, salt, iterations }, data };
}

export async function passwordMatches(blob, password) {
  try {
    await openVault(blob, password);
    return true;
  } catch {
    return false;
  }
}

/** Rough strength for the password meter: 0 to 4. Length first, then variety; never blocks, the minimum length does. */
export function passwordStrength(pw) {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 10) score++;
  if (pw.length >= 14) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (/^(.)\1+$/.test(pw) || /^(password|1234567890|qwertyuiop)/i.test(pw)) score = Math.min(score, 1);
  return Math.min(4, score);
}
