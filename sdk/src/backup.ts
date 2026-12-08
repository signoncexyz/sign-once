// Optional encrypted seed export: AES-256-GCM with a key from PBKDF2-SHA256 (600,000 iterations) over the password.
// WebCrypto only (browser and Node 20+), nothing leaves the device. File format: JSON, version 1, see docs/SPEC.md.
import { fromHex, toHex, randomBytes, utf8 } from "./bytes.ts";

export const PBKDF2_ITERATIONS = 600_000;

export interface BackupFile {
  format: "sign-once-seed";
  version: 1;
  kdf: { name: "PBKDF2-SHA256"; iterations: number; salt: string };
  cipher: { name: "AES-256-GCM"; iv: string };
  data: string;
  fingerprint: string;
}

async function deriveAesKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptSeed(seed: Uint8Array, password: string, fingerprint: string, iterations = PBKDF2_ITERATIONS): Promise<BackupFile> {
  if (password.length < 10) throw new Error("use a password of at least 10 characters");
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await deriveAesKey(password, salt, iterations);
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, seed));
  return {
    format: "sign-once-seed", version: 1,
    kdf: { name: "PBKDF2-SHA256", iterations, salt: toHex(salt) },
    cipher: { name: "AES-256-GCM", iv: toHex(iv) },
    data: toHex(ct), fingerprint,
  };
}

export async function decryptSeed(file: BackupFile, password: string): Promise<Uint8Array> {
  if (file?.format !== "sign-once-seed" || file.version !== 1) throw new Error("not a Sign Once seed file");
  const key = await deriveAesKey(password, fromHex(file.kdf.salt), file.kdf.iterations);
  try {
    return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: fromHex(file.cipher.iv) }, key, fromHex(file.data)));
  } catch {
    throw new Error("wrong password or damaged file");
  }
}
