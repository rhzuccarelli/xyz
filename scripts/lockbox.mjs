// AES-GCM + PBKDF2 encryption helpers for locked archive entries.
// Used by scripts/projects.mjs. The browser side inlines an equivalent
// implementation in scripts/render.js (we can't share an ESM module
// across the two runtimes without a build step).
//
// Two schemes live here:
//
// 1. Whole-entry locks (`status: "locked"`). The AES key is derived straight
//    from the passphrase, so the passphrase can never be changed or shared
//    selectively. Format:
//      { salt: base64(16B), iv: base64(12B), ciphertext: base64(...) }
//    The decrypted plaintext is the JSON of { title, slug, date, tags, description, media }.
//
// 2. Partial locks (the `private` block — see PARTIAL LOCKS below). These use
//    envelope encryption: the content is encrypted once under a random content
//    key, and that key is wrapped separately for each access code. Adding or
//    removing a code rewraps one small blob instead of re-encrypting anything.

import { webcrypto } from 'node:crypto';

const subtle = webcrypto.subtle;
const randomBytes = (n) => webcrypto.getRandomValues(new Uint8Array(n));

const PBKDF2_ITERATIONS = 200_000;
const SALT_LEN = 16;
const IV_LEN = 12;
const CEK_LEN = 32;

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

// --- PARTIAL LOCKS (envelope encryption) ---
//
// A partially-locked entry keeps its id, module and status in plaintext — it
// still renders in the archive — but moves chosen fields into a `private`
// block:
//
//   private: {
//     hidden:     ["media.cover", "company"],   // which fields moved
//     iv, ciphertext,                           // those fields, under the CEK
//     media: { cover: { path, iv, mime }, gallery: [...], audio: null },
//     keys:  [ { label, salt, iv, wrapped } ]   // the CEK, once per access code
//   }
//
// The content encryption key (CEK) is random, never derived from a code. Each
// access code gets its own key-ring slot holding the CEK wrapped under
// PBKDF2(code, salt). Granting access appends a slot; revoking drops one. The
// ciphertext and the encrypted media files are untouched either way.
//
// A code's salt is deliberately reused across every entry that code opens, so
// the browser derives one key per code rather than one per slot (PBKDF2 at
// 200k iterations costs ~150ms — per-slot derivation would freeze the page).
// Reuse is safe here: each wrap uses a fresh random IV.

export function generateContentKey() {
  return randomBytes(CEK_LEN);
}

export function generateSalt() {
  return b64encode(randomBytes(SALT_LEN));
}

async function importContentKey(rawKey, usages) {
  return subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, usages);
}

// Encrypt raw bytes (a media file) under the content key.
export async function encryptBytes(bytes, rawKey) {
  const iv = randomBytes(IV_LEN);
  const key = await importContentKey(rawKey, ['encrypt']);
  const out = await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv: b64encode(iv), data: Buffer.from(new Uint8Array(out)) };
}

export async function decryptBytes(ivB64, bytes, rawKey) {
  const key = await importContentKey(rawKey, ['decrypt']);
  const out = await subtle.decrypt({ name: 'AES-GCM', iv: b64decode(ivB64) }, key, bytes);
  return Buffer.from(new Uint8Array(out));
}

// Encrypt a JSON-serialisable object (the hidden fields) under the content key.
export async function encryptJson(obj, rawKey) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const { iv, data } = await encryptBytes(bytes, rawKey);
  return { iv, ciphertext: data.toString('base64') };
}

export async function decryptJson(blob, rawKey) {
  const out = await decryptBytes(blob.iv, b64decode(blob.ciphertext), rawKey);
  return JSON.parse(out.toString('utf8'));
}

// Wrap the content key under an access code. Pass an existing salt (base64) to
// keep one salt per code across entries; omit it to mint a fresh one.
export async function wrapContentKey(rawKey, code, label, saltB64) {
  const salt = saltB64 ? b64decode(saltB64) : randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const kek = await deriveKey(code, salt);
  const wrapped = await subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawKey);
  return {
    label,
    salt: b64encode(salt),
    iv: b64encode(iv),
    wrapped: b64encode(new Uint8Array(wrapped)),
  };
}

// Recover the content key from one key-ring slot. Throws if the code is wrong
// (the GCM auth tag rejects it) — callers try each slot in turn.
export async function unwrapContentKey(slot, code) {
  const kek = await deriveKey(code, b64decode(slot.salt));
  const raw = await subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(slot.iv) },
    kek,
    b64decode(slot.wrapped)
  );
  return new Uint8Array(raw);
}

// Try every slot in a key ring; returns the content key or null.
export async function openKeyRing(keys, code) {
  for (const slot of keys || []) {
    try {
      return await unwrapContentKey(slot, code);
    } catch {
      // wrong code for this slot — try the next
    }
  }
  return null;
}

export function isValidKeySlot(slot) {
  if (!slot || typeof slot !== 'object') return false;
  if (typeof slot.label !== 'string' || !slot.label.length) return false;
  for (const k of ['salt', 'iv', 'wrapped']) {
    if (typeof slot[k] !== 'string' || slot[k].length === 0) return false;
    try { Buffer.from(slot[k], 'base64'); } catch { return false; }
  }
  return true;
}
