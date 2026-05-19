#!/usr/bin/env node
// Manage data/projects.json — validate the file, or add a new entry interactively.
// Usage:
//   node scripts/projects.mjs validate
//   node scripts/projects.mjs add

import { readFile, writeFile, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { stdin, stdout, argv, exit } from 'node:process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const projectsPath = resolve(root, 'data', 'projects.json');

const MODULES = ['design', 'furniture', 'engineering', 'visual', 'music', 'photo'];
const STATUSES = ['draft', 'published'];

const MODULE_PREFIX = {
  design: 'DSG',
  furniture: 'FUR',
  engineering: 'ENG',
  visual: 'VIS',
  music: 'MUS',
  photo: 'PHO',
};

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

function validateEntry(p, idx, ids, slugs) {
  const errors = [];
  const where = `[${idx}] ${p && p.id ? p.id : '(no id)'}`;

  const required = ['id', 'title', 'module', 'status', 'media'];
  for (const k of required) {
    if (p[k] === undefined || p[k] === null || p[k] === '') {
      errors.push(`${where}: missing required field "${k}"`);
    }
  }

  if (p.id) {
    if (ids.has(p.id)) errors.push(`${where}: duplicate id "${p.id}"`);
    ids.add(p.id);
  }
  if (p.slug) {
    if (slugs.has(p.slug)) errors.push(`${where}: duplicate slug "${p.slug}"`);
    slugs.add(p.slug);
  }

  if (p.module && !MODULES.includes(p.module)) {
    errors.push(`${where}: module "${p.module}" not in ${MODULES.join(', ')}`);
  }
  if (p.status && !STATUSES.includes(p.status)) {
    errors.push(`${where}: status "${p.status}" not in ${STATUSES.join(', ')}`);
  }
  if (p.date != null && typeof p.date !== 'string') {
    errors.push(`${where}: date must be an ISO string or null`);
  }
  if (p.tags != null && !Array.isArray(p.tags)) {
    errors.push(`${where}: tags must be an array`);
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
  const prefix = MODULE_PREFIX[module];
  const re = new RegExp(`^${prefix}-(\\d{3})$`);
  const used = projects
    .map(p => (p.id || '').match(re))
    .filter(Boolean)
    .map(m => parseInt(m[1], 10));
  const n = used.length ? Math.max(...used) + 1 : 1;
  return `${prefix}-${String(n).padStart(3, '0')}`;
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
    const slug = (await ask('slug:', slugify(title))) || slugify(title);
    const date = await ask('date (YYYY or YYYY-MM, blank for none):');
    const tagsRaw = await ask('tags (comma-separated, blank for none):');
    const tags = tagsRaw ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : [];

    const status = (await ask(`status (${STATUSES.join('/')}):`, 'published')) || 'published';
    const description = await ask('description (single line, use \\n for breaks):');

    const cover = (await ask('media.cover (path or blank):')) || null;
    const audio = (await ask('media.audio (path or blank):')) || null;
    let waveIndex = null;
    if (audio) {
      const wi = await ask('media.waveIndex (0–9):', '0');
      waveIndex = Number.isFinite(parseInt(wi, 10)) ? parseInt(wi, 10) : 0;
    }
    const galleryRaw = await ask('media.gallery (comma-separated paths, blank for none):');
    const gallery = galleryRaw
      ? galleryRaw.split(',').map(s => s.trim()).filter(Boolean).map(src => ({ src, alt: title }))
      : [];

    close();

    const entry = {
      id,
      slug,
      title,
      date: date || null,
      module,
      tags,
      status,
      order: null,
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

const cmd = argv[2];
try {
  if (cmd === 'validate') await cmdValidate();
  else if (cmd === 'add') await cmdAdd();
  else {
    console.error('usage: node scripts/projects.mjs [validate|add]');
    exit(2);
  }
} catch (err) {
  console.error(err.message || err);
  exit(1);
}
