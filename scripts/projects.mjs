#!/usr/bin/env node
// Manage data/projects.json — validate the file, add new entries, manage a
// project's gallery images, or lock/unlock/delete entries. Usage:
//   node scripts/projects.mjs validate
//   node scripts/projects.mjs add
//   node scripts/projects.mjs import <zipfile>
//   node scripts/projects.mjs add-image <id>
//   node scripts/projects.mjs remove-image <id>
//   node scripts/projects.mjs lock <id>
//   node scripts/projects.mjs unlock <id>
//   node scripts/projects.mjs delete <id>

import { readFile, writeFile, access, copyFile, mkdir, unlink, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative, isAbsolute, extname } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { stdin, stdout, argv, exit } from 'node:process';
import { encrypt, decrypt, isValidLockBlob } from './lockbox.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const projectsPath = resolve(root, 'data', 'projects.json');
const imagesDir = resolve(root, 'images');
const soundsDir = resolve(root, 'sounds');

const MODULES = ['design', 'furniture', 'engineering', 'music', 'art'];
const CONVERTIBLE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tiff', '.tif', '.gif']);
const STATUSES = ['draft', 'published', 'locked'];
const SURFACES = ['landing', 'work/engineering', 'work/product', 'own/furniture', 'own/editions'];
const PLAINTEXT_FIELDS = ['title', 'subtitle', 'slug', 'date', 'tags', 'company', 'description', 'media'];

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

  // Plaintext entries (draft / published)
  for (const k of ['id', 'title', 'module', 'status', 'media']) {
    if (p[k] === undefined || p[k] === null || p[k] === '') {
      errors.push(`${where}: missing required field "${k}"`);
    }
  }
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
    if (coverRaw) {
      const plan = await planMediaImport(coverRaw, id);
      cover = plan.rel;
      plans.push(plan);
    }
    const gallery = [];
    for (let i = 0; i < gallerySources.length; i++) {
      const plan = await planMediaImport(gallerySources[i], `${id}-${i + 1}`);
      gallery.push({ src: plan.rel, alt: title });
      plans.push(plan);
    }
    await runMediaImports(plans);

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
  else if (cmd === 'delete' || cmd === 'remove') await cmdDelete(argv[3]);
  else {
    console.error('usage: node scripts/projects.mjs [validate|add|import <zipfile>|add-image <id>|remove-image <id>|lock <id>|unlock <id>|delete <id>]');
    exit(2);
  }
} catch (err) {
  console.error(err.message || err);
  exit(1);
}
