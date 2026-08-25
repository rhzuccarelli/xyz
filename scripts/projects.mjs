#!/usr/bin/env node
// Manage data/projects.json — validate the file, add new entries, manage a
// project's gallery images, take an entry off the web (unpublish) or put it
// back (publish), or lock/unlock/delete entries. Usage:
//   node scripts/projects.mjs validate
//   node scripts/projects.mjs add
//   node scripts/projects.mjs import <zipfile>
//   node scripts/projects.mjs add-image <id>
//   node scripts/projects.mjs remove-image <id>
//   node scripts/projects.mjs lock <id>
//   node scripts/projects.mjs unlock <id>
//   node scripts/projects.mjs hide <id>
//   node scripts/projects.mjs grant <id[,id...]>
//   node scripts/projects.mjs revoke <id[,id...]> <label>
//   node scripts/projects.mjs reveal <id>
//   node scripts/projects.mjs codes [<id>]
//   node scripts/projects.mjs unpublish <id>
//   node scripts/projects.mjs publish <id>
//   node scripts/projects.mjs delete <id>

import { readFile, writeFile, access, copyFile, mkdir, unlink, readdir, rmdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative, isAbsolute, extname } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { stdin, stdout, argv, exit } from 'node:process';
import { randomBytes } from 'node:crypto';
import {
  encrypt, decrypt, isValidLockBlob,
  generateContentKey, encryptBytes, decryptBytes, encryptJson, decryptJson,
  wrapContentKey, openKeyRing, isValidKeySlot,
} from './lockbox.mjs';
import { normalizeCoverSvg } from './normalize-cover.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const projectsPath = resolve(root, 'data', 'projects.json');
const imagesDir = resolve(root, 'images');
const privateDir = resolve(imagesDir, 'private');
const soundsDir = resolve(root, 'sounds');

const MODULES = ['design', 'furniture', 'engineering', 'music', 'art'];
const CONVERTIBLE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tiff', '.tif', '.gif']);
const STATUSES = ['draft', 'published', 'locked'];
const SURFACES = ['landing', 'work/engineering', 'work/product', 'own/furniture', 'own/editions'];
const PLAINTEXT_FIELDS = ['title', 'subtitle', 'slug', 'date', 'tags', 'company', 'description', 'media'];

// Fields a partial lock can hide. Media paths are nested; everything else is a
// top-level key. id / module / status stay plaintext — they are what makes the
// entry still show up in the archive as "something is here".
const LOCKABLE_FIELDS = [
  'title', 'subtitle', 'date', 'tags', 'company', 'description',
  'media.cover', 'media.gallery', 'media.audio',
];
const MEDIA_FIELDS = new Set(['media.cover', 'media.gallery', 'media.audio']);

