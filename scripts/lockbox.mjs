// AES-GCM + PBKDF2 encryption helpers for locked archive entries.
// Used by scripts/projects.mjs. The browser side inlines an equivalent
// implementation in scripts/render.js (we can't share an ESM module
// across the two runtimes without a build step).
//
// Format of a locked blob:
//   { salt: base64(16B), iv: base64(12B), ciphertext: base64(...) }
// The decrypted plaintext is the JSON of { title, slug, date, tags, description, media }.

import { webcrypto } from 'node:crypto';

const subtle = webcrypto.subtle;
const randomBytes = (n) => webcrypto.getRandomValues(new Uint8Array(n));

const PBKDF2_ITERATIONS = 200_000;
const SALT_LEN = 16;
const IV_LEN = 12;

function b64encode(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function b64decode(str) {
  return new Uint8Array(Buffer.from(str, 'base64'));
}

async function deriveKey(passphrase, salt) {
  const material = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encrypt(plaintextObj, passphrase) {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = await deriveKey(passphrase, salt);
  const plaintextBytes = new TextEncoder().encode(JSON.stringify(plaintextObj));
  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintextBytes);
  return {
    salt: b64encode(salt),
    iv: b64encode(iv),
    ciphertext: b64encode(new Uint8Array(ciphertext)),
  };
}

export async function decrypt(lockBlob, passphrase) {
  const salt = b64decode(lockBlob.salt);
  const iv = b64decode(lockBlob.iv);
  const ciphertext = b64decode(lockBlob.ciphertext);
  const key = await deriveKey(passphrase, salt);
  const plaintextBytes = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plaintextBytes));
}

export function isValidLockBlob(blob) {
  if (!blob || typeof blob !== 'object') return false;
  for (const k of ['salt', 'iv', 'ciphertext']) {
    if (typeof blob[k] !== 'string' || blob[k].length === 0) return false;
    try { Buffer.from(blob[k], 'base64'); } catch { return false; }
  }
  return true;
}