const MIME_BY_EXT = {
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.ogv': 'video/ogg', '.m4v': 'video/mp4', '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

function mimeOf(relPath) {
  return MIME_BY_EXT[extname(relPath).toLowerCase()] || 'application/octet-stream';
}

const MODULE_SUFFIX = {
  design: 'DSG',
  furniture: 'FUR',
  engineering: 'ENG',
  music: 'MUS',
  art: 'ART',
};

async function loadSharp() {
  try {
    const req = createRequire(import.meta.url);
    return req('sharp');
  } catch {
    console.error('sharp not installed — run: npm install sharp');
    exit(1);
  }
}

function toAvifPath(p) {
  const ext = extname(p).toLowerCase();
  return CONVERTIBLE_EXTS.has(ext) ? p.slice(0, -ext.length) + '.avif' : p;
}

async function loadProjects() {
  const text = await readFile(projectsPath, 'utf8');
  return JSON.parse(text);
}

async function saveProjects(projects) {
  const text = JSON.stringify(projects, null, 2) + '\n';
  await writeFile(projectsPath, text, 'utf8');
}

async function fileExists(relPath) {
  if (!relPath) return true;
  try {
    await access(resolve(root, relPath), constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

// Turn a user-typed path (absolute, ~-relative, or relative to the repo
// root) into an absolute path. Strips wrapping quotes, which Windows
// "Copy as path" adds (e.g. "C:\Users\me\hello.svg").
function resolveSource(input) {
  let p = String(input).trim();

  // Remove one layer of wrapping quotes
  if (
      (p.startsWith('"') && p.endsWith('"')) ||
      (p.startsWith("'") && p.endsWith("'"))
  ) {
    p = p.slice(1, -1);
  }

  // Undo common shell escaping from pasted paths
  // Handles things like: \ , \~, \", \'
  p = p.replace(/\\([ "\\'`$&(){}[\];<>|!?*~])/g, '$1');

  if (p === '~') p = homedir();
  else if (p.startsWith('~/')) p = resolve(homedir(), p.slice(2));

  return isAbsolute(p) ? p : resolve(root, p);
}

// Decide what to do with a media source the user pointed at. Files that
// already live inside images/ are kept where they are (so existing art can
// be reused); anything else is copied into images/ under a name derived
// from the project id (e.g. MUS-003.svg, MUS-003-1.avif). Returns a plan:
//   { rel }                    — already in images/, reference as-is
//   { rel, src, dest, copy }   — copy src -> dest, then reference rel
async function planMediaImport(input, destBase) {
  const abs = resolveSource(input);
  try {
    await access(abs, constants.R_OK);
  } catch {
    throw new Error(`media source not found or unreadable: ${input}`);
  }
  // Already inside images/: reuse the existing file, no copy.
  const within = relative(imagesDir, abs);
  if (within && !within.startsWith('..') && !isAbsolute(within)) {
    return { rel: relative(root, abs) };
  }
  const ext = extname(abs).toLowerCase();
  const destExt = CONVERTIBLE_EXTS.has(ext) ? '.avif' : ext;
  const dest = resolve(imagesDir, `${destBase}${destExt}`);
  return { rel: relative(root, dest), src: abs, dest, copy: true };
}

// Validate every copy plan up front (no overwrites, no two sources landing
// on the same name), then copy. Doing the checks before any copy keeps a
// failed import from leaving half the files in place.
async function runMediaImports(plans) {
  const copies = plans.filter(p => p.copy);
  if (!copies.length) return;
  const seen = new Set();
  for (const p of copies) {
    if (seen.has(p.dest)) {
      throw new Error(`two media sources map to the same file: ${p.rel}`);
    }
    seen.add(p.dest);
    if (await fileExists(p.rel)) {
      throw new Error(`destination already exists: ${p.rel} (remove or rename it first)`);
    }
  }
  await mkdir(imagesDir, { recursive: true });
  for (const p of copies) {
    const srcExt = extname(p.src).toLowerCase();
    if (CONVERTIBLE_EXTS.has(srcExt)) {
      const sharp = await loadSharp();
      await sharp(p.src).avif({ quality: 75 }).toFile(p.dest);
      console.log(`  converted ${p.src} -> ${p.rel}`);
    } else {
      await copyFile(p.src, p.dest);
      console.log(`  copied ${p.src} -> ${p.rel}`);
    }
  }
}

// The set of field paths a partial lock has moved into the private block.
function hiddenSet(p) {
  const h = p && p.private && p.private.hidden;
  return new Set(Array.isArray(h) ? h : []);
}

// Read/clear a possibly-nested field path ("company", "media.cover").
function getField(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

// Blank out a hidden field in place. Media slots keep their shape (the renderer
// expects media.cover/gallery/audio to exist); other fields are removed.
function clearField(obj, path) {
  if (path === 'media.gallery') { obj.media = obj.media || {}; obj.media.gallery = []; return; }
  if (path.startsWith('media.')) {
    obj.media = obj.media || {};
    obj.media[path.slice('media.'.length)] = null;
    return;
  }
  delete obj[path];
}

function isBlankField(v) {
  if (Array.isArray(v)) return v.length === 0;
  return v === undefined || v === null || v === '';
}

function validatePrivate(p, where, hidden) {
  const errors = [];
  const pv = p && p.private;
  if (pv === undefined) return errors;

  if (!pv || typeof pv !== 'object' || Array.isArray(pv)) {
    errors.push(`${where}: "private" must be an object`);
    return errors;
  }
  if (p.status === 'locked') {
    errors.push(`${where}: a fully locked entry cannot also have a "private" block`);
    return errors;
  }
  if (!Array.isArray(pv.hidden) || pv.hidden.length === 0) {
    errors.push(`${where}: private.hidden must be a non-empty array of field paths`);
  } else {
    for (const path of pv.hidden) {
      if (!LOCKABLE_FIELDS.includes(path)) {
        errors.push(`${where}: private.hidden entry "${path}" not in ${LOCKABLE_FIELDS.join(', ')}`);
        continue;
      }
      // A hidden field must actually be gone from the plaintext, or the lock
      // is decorative — the value would still ship to every visitor.
      if (!isBlankField(getField(p, path), path)) {
        errors.push(`${where}: "${path}" is hidden but still present in plaintext`);
      }
    }
  }
  for (const k of ['iv', 'ciphertext']) {
    if (typeof pv[k] !== 'string' || !pv[k].length) {
      errors.push(`${where}: private.${k} missing or empty`);
    }
  }
  // No key ring means nobody — including you — can ever open it again.
  if (!Array.isArray(pv.keys) || pv.keys.length === 0) {
    errors.push(`${where}: private.keys is empty — the entry could never be opened again`);
  } else {
    const labels = new Set();
    pv.keys.forEach((slot, si) => {
      if (!isValidKeySlot(slot)) {
        errors.push(`${where}: private.keys[${si}] is missing label/salt/iv/wrapped or has non-base64 values`);
        return;
      }
      if (labels.has(slot.label)) {
        errors.push(`${where}: duplicate access-code label "${slot.label}"`);
      }
      labels.add(slot.label);
    });
  }

  const pm = pv.media || {};
  for (const path of ['media.cover', 'media.audio']) {
    const key = path.slice('media.'.length);
    const isHidden = hidden.has(path);
    if (isHidden && pm[key] == null) {
      errors.push(`${where}: "${path}" is hidden but private.media.${key} is missing`);
    }
    if (!isHidden && pm[key] != null) {
      errors.push(`${where}: private.media.${key} is set but "${path}" is not in private.hidden`);
    }
    if (pm[key] != null) errors.push(...validateEncRef(pm[key], `${where}: private.media.${key}`));
  }
  if (hidden.has('media.gallery')) {
    if (!Array.isArray(pm.gallery) || pm.gallery.length === 0) {
      errors.push(`${where}: "media.gallery" is hidden but private.media.gallery is empty`);
    } else {
      pm.gallery.forEach((ref, gi) => {
        errors.push(...validateEncRef(ref, `${where}: private.media.gallery[${gi}]`));
      });
    }
  } else if (Array.isArray(pm.gallery) && pm.gallery.length) {
    errors.push(`${where}: private.media.gallery is set but "media.gallery" is not in private.hidden`);
  }
  return errors;
}

// One encrypted media file: { path, iv, mime }. The path must sit inside
// images/private/ so the encrypted blobs never mix with the public media.
function validateEncRef(ref, where) {
  const errors = [];
  if (!ref || typeof ref !== 'object') {
    errors.push(`${where}: must be an object with path/iv/mime`);
    return errors;
  }
  for (const k of ['path', 'iv', 'mime']) {
    if (typeof ref[k] !== 'string' || !ref[k].length) errors.push(`${where}.${k} missing or empty`);
  }
  if (typeof ref.path === 'string' && !ref.path.startsWith('images/private/')) {
    errors.push(`${where}.path must live under images/private/`);
  }
  return errors;
}

function validateEntry(p, idx, ids, slugs) {
  const errors = [];
  const where = `[${idx}] ${p && p.id ? p.id : '(no id)'}`;

  if (p.id) {
    if (ids.has(p.id)) errors.push(`${where}: duplicate id "${p.id}"`);
    ids.add(p.id);
  }
  if (p.module && !MODULES.includes(p.module)) {
    errors.push(`${where}: module "${p.module}" not in ${MODULES.join(', ')}`);
  }
  if (p.status && !STATUSES.includes(p.status)) {
    errors.push(`${where}: status "${p.status}" not in ${STATUSES.join(', ')}`);
  }

  if (p.status === 'locked') {
    // Locked entries: only id/module/status/lock; no plaintext fields.
    for (const k of ['id', 'module', 'status', 'lock']) {
      if (p[k] === undefined || p[k] === null || p[k] === '') {
        errors.push(`${where}: missing required field "${k}"`);
      }
    }
    for (const k of PLAINTEXT_FIELDS) {
      if (p[k] !== undefined) {
        errors.push(`${where}: locked entry must not have plaintext field "${k}"`);
      }
    }
    if (p.forSale !== undefined) {
      errors.push(`${where}: locked entry must not have "forSale" (would leak that something is being sold)`);
    }
    if (p.surface !== undefined) {
      errors.push(`${where}: locked entry must not have "surface" (would leak existence on a middle-layer page)`);
    }
    if (p.lock !== undefined && !isValidLockBlob(p.lock)) {
      errors.push(`${where}: lock blob is missing salt/iv/ciphertext or has non-base64 values`);
    }
    return errors;
  }

  // Plaintext entries (draft / published), including partially-locked ones
  const hidden = hiddenSet(p);
  for (const k of ['id', 'title', 'module', 'status', 'media']) {
    if (hidden.has(k)) continue;   // moved into the private block on purpose
    if (p[k] === undefined || p[k] === null || p[k] === '') {
      errors.push(`${where}: missing required field "${k}"`);
    }
  }
  errors.push(...validatePrivate(p, where, hidden));
  if (p.slug) {
    if (slugs.has(p.slug)) errors.push(`${where}: duplicate slug "${p.slug}"`);
    slugs.add(p.slug);
  }
  if (p.date != null && typeof p.date !== 'string') {
    errors.push(`${where}: date must be an ISO string or null`);
  }
  if (p.tags != null && !Array.isArray(p.tags)) {
    errors.push(`${where}: tags must be an array`);
  }
  if (p.subtitle != null && typeof p.subtitle !== 'string') {
    errors.push(`${where}: subtitle must be a string or null`);
  }
  if (p.company != null && typeof p.company !== 'string') {
    errors.push(`${where}: company must be a string or null`);
  }
  // The renderer sorts on `order` arithmetically. A string sorts correctly only
  // by coercion, so catch it here rather than let it work by accident.
  if (p.order != null && !Number.isInteger(p.order)) {
    errors.push(`${where}: order must be an integer or null (got ${JSON.stringify(p.order)})`);
  }
  if (p.lock !== undefined) {
    errors.push(`${where}: non-locked entry has a "lock" field (run \`unlock\` to clear it)`);
  }
  if (p.forSale !== undefined) {
    const fs = p.forSale;
    if (!fs || typeof fs !== 'object') {
      errors.push(`${where}: forSale must be an object with at least a "url"`);
    } else {
      if (typeof fs.url !== 'string' || !fs.url.startsWith('https://')) {
        errors.push(`${where}: forSale.url must be an https URL`);
      }
      if (fs.price != null && typeof fs.price !== 'string') {
        errors.push(`${where}: forSale.price must be a string (display only)`);
      }
      if (fs.note != null && typeof fs.note !== 'string') {
        errors.push(`${where}: forSale.note must be a string`);
      }
    }
  }
  if (p.surface !== undefined) {
    if (!Array.isArray(p.surface)) {
      errors.push(`${where}: surface must be an array of strings`);
    } else {
      for (const s of p.surface) {
        if (!SURFACES.includes(s)) {
          errors.push(`${where}: surface value "${s}" not in ${SURFACES.join(', ')}`);
        }
      }
    }
  }

  const m = p.media || {};
  if (m.gallery != null) {
    if (!Array.isArray(m.gallery)) {
      errors.push(`${where}: media.gallery must be an array`);
    } else {
      m.gallery.forEach((g, gi) => {
        if (!g || typeof g !== 'object' || !g.src) {
          errors.push(`${where}: media.gallery[${gi}] missing "src"`);
        }
      });
    }
  }
  if (m.audio != null && m.waveIndex == null) {
    errors.push(`${where}: media.audio set but media.waveIndex is null`);
  }
  return errors;
}

async function validateMediaPaths(projects) {
  const missing = [];
  for (const p of projects) {
    if (p.status === 'locked') continue; // paths are inside the encrypted blob
    const m = p.media || {};
    const paths = [];
    if (m.cover) paths.push(m.cover);
    if (m.audio) paths.push(m.audio);
    if (Array.isArray(m.gallery)) {
      for (const g of m.gallery) if (g && g.src) paths.push(g.src);
    }
    // Encrypted media for partially-locked entries. The plaintext originals
    // are gone from disk; these .enc blobs are what the browser fetches.
    const pm = (p.private && p.private.media) || {};
    if (pm.cover) paths.push(pm.cover.path);
    if (pm.audio) paths.push(pm.audio.path);
    if (Array.isArray(pm.gallery)) {
      for (const ref of pm.gallery) if (ref && ref.path) paths.push(ref.path);
    }
    for (const rel of paths) {
      if (!(await fileExists(rel))) missing.push(`[${p.id}] missing on disk: ${rel}`);
    }
  }
  return missing;
}

async function cmdValidate() {
  const projects = await loadProjects();
  if (!Array.isArray(projects)) {
    console.error('projects.json is not an array');
    exit(1);
  }
  const ids = new Set();
  const slugs = new Set();
  const errors = [];
  projects.forEach((p, i) => errors.push(...validateEntry(p, i, ids, slugs)));
  const missing = await validateMediaPaths(projects);
  errors.push(...missing);

  if (errors.length) {
    console.error(`validation failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
    for (const e of errors) console.error('  - ' + e);
    exit(1);
  }
  console.log(`ok — ${projects.length} project${projects.length === 1 ? '' : 's'} validated`);
}

function slugify(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function nextId(projects, module) {
  const re = /^(\d{3})-[A-Z]{3}$/;
  const used = projects
    .map(p => (p.id || '').match(re))
    .filter(Boolean)
    .map(m => parseInt(m[1], 10));
  const n = used.length ? Math.max(...used) + 1 : 1;
  return `${String(n).padStart(3, '0')}-${MODULE_SUFFIX[module]}`;
}

// Find the next free numeric suffix for a project's gallery files. Scans
// images/ for any file named `<id>-<n>.<ext>` and returns max(n)+1, so a new
// image never overwrites an existing one regardless of where it is inserted
// in the gallery array (file names are stable; array order is independent).
async function nextMediaIndex(id) {
  let names = [];
  try {
    names = await readdir(imagesDir);
  } catch {
    return 1;
  }
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}-(\\d+)\\.`);
  let max = 0;
  for (const name of names) {
    const m = name.match(re);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

// Line-queue prompter that handles EOF cleanly (so the script doesn't
// hang when stdin closes mid-prompt — works for both interactive use
// and piped input).
function makePrompter() {
  const queue = [];
  let pending = null;
  let closed = false;

  const rl = createInterface({ input: stdin, output: stdout });
  rl.on('line', line => {
    if (pending) {
      const r = pending; pending = null; r(line);
    } else {
      queue.push(line);
    }
  });
  rl.on('close', () => {
    closed = true;
    if (pending) { const r = pending; pending = null; r(null); }
  });

  const readLine = () => new Promise(resolve => {
    if (queue.length) return resolve(queue.shift());
    if (closed) return resolve(null);
    pending = resolve;
  });

  const ask = async (q, def) => {
    stdout.write(def != null ? `${q} [${def}] ` : `${q} `);
    const line = await readLine();
    if (line === null) {
      rl.close();
      throw new Error('input closed before prompt was answered');
    }
    const trimmed = line.trim();
    return trimmed || (def ?? '');
  };

  return { ask, close: () => rl.close() };
}

async function cmdAdd() {
  const projects = await loadProjects();
  const { ask, close } = makePrompter();

  try {
    console.log(`\nmodules: ${MODULES.join(' / ')}`);
    let module = '';
    while (!MODULES.includes(module)) {
      module = (await ask('module:')).toLowerCase();
    }

    const suggestedId = nextId(projects, module);
    const id = (await ask('id:', suggestedId)) || suggestedId;

    const title = await ask('title:');
    const subtitle = await ask('subtitle / second title (blank for none):');
    const slug = (await ask('slug:', slugify(title))) || slugify(title);
    const date = await ask('date (YYYY or YYYY-MM, blank for none):');
    const tagsRaw = await ask('tags (comma-separated, blank for none):');
    const tags = tagsRaw ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : [];

    // Add only supports plaintext statuses; use `lock <id>` afterwards.
    const status = (await ask('status (draft/published):', 'published')) || 'published';
    const company = await ask('company / customer (blank for none):');
    const description = await ask('description (single line, use \\n for breaks):');

    // Cover + gallery accept a path to a file anywhere on disk; the file is
    // copied into images/ and renamed after the id (existing images/ files
    // are referenced in place). Audio stays a plain path into sounds/.
    const coverRaw = await ask('media.cover (file to copy into images/, or blank):');
    const audio = (await ask('media.audio (path or blank):')) || null;
    let waveIndex = null;
    if (audio) {
      const wi = await ask('media.waveIndex (0–9):', '0');
      waveIndex = Number.isFinite(parseInt(wi, 10)) ? parseInt(wi, 10) : 0;
    }
    const galleryRaw = await ask('media.gallery (comma-separated files to copy into images/, blank for none):');
    const gallerySources = galleryRaw
      ? galleryRaw.split(',').map(s => s.trim()).filter(Boolean)
      : [];

    close();

    // Plan all media imports before touching disk, then copy. Cover lands at
    // images/<id>.<ext>; gallery items at images/<id>-1.<ext>, -2, …
    const plans = [];
    let cover = null;
    let coverPlan = null;
    if (coverRaw) {
      const plan = await planMediaImport(coverRaw, id);
      cover = plan.rel;
      coverPlan = plan;
      plans.push(plan);
    }
    const gallery = [];
    for (let i = 0; i < gallerySources.length; i++) {
      const plan = await planMediaImport(gallerySources[i], `${id}-${i + 1}`);
      gallery.push({ src: plan.rel, alt: title });
      plans.push(plan);
    }
    await runMediaImports(plans);

    // Equalize an SVG cover's on-screen size to match the rest of the grid by
    // reframing its viewBox to a consistent fraction of visible ink. Only a
    // freshly copied SVG is touched — a reused images/ file is left as-is.
    if (coverPlan && coverPlan.copy && /\.svg$/i.test(coverPlan.dest)) {
      try {
        const r = await normalizeCoverSvg(coverPlan.dest);
        if (!r.skipped) console.log(`  equalized cover size -> viewBox="${r.viewBox}"`);
      } catch (err) {
        console.log(`  note: could not equalize cover size (${err.message}); using it as supplied`);
      }
    }

    const entry = {
      id,
      slug,
      title,
      ...(subtitle ? { subtitle } : {}),
      date: date || null,
      module,
      tags,
      status,
      order: null,
      ...(company ? { company } : {}),
      description: description.replace(/\\n/g, '\n'),
      media: { cover, gallery, audio, waveIndex },
    };

    projects.push(entry);
    await saveProjects(projects);
    console.log(`\nappended ${id} — ${title}`);
    console.log('run `node scripts/projects.mjs validate` to confirm');
  } catch (err) {
    close();
    throw err;
  }
}

// Add one image to an existing project's gallery. The source file can live
// anywhere on disk; convertible formats are re-encoded to AVIF and the file is
// copied into images/ under a non-colliding `<id>-<n>` name. The user chooses
// where in the gallery the new entry is inserted.
async function cmdAddImage(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs add-image <id>');
  const projects = await loadProjects();
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) throw new Error(`no entry with id "${id}"`);
  const p = projects[i];
  if (p.status === 'locked') {
    throw new Error(`entry "${id}" is locked — run \`unlock ${id}\` first`);
  }
  if (hiddenSet(p).has('media.gallery')) {
    throw new Error(`entry "${id}" has a hidden gallery — run \`reveal ${id}\` first`);
  }

  p.media = p.media || {};
  const gallery = Array.isArray(p.media.gallery) ? p.media.gallery : [];

  console.log(`\n${id} — ${p.title || ''}`);
  if (gallery.length) {
    console.log('current gallery:');
    gallery.forEach((g, gi) => console.log(`  ${gi + 1}. ${g.src}`));
  } else {
    console.log('current gallery: (empty)');
  }

  const { ask, close } = makePrompter();
  try {
    const fileRaw = await ask('image to add (file to copy into images/):');
    if (!fileRaw) { close(); console.log('Aborted — no file given.'); exit(0); }

    // Position is 1-based; default appends to the end.
    const end = gallery.length + 1;
    const posRaw = await ask(`insert at position (1–${end}):`, String(end));
    let pos = parseInt(posRaw, 10);
    if (!Number.isFinite(pos)) pos = end;
    pos = Math.min(Math.max(pos, 1), end);

    const alt = await ask('alt text (blank for none):');
    close();

    // Copy/convert into images/ under the next free `<id>-<n>` name.
    const index = await nextMediaIndex(id);
    const plan = await planMediaImport(fileRaw, `${id}-${index}`);
    await runMediaImports([plan]);

    const item = { src: plan.rel, alt: alt || '' };
    gallery.splice(pos - 1, 0, item);
    p.media.gallery = gallery;

    // Re-validate the whole array before saving.
    const ids = new Set(), slugs = new Set(), errs = [];
    projects.forEach((proj, idx) => errs.push(...validateEntry(proj, idx, ids, slugs)));
    if (errs.length) {
      console.error('validation errors after adding image (NOT saved):');
      for (const e of errs) console.error('  - ' + e);
      exit(1);
    }
    await saveProjects(projects);
    console.log(`\nadded ${plan.rel} to ${id} at position ${pos}`);
    console.log('run `node scripts/projects.mjs validate` to confirm');
  } catch (err) {
    close();
    throw err;
  }
}

// Remove one image from an existing project's gallery. Drops the entry from
// the array and deletes the file from disk — unless another entry (this
// project's cover or any other gallery item, here or in another project) still
// references the same path, in which case the file is kept.
async function cmdRemoveImage(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs remove-image <id>');
  const projects = await loadProjects();
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) throw new Error(`no entry with id "${id}"`);
  const p = projects[i];
  if (p.status === 'locked') {
    throw new Error(`entry "${id}" is locked — run \`unlock ${id}\` first`);
  }
  if (hiddenSet(p).has('media.gallery')) {
    throw new Error(`entry "${id}" has a hidden gallery — run \`reveal ${id}\` first`);
  }

  const gallery = Array.isArray(p.media && p.media.gallery) ? p.media.gallery : [];
  if (!gallery.length) {
    console.log(`${id} has no gallery images to remove.`);
    exit(0);
  }

  console.log(`\n${id} — ${p.title || ''}`);
  console.log('current gallery:');
  gallery.forEach((g, gi) => console.log(`  ${gi + 1}. ${g.src}`));

  const { ask, close } = makePrompter();
  try {
    const posRaw = await ask(`remove which position (1–${gallery.length})?`);
    const pos = parseInt(posRaw, 10);
    if (!Number.isFinite(pos) || pos < 1 || pos > gallery.length) {
      close();
      console.log('Aborted — invalid position.');
      exit(0);
    }
    const target = gallery[pos - 1];
    const answer = await ask(`Remove ${target.src} from ${id}? Type "yes" to confirm:`);
    close();
    if (answer.trim().toLowerCase() !== 'yes') { console.log('Aborted.'); exit(0); }

    gallery.splice(pos - 1, 1);
    p.media.gallery = gallery;

    // Re-validate before saving.
    const ids = new Set(), slugs = new Set(), errs = [];
    projects.forEach((proj, idx) => errs.push(...validateEntry(proj, idx, ids, slugs)));
    if (errs.length) {
      console.error('validation errors after removing image (NOT saved):');
      for (const e of errs) console.error('  - ' + e);
      exit(1);
    }
    await saveProjects(projects);
    console.log(`  removed ${target.src} from ${id}`);

    // Only delete the file if nothing else still points at it.
    const stillUsed = projects.some(proj => {
      const m = proj.media || {};
      if (m.cover === target.src) return true;
      if (Array.isArray(m.gallery)) {
        return m.gallery.some(g => g && g.src === target.src);
      }
      return false;
    });
    if (stillUsed) {
      console.log(`  kept ${target.src} on disk (still referenced elsewhere)`);
    } else {
      try {
        await unlink(resolve(root, target.src));
        console.log(`  deleted ${target.src}`);
      } catch (err) {
        if (err.code === 'ENOENT') console.warn(`  (already gone) ${target.src}`);
        else console.warn(`  could not delete ${target.src}: ${err.message}`);
      }
    }
    console.log(`\nDone. Commit the changes to deploy.`);
  } catch (err) {
    close();
    throw err;
  }
}

async function cmdLock(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs lock <id>');
  const projects = await loadProjects();
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) throw new Error(`no entry with id "${id}"`);
  const p = projects[i];
  if (p.status === 'locked') throw new Error(`entry "${id}" is already locked`);
  if (p.private) {
    throw new Error(`entry "${id}" has hidden fields — run \`reveal ${id}\` first (a full lock would orphan its encrypted media)`);
  }

  const { ask, close } = makePrompter();
  try {
    const pass1 = await ask('passphrase (>= 8 chars):');
    if (pass1.length < 8) throw new Error('passphrase too short — refusing');
    const pass2 = await ask('confirm passphrase:');
    if (pass1 !== pass2) throw new Error('passphrases do not match');
    close();

    const plaintext = {};
    for (const k of PLAINTEXT_FIELDS) {
      if (p[k] !== undefined) plaintext[k] = p[k];
    }
    const lock = await encrypt(plaintext, pass1);

    projects[i] = { id: p.id, module: p.module, status: 'locked', lock };
    await saveProjects(projects);
    console.log(`\nlocked ${id} — ${Object.keys(plaintext).length} fields encrypted`);
    console.log('the passphrase is NOT stored anywhere; if you forget it, the data is gone.');
  } catch (err) {
    close();
    throw err;
  }
}

async function cmdUnlock(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs unlock <id>');
  const projects = await loadProjects();
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) throw new Error(`no entry with id "${id}"`);
  const p = projects[i];
  if (p.status !== 'locked') throw new Error(`entry "${id}" is not locked`);
  if (!isValidLockBlob(p.lock)) throw new Error(`entry "${id}" has a malformed lock blob`);

  const { ask, close } = makePrompter();
  try {
    const pass = await ask('passphrase:');
    close();
    let plaintext;
    try {
      plaintext = await decrypt(p.lock, pass);
    } catch {
      throw new Error('wrong passphrase (or corrupted lock blob)');
    }
    projects[i] = { id: p.id, module: p.module, status: 'published', ...plaintext };
    await saveProjects(projects);
    console.log(`\nunlocked ${id} — plaintext restored`);
  } catch (err) {
    close();
    throw err;
  }
}

// --- Partial locks -------------------------------------------------------
// `hide` moves chosen fields of a published entry behind one or more access
// codes; the entry keeps rendering in the archive with placeholders in place of
// what it is hiding. `grant` / `revoke` manage the codes, `reveal` undoes the
// whole thing. See the envelope-encryption notes in scripts/lockbox.mjs.

function randomEncName() {
  return `images/private/${randomBytes(16).toString('hex')}.enc`;
}

// Codes generated for the user (hide / rotation). Crockford's base32 alphabet:
// no i, l, o or u, so 0/1 can't be misread and nothing spells anything. Being
// exactly 32 symbols matters — masking a random byte with & 31 is uniform,
// where % 31 would quietly favour the first eight symbols. 16 chars = 80 bits.
function generateCode() {
  const alphabet = '0123456789abcdefghjkmnpqrstvwxyz';
  return Array.from(randomBytes(16), b => alphabet[b & 31]).join('');
}

// One salt per access-code label, shared across every entry that label opens,
// so the browser derives one key per code instead of one per entry.
function findSaltForLabel(projects, label) {
  for (const p of projects) {
    for (const slot of (p.private && p.private.keys) || []) {
      if (slot.label === label) return slot.salt;
    }
  }
  return null;
}

function pathStillUsed(projects, rel) {
  return projects.some(p => {
    const m = p.media || {};
    if (m.cover === rel || m.audio === rel) return true;
    return Array.isArray(m.gallery) && m.gallery.some(g => g && g.src === rel);
  });
}

// Rebuild an entry with its original top-level key order, so revealing a hidden
// field puts it back where it was and the JSON diff stays clean.
function reorderEntry(entry, order) {
  if (!Array.isArray(order)) return entry;
  const out = {};
  for (const k of order) if (entry[k] !== undefined) out[k] = entry[k];
  for (const k of Object.keys(entry)) if (out[k] === undefined) out[k] = entry[k];
  return out;
}

async function saveValidated(projects, what) {
  const ids = new Set(), slugs = new Set(), errs = [];
  projects.forEach((p, i) => errs.push(...validateEntry(p, i, ids, slugs)));
  if (errs.length) {
    console.error(`validation errors after ${what} (NOT saved):`);
    for (const e of errs) console.error('  - ' + e);
    exit(1);
  }
  await saveProjects(projects);
}

function requireEntry(projects, id) {
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) throw new Error(`no entry with id "${id}"`);
  return i;
}

function parseIds(arg) {
  const ids = String(arg || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!ids.length) throw new Error('no project id given');
  return ids;
}

// Ask for a code twice and refuse anything short enough to brute-force. The
// encrypted bytes ship to every visitor, so the code is the only defence.
async function askNewCode(ask, label) {
  const c1 = await ask(`access code for "${label}" (>= 10 chars, blank to generate one):`);
  if (!c1) {
    const generated = generateCode();
    console.log(`  generated code for "${label}": ${generated}`);
    return generated;
  }
  if (c1.length < 10) throw new Error('access code too short (>= 10 chars) — refusing');
  const c2 = await ask('confirm access code:');
  if (c1 !== c2) throw new Error('access codes do not match');
  return c1;
}

async function cmdHide(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs hide <id>');
  const projects = await loadProjects();
  const i = requireEntry(projects, id);
  const p = projects[i];
  if (p.status === 'locked') throw new Error(`entry "${id}" is fully locked — run \`unlock ${id}\` first`);
  if (p.private) throw new Error(`entry "${id}" already has hidden fields — run \`reveal ${id}\` first, or \`grant\` to add a code`);

  // Only offer fields this entry actually has something in.
  const available = LOCKABLE_FIELDS.filter(path => !isBlankField(getField(p, path), path));
  if (!available.length) throw new Error(`entry "${id}" has no fields worth hiding`);

  console.log(`\n${id} — ${p.title || ''}`);
  console.log('fields you can hide:');
  available.forEach((path, n) => {
    const v = getField(p, path);
    const preview = path === 'media.gallery' ? `${v.length} item(s)`
      : Array.isArray(v) ? v.join(', ')
      : String(v).replace(/\s+/g, ' ').slice(0, 60);
    console.log(`  ${n + 1}. ${path}  —  ${preview}`);
  });

  const { ask, close } = makePrompter();
  try {
    const pick = await ask('hide which (numbers or field names, comma-separated, or "all"):');
    let chosen;
    if (pick.trim().toLowerCase() === 'all') {
      chosen = available.slice();
    } else {
      // Names as well as numbers: the numbering depends on which fields this
      // entry happens to have, so a caller working from a script can say
      // "media.cover,description" and not have to count.
      chosen = [...new Set(pick.split(',').map(s => s.trim()).filter(Boolean))].map(token => {
        if (/^\d+$/.test(token)) {
          const n = parseInt(token, 10);
          if (n < 1 || n > available.length) throw new Error(`no field numbered ${n}`);
          return available[n - 1];
        }
        if (!available.includes(token)) {
          throw new Error(`"${token}" is not a field you can hide on ${id} (have: ${available.join(', ')})`);
        }
        return token;
      });
    }
    if (!chosen.length) throw new Error('nothing selected');

    const label = await ask('label for the first access code (e.g. a client name):', 'default');
    const code = await askNewCode(ask, label);
    close();

    const cek = generateContentKey();
    const plain = { __order: Object.keys(p) };

    // Encrypt each hidden media file into images/private/<random>.enc and
    // remember where it came from so `reveal` can put it back.
    const encMedia = { cover: null, gallery: [], audio: null };
    const originals = {};
    const toDelete = [];
    if (chosen.some(c => MEDIA_FIELDS.has(c))) await mkdir(privateDir, { recursive: true });

    for (const path of chosen) {
      if (!MEDIA_FIELDS.has(path)) continue;
      const key = path.slice('media.'.length);
      if (key === 'gallery') {
        originals.gallery = [];
        for (const g of p.media.gallery) {
          const ref = await encryptMediaFile(g.src, cek);
          encMedia.gallery.push(ref);
          originals.gallery.push({ src: g.src, alt: g.alt || '' });
          toDelete.push(g.src);
          console.log(`  encrypted ${g.src} -> ${ref.path}`);
        }
      } else {
        const rel = p.media[key];
        const ref = await encryptMediaFile(rel, cek);
        encMedia[key] = ref;
        originals[key] = rel;
        toDelete.push(rel);
        console.log(`  encrypted ${rel} -> ${ref.path}`);
      }
    }
    if (Object.keys(originals).length) plain.media = originals;
    for (const path of chosen) {
      if (!MEDIA_FIELDS.has(path)) plain[path] = getField(p, path);
    }

    const { iv, ciphertext } = await encryptJson(plain, cek);
    const slot = await wrapContentKey(cek, code, label, findSaltForLabel(projects, label));

    for (const path of chosen) clearField(p, path);
    p.private = { hidden: chosen, iv, ciphertext, media: encMedia, keys: [slot] };

    await saveValidated(projects, 'hiding fields');
    console.log(`\nhid ${chosen.length} field(s) on ${id}: ${chosen.join(', ')}`);

    // Only now remove the plaintext originals — and only if nothing else
    // still points at them.
    for (const rel of toDelete) {
      if (pathStillUsed(projects, rel)) {
        console.log(`  kept ${rel} on disk (still referenced elsewhere)`);
        continue;
      }
      try {
        await unlink(resolve(root, rel));
        console.log(`  deleted plaintext ${rel}`);
      } catch (err) {
        if (err.code === 'ENOENT') console.warn(`  (already gone) ${rel}`);
        else console.warn(`  could not delete ${rel}: ${err.message}`);
      }
    }
    console.log(`\naccess code label: "${label}". The code itself is NOT stored anywhere.`);
    console.log('lose every code for this entry and the hidden fields and their files are gone.');
  } catch (err) {
    close();
    throw err;
  }
}

async function encryptMediaFile(rel, cek) {
  const bytes = await readFile(resolve(root, rel));
  const { iv, data } = await encryptBytes(bytes, cek);
  const encRel = randomEncName();
  await writeFile(resolve(root, encRel), data);
  return { path: encRel, iv, mime: mimeOf(rel) };
}

// Recover an entry's content key from any code the user can supply.
async function openEntry(p, code) {
  if (!p.private) throw new Error(`entry "${p.id}" has no hidden fields`);
  const cek = await openKeyRing(p.private.keys, code);
  if (!cek) throw new Error(`that code does not open "${p.id}"`);
  return cek;
}

async function cmdGrant(idArg) {
  if (!idArg) throw new Error('usage: node scripts/projects.mjs grant <id[,id...]>');
  const ids = parseIds(idArg);
  const projects = await loadProjects();
  const targets = ids.map(id => {
    const p = projects[requireEntry(projects, id)];
    if (!p.private) throw new Error(`entry "${id}" has no hidden fields — run \`hide ${id}\` first`);
    return p;
  });

  const { ask, close } = makePrompter();
  try {
    console.log(`\ngranting access to: ${ids.join(', ')}`);
    const existing = await ask('an access code that already opens these entries:');
    // Prove the caller holds a working code before minting another one.
    const keys = [];
    for (const p of targets) keys.push(await openEntry(p, existing));

    const label = await ask('label for the new access code:');
    if (!label) throw new Error('a label is required');
    for (const p of targets) {
      if ((p.private.keys || []).some(s => s.label === label)) {
        throw new Error(`"${p.id}" already has a code labelled "${label}" — revoke it first`);
      }
    }
    const code = await askNewCode(ask, label);
    close();

    const salt = findSaltForLabel(projects, label);
    for (let n = 0; n < targets.length; n++) {
      targets[n].private.keys.push(await wrapContentKey(keys[n], code, label, salt));
    }
    await saveValidated(projects, 'granting access');
    console.log(`\ngranted "${label}" access to ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}`);
  } catch (err) {
    close();
    throw err;
  }
}

async function cmdRevoke(idArg, label) {
  if (!idArg || !label) throw new Error('usage: node scripts/projects.mjs revoke <id[,id...]> <label>');
  const ids = parseIds(idArg);
  const projects = await loadProjects();
  const targets = ids.map(id => {
    const p = projects[requireEntry(projects, id)];
    if (!p.private) throw new Error(`entry "${id}" has no hidden fields`);
    if (!(p.private.keys || []).some(s => s.label === label)) {
      throw new Error(`"${id}" has no access code labelled "${label}"`);
    }
    if (p.private.keys.length === 1) {
      throw new Error(`"${label}" is the only code for "${id}" — revoking it would lock you out permanently. Grant another code first.`);
    }
    return p;
  });

  const { ask, close } = makePrompter();
  try {
    const answer = await ask(`Revoke "${label}" from ${ids.join(', ')}? Type "yes" to confirm:`);
    if (answer.trim().toLowerCase() !== 'yes') { close(); console.log('Aborted.'); exit(0); }

    // Dropping the slot stops future visitors. Anyone who already downloaded
    // projects.json and the .enc files can still decrypt their copy with the
    // old code — rotating the content key is what makes that copy useless.
    console.log('\nRotating re-encrypts everything under a fresh key, so copies already');
    console.log('downloaded with the old code stop working. It also means every remaining');
    console.log('code has to be re-issued.');
    const rotate = (await ask('rotate the content key? [y/N]:', 'n')).trim().toLowerCase().startsWith('y');

    let newCodes = [];
    if (rotate) {
      const existing = await ask('an access code that still opens these entries:');
      const oldKeys = [];
      for (const p of targets) oldKeys.push(await openEntry(p, existing));

      const survivors = [...new Set(
        targets.flatMap(p => p.private.keys.map(s => s.label).filter(l => l !== label))
      )];
      console.log(`\nremaining labels: ${survivors.join(', ')}`);
      const codeByLabel = {};
      for (const l of survivors) codeByLabel[l] = await askNewCode(ask, l);
      close();

      const saltByLabel = {};
      for (let n = 0; n < targets.length; n++) {
        await rotateEntry(targets[n], oldKeys[n], codeByLabel, saltByLabel);
      }
      newCodes = survivors.map(l => `  ${l}: ${codeByLabel[l]}`);
    } else {
      close();
      for (const p of targets) {
        p.private.keys = p.private.keys.filter(s => s.label !== label);
      }
    }

    await saveValidated(projects, 'revoking access');
    console.log(`\nrevoked "${label}" from ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}`);
    if (rotate) {
      console.log('content key rotated — re-issue these codes:');
      for (const line of newCodes) console.log(line);
    } else {
      console.log(`NOTE: anyone who already saved the encrypted files can still open them`);
      console.log(`      with the old "${label}" code. Re-run with rotation to close that off.`);
    }
  } catch (err) {
    close();
    throw err;
  }
}

// Re-encrypt an entry's hidden fields and media under a fresh content key, then
// rewrap it for each surviving label under its new code. saltByLabel is shared
// across the whole rotation so a label keeps one salt (and so one PBKDF2
// derivation in the browser) across every entry it opens.
async function rotateEntry(p, oldCek, codeByLabel, saltByLabel) {
  const plain = await decryptJson({ iv: p.private.iv, ciphertext: p.private.ciphertext }, oldCek);
  const cek = generateContentKey();

  const pm = p.private.media || {};
  const reencrypt = async (ref) => {
    const bytes = await decryptBytes(ref.iv, await readFile(resolve(root, ref.path)), oldCek);
    const { iv, data } = await encryptBytes(bytes, cek);
    const next = randomEncName();
    await writeFile(resolve(root, next), data);
    await unlink(resolve(root, ref.path)).catch(() => {});
    return { path: next, iv, mime: ref.mime };
  };
  if (pm.cover) pm.cover = await reencrypt(pm.cover);
  if (pm.audio) pm.audio = await reencrypt(pm.audio);
  if (Array.isArray(pm.gallery)) {
    for (let g = 0; g < pm.gallery.length; g++) pm.gallery[g] = await reencrypt(pm.gallery[g]);
  }

  const { iv, ciphertext } = await encryptJson(plain, cek);
  p.private.iv = iv;
  p.private.ciphertext = ciphertext;

  // Fresh salts throughout: the old ones belong to codes that no longer exist.
  const keys = [];
  for (const l of Object.keys(codeByLabel)) {
    if (!p.private.keys.some(s => s.label === l)) continue;
    const slot = await wrapContentKey(cek, codeByLabel[l], l, saltByLabel[l] || null);
    saltByLabel[l] = slot.salt;
    keys.push(slot);
  }
  p.private.keys = keys;
}

async function cmdReveal(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs reveal <id>');
  const projects = await loadProjects();
  const i = requireEntry(projects, id);
  const p = projects[i];
  if (!p.private) throw new Error(`entry "${id}" has no hidden fields`);

  const { ask, close } = makePrompter();
  try {
    const code = await ask('access code:');
    close();
    const cek = await openEntry(p, code);
    const plain = await decryptJson({ iv: p.private.iv, ciphertext: p.private.ciphertext }, cek);

    // Decrypt each .enc back to the path it came from, then drop the blob.
    const pm = p.private.media || {};
    const restore = async (ref, rel) => {
      const bytes = await decryptBytes(ref.iv, await readFile(resolve(root, ref.path)), cek);
      await writeFile(resolve(root, rel), bytes);
      await unlink(resolve(root, ref.path)).catch(() => {});
      console.log(`  restored ${rel}`);
    };
    const om = plain.media || {};
    if (pm.cover && om.cover) { await restore(pm.cover, om.cover); p.media.cover = om.cover; }
    if (pm.audio && om.audio) { await restore(pm.audio, om.audio); p.media.audio = om.audio; }
    if (Array.isArray(pm.gallery) && Array.isArray(om.gallery)) {
      for (let g = 0; g < pm.gallery.length; g++) {
        await restore(pm.gallery[g], om.gallery[g].src);
      }
      p.media.gallery = om.gallery.map(g => ({ src: g.src, alt: g.alt || '' }));
    }
    for (const path of p.private.hidden) {
      if (!MEDIA_FIELDS.has(path)) p[path] = plain[path];
    }

    const order = plain.__order;
    delete p.private;
    projects[i] = reorderEntry(p, order);

    await saveValidated(projects, 'revealing fields');
    console.log(`\nrevealed ${id} — plaintext restored`);

    // Clean up images/private/ if this was the last partially-locked entry.
    if (!projects.some(x => x.private)) {
      try {
        if ((await readdir(privateDir)).length === 0) await rmdir(privateDir);
      } catch {
        // never created, already gone, or not empty — nothing to tidy
      }
    }
  } catch (err) {
    close();
    throw err;
  }
}

async function cmdCodes(id) {
  const projects = await loadProjects();
  const list = id ? [projects[requireEntry(projects, id)]] : projects;
  const withPrivate = list.filter(p => p.private);
  if (!withPrivate.length) {
    console.log(id ? `${id} has no hidden fields.` : 'No entries have hidden fields.');
    return;
  }
  const byLabel = new Map();
  for (const p of withPrivate) {
    console.log(`\n${p.id} — ${p.title || '(title hidden)'}`);
    console.log(`  hidden: ${p.private.hidden.join(', ')}`);
    console.log(`  codes:  ${p.private.keys.map(s => s.label).join(', ')}`);
    for (const s of p.private.keys) {
      byLabel.set(s.label, (byLabel.get(s.label) || []).concat(p.id));
    }
  }
  console.log('\nby label:');
  for (const [label, ids] of byLabel) console.log(`  ${label} -> ${ids.join(', ')}`);
}

async function cmdImport(zipPath) {
  if (!zipPath) {
    console.error('usage: node scripts/projects.mjs import <zipfile>');
    exit(2);
  }

  // adm-zip is an optional dependency — require it lazily so the rest of
  // the CLI works without it installed.
  let AdmZip;
  try {
    const req = createRequire(import.meta.url);
    AdmZip = req('adm-zip');
  } catch {
    console.error('adm-zip not installed — run: npm install adm-zip');
    exit(1);
  }

  const absZip = resolveSource(zipPath);
  try {
    await access(absZip, constants.R_OK);
  } catch {
    throw new Error(`zip not found: ${zipPath}`);
  }

  const zip = new AdmZip(absZip);

  const entryZipEntry = zip.getEntry('entry.json');
  if (!entryZipEntry) throw new Error('zip missing entry.json');
  let entry;
  try {
    entry = JSON.parse(entryZipEntry.getData().toString('utf8'));
  } catch {
    throw new Error('entry.json is not valid JSON');
  }

  // Validate the entry in isolation first.
  const isoErrors = validateEntry(entry, 0, new Set(), new Set());
  if (isoErrors.length) {
    console.error(`entry validation failed (${isoErrors.length} issue${isoErrors.length === 1 ? '' : 's'}):`);
    for (const e of isoErrors) console.error('  - ' + e);
    exit(1);
  }

  // Check id / slug collisions against the live data.
  const projects = await loadProjects();
  if (projects.some(p => p.id === entry.id)) {
    throw new Error(`id "${entry.id}" already exists in projects.json`);
  }
  if (entry.slug && projects.some(p => p.slug === entry.slug)) {
    throw new Error(`slug "${entry.slug}" already exists in projects.json`);
  }

  // Collect media entries from the zip and plan where each one lands.
  const mediaEntries = zip.getEntries().filter(
    ze => !ze.isDirectory && ze.entryName !== 'entry.json'
  );

  await mkdir(imagesDir, { recursive: true });
  await mkdir(soundsDir, { recursive: true });

  const writes = [];
  for (const ze of mediaEntries) {
    const name = ze.entryName; // e.g. 'images/MUS-003.jpg', 'sounds/MUS-003.mp3'
    let dest;
    if (name.startsWith('images/')) {
      dest = resolve(imagesDir, name.slice('images/'.length));
    } else if (name.startsWith('sounds/')) {
      dest = resolve(soundsDir, name.slice('sounds/'.length));
    } else {
      continue;
    }
    const rel = relative(root, dest);
    if (await fileExists(rel)) {
      throw new Error(`destination already exists: ${rel} (remove or rename it first)`);
    }
    writes.push({ ze, dest, rel });
  }

  // All checks pass — write media then update projects.json.
  for (const { ze, dest, rel } of writes) {
    const ext = extname(dest).toLowerCase();
    if (CONVERTIBLE_EXTS.has(ext)) {
      const avifDest = dest.slice(0, -ext.length) + '.avif';
      const sharp = await loadSharp();
      await sharp(ze.getData()).avif({ quality: 75 }).toFile(avifDest);
      console.log(`  converted ${rel} -> ${relative(root, avifDest)}`);
    } else {
      await writeFile(dest, ze.getData());
      console.log(`  wrote ${rel}`);
    }
  }

  // Rewrite media paths in the entry to reflect .avif conversions.
  if (entry.media) {
    if (entry.media.cover) entry.media.cover = toAvifPath(entry.media.cover);
    if (Array.isArray(entry.media.gallery)) {
      entry.media.gallery = entry.media.gallery.map(g =>
        g && g.src ? { ...g, src: toAvifPath(g.src) } : g
      );
    }
  }

  projects.push(entry);
  // Re-validate the full array to catch any collision introduced by a
  // concurrent import or a schema change since the isolated check above.
  const ids = new Set(); const slugs = new Set(); const fullErrors = [];
  projects.forEach((p, i) => fullErrors.push(...validateEntry(p, i, ids, slugs)));
  if (fullErrors.length) {
    console.error('post-import validation failed:');
    for (const e of fullErrors) console.error('  - ' + e);
    exit(1);
  }
  await saveProjects(projects);
  console.log(`\nimported ${entry.id} — ${entry.title}`);
  console.log('run `node scripts/projects.mjs validate` to confirm');
}

// --- Whole-entry web visibility: publish / unpublish ---
// A "draft" entry stays in data/projects.json in full — the record is kept —
// but publishedProjects() in scripts/render.js drops it, so it vanishes from
// every public surface (homepage, archive grid, work feed, shop). This is the
// reversible "take it off the web but keep it on file" switch; unlike a lock it
// involves no encryption. A fully locked entry has no plaintext status to flip,
// so it's refused here — unlock it first.
async function cmdSetStatus(id, target) {
  const verb = target === 'draft' ? 'unpublish' : 'publish';
  if (!id) throw new Error(`usage: node scripts/projects.mjs ${verb} <id>`);

  const projects = await loadProjects();
  const i = requireEntry(projects, id);
  const p = projects[i];
  const label = p.title ? `"${p.title}" (${id})` : id;

  if (p.status === 'locked') {
    throw new Error(`entry "${id}" is locked — run \`unlock ${id}\` first`);
  }

  const current = p.status || 'published';
  if (current === target) {
    console.log(`${label} is already ${target === 'draft' ? 'unpublished (draft)' : 'published'} — nothing to do.`);
    exit(0);
  }

  p.status = target;
  await saveProjects(projects);

  if (target === 'draft') {
    console.log(`unpublished ${label} — hidden from the site, full record kept in data/projects.json.`);
    console.log(`run \`node scripts/projects.mjs publish ${id}\` to put it back.`);
  } else {
    console.log(`published ${label} — it's back on the site.`);
  }
}

async function cmdDelete(id) {
  if (!id) throw new Error('usage: node scripts/projects.mjs delete <id>');

  const projects = await loadProjects();
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) throw new Error(`no entry with id "${id}"`);

  const p = projects[i];
  const label = p.title ? `"${p.title}" (${id})` : id;

  // Collect every media path declared in the entry. Locked entries have no
  // plaintext media field, so guard for that.
  const mediaPaths = [];
  if (p.media) {
    if (p.media.cover) mediaPaths.push(p.media.cover);
    if (p.media.audio) mediaPaths.push(p.media.audio);
    if (Array.isArray(p.media.gallery)) {
      for (const g of p.media.gallery) if (g && g.src) mediaPaths.push(g.src);
    }
  }
  // Encrypted media of a partially-locked entry goes with it.
  const pm = (p.private && p.private.media) || {};
  if (pm.cover) mediaPaths.push(pm.cover.path);
  if (pm.audio) mediaPaths.push(pm.audio.path);
  if (Array.isArray(pm.gallery)) {
    for (const ref of pm.gallery) if (ref && ref.path) mediaPaths.push(ref.path);
  }

  // Require the user to type the id back to prevent accidents.
  const { ask, close } = makePrompter();
  let answer;
  try {
    answer = await ask(`Delete ${label} and ${mediaPaths.length} media file(s)? Type the id to confirm:`);
    close();
  } catch (err) {
    close();
    throw err;
  }
  if (answer.trim() !== id) { console.log('Aborted.'); exit(0); }

  // Remove from JSON, re-validate the remaining array, then save.
  projects.splice(i, 1);
  const ids = new Set(), slugs = new Set();
  const errs = [];
  projects.forEach((proj, idx) => errs.push(...validateEntry(proj, idx, ids, slugs)));
  if (errs.length) {
    console.error('validation errors after removal (entry NOT deleted):');
    for (const e of errs) console.error('  - ' + e);
    exit(1);
  }
  await saveProjects(projects);
  console.log(`  removed ${id} from projects.json`);

  // Delete media files; a missing file warns but does not abort.
  for (const rel of mediaPaths) {
    try {
      await unlink(resolve(root, rel));
      console.log(`  deleted ${rel}`);
    } catch (err) {
      if (err.code === 'ENOENT') console.warn(`  (already gone) ${rel}`);
      else console.warn(`  could not delete ${rel}: ${err.message}`);
    }
  }
  console.log(`\nDone. Commit the changes to deploy.`);
}

const cmd = argv[2];
try {
  if (cmd === 'validate') await cmdValidate();
  else if (cmd === 'add') await cmdAdd();
  else if (cmd === 'import') await cmdImport(argv[3]);
  else if (cmd === 'add-image') await cmdAddImage(argv[3]);
  else if (cmd === 'remove-image') await cmdRemoveImage(argv[3]);
  else if (cmd === 'lock') await cmdLock(argv[3]);
  else if (cmd === 'unlock') await cmdUnlock(argv[3]);
  else if (cmd === 'hide') await cmdHide(argv[3]);
  else if (cmd === 'grant') await cmdGrant(argv[3]);
  else if (cmd === 'revoke') await cmdRevoke(argv[3], argv[4]);
  else if (cmd === 'reveal') await cmdReveal(argv[3]);
  else if (cmd === 'codes') await cmdCodes(argv[3]);
  else if (cmd === 'unpublish') await cmdSetStatus(argv[3], 'draft');
  else if (cmd === 'publish') await cmdSetStatus(argv[3], 'published');
  else if (cmd === 'delete' || cmd === 'remove') await cmdDelete(argv[3]);
  else {
    console.error('usage: node scripts/projects.mjs [validate|add|import <zipfile>|add-image <id>|remove-image <id>|');
    console.error('       lock <id>|unlock <id>|hide <id>|grant <ids>|revoke <ids> <label>|reveal <id>|codes [<id>]|');
    console.error('       unpublish <id>|publish <id>|delete <id>]');
    exit(2);
  }
} catch (err) {
  console.error(err.message || err);
  exit(1);
}
