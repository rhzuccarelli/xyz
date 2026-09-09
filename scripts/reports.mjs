#!/usr/bin/env node
// Manage data/reports.json — the unlisted product-report / booklet archive
// served at /reports/. Reports are authored as an ordered list of "spreads"
// (see data/_report-template.json). This tool validates the file, ingests
// media into images/reports/<slug>/, and renders each report to a real PDF
// with the pre-installed headless Chromium (the same /reports/ template used
// on the live site, driven in export mode).
//
// Usage:
//   node scripts/reports.mjs validate
//   node scripts/reports.mjs add                       # interactive skeleton
//   node scripts/reports.mjs add-media <slug> <file> [name]
//   node scripts/reports.mjs render [<slug>|all] [--booklet]

import { readFile, writeFile, access, copyFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve, isAbsolute, extname, basename, join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { stdin, stdout, argv, exit } from 'node:process';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const reportsJsonPath = resolve(root, 'data', 'reports.json');
const reportsDir = resolve(root, 'reports');
const imagesRoot = resolve(root, 'images', 'reports');

const CONVERTIBLE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tiff', '.tif', '.gif']);
const COPY_EXTS = new Set(['.svg', '.avif', '.png']); // png allowed as-is too (icons)
// .pdf is not copied as-is: a PDF (an <img> can't display it) is vectorised to
// SVG so the drawing's line-art is embedded crisp and print-scalable.
const KINDS = new Set(['single', 'split', 'full']);
const TYPES = new Set(['cover', 'blank', 'contents', 'concept', 'functionality', 'shots', 'tech-details', 'engineered', 'about', 'photo', 'drawing', 'custom']);
const DEFAULT_FOOTER = '2025© Ricardo Zuccarelli / rhzuccarelli@gmail.com';

// ---------------------------------------------------------------------------
// small utilities
// ---------------------------------------------------------------------------
async function readReports() {
  const raw = await readFile(reportsJsonPath, 'utf8');
  const data = JSON.parse(raw);
  if (!Array.isArray(data)) throw new Error('data/reports.json must be a top-level array');
  return data;
}
async function writeReports(data) {
  await writeFile(reportsJsonPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}
async function exists(p) {
  try { await access(p, constants.F_OK); return true; } catch { return false; }
}
function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/\s+/g, '-').replace(/-+/g, '-');
}
function expandUser(p) {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}
function loadSharp() {
  try { return createRequire(import.meta.url)('sharp'); }
  catch { console.error('sharp not installed — run: npm install'); exit(1); }
}

// Vectorise a PDF drawing to SVG (true vector, not a raster) so it embeds as
// crisp, print-scalable line-art. Uses pdf.js' SVG back-end with a jsdom DOM.
async function pdfToSvg(srcPath, destPath) {
  const require = createRequire(import.meta.url);
  let JSDOM, pdfjs;
  try {
    ({ JSDOM } = require('jsdom'));
    pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  } catch {
    console.error('PDF→SVG needs pdfjs-dist and jsdom — run: npm install'); exit(1);
  }
  const dom = new JSDOM('<!DOCTYPE html><body></body>');
  global.document = dom.window.document;
  global.navigator = dom.window.navigator;
  const data = new Uint8Array(await readFile(srcPath));
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const opList = await page.getOperatorList();
  const gfx = new pdfjs.SVGGraphics(page.commonObjs, page.objs);
  gfx.embedFonts = true;
  const svg = await gfx.getSVG(opList, viewport);
  let str = new dom.window.XMLSerializer().serializeToString(svg);
  if (!/^<\?xml/.test(str)) str = '<?xml version="1.0" encoding="UTF-8"?>\n' + str;
  await writeFile(destPath, str, 'utf8');
}
async function prompt(rl, q, def) {
  const a = (await rl.question(`${q}${def ? ` [${def}]` : ''}: `)).trim();
  return a || def || '';
}

// every file a block can reference (repo-relative paths)
function mediaRefs(block, where, out) {
  if (!block || typeof block !== 'object') return;
  if (block.src) out.push({ path: block.src, where: `${where}.src` });
  if (block.portrait) out.push({ path: block.portrait, where: `${where}.portrait` });
  if (block.swatch && block.swatch.icon) out.push({ path: block.swatch.icon, where: `${where}.swatch.icon` });
  if (Array.isArray(block.items)) block.items.forEach((it, i) => {
    if (it && it.src) out.push({ path: it.src, where: `${where}.items[${i}].src` });
  });
}

// ---------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------
async function cmdValidate() {
  let data;
  try { data = await readReports(); }
  catch (e) { console.error('parse error:', e.message); exit(1); }

  const errors = [];
  const slugs = new Set();
  const refs = [];

  data.forEach((r, i) => {
    const at = `report[${i}]${r && r.slug ? ` (${r.slug})` : ''}`;
    if (!r || typeof r !== 'object') { errors.push(`${at}: not an object`); return; }
    if (!r.slug || !/^[a-z0-9-]+$/.test(r.slug)) errors.push(`${at}: slug must be lowercase-with-hyphens`);
    else if (slugs.has(r.slug)) errors.push(`${at}: duplicate slug`);
    else slugs.add(r.slug);
    if (!r.title) errors.push(`${at}: title is required`);
    if (r.status && !['published', 'draft'].includes(r.status)) errors.push(`${at}: status must be published|draft`);
    if (!Array.isArray(r.spreads)) { errors.push(`${at}: spreads must be an array`); return; }

    r.spreads.forEach((sp, j) => {
      const sat = `${at}.spreads[${j}]`;
      if (!sp || !KINDS.has(sp.kind)) { errors.push(`${sat}: kind must be single|split|full`); return; }
      const checkBlock = (b, bw) => {
        if (!b || typeof b !== 'object') { errors.push(`${bw}: missing block`); return; }
        if (!TYPES.has(b.type)) errors.push(`${bw}: unknown type "${b.type}"`);
        mediaRefs(b, bw, refs);
      };
      if (sp.kind === 'split') { checkBlock(sp.left, `${sat}.left`); checkBlock(sp.right, `${sat}.right`); }
      else checkBlock(sp.block, `${sat}.block`);
    });
  });

  // media existence
  for (const ref of refs) {
    if (/^(https?:)?\/\//.test(ref.path)) continue;
    if (!(await exists(resolve(root, ref.path)))) errors.push(`${ref.where}: file not found — ${ref.path}`);
  }

  if (errors.length) { errors.forEach(e => console.error('  ✗ ' + e)); console.error(`\n${errors.length} problem(s)`); exit(1); }
  console.log(`ok — ${data.length} report(s), ${refs.length} media reference(s)`);
}

// ---------------------------------------------------------------------------
// add-media — copy/convert a file into images/reports/<slug>/
// ---------------------------------------------------------------------------
async function cmdAddMedia(slug, src, name) {
  if (!slug || !src) { console.error('usage: add-media <slug> <file> [name]'); exit(1); }
  const srcPath = resolve(expandUser(src));
  if (!(await exists(srcPath))) { console.error('source not found: ' + srcPath); exit(1); }
  const destDir = resolve(imagesRoot, slug);
  await mkdir(destDir, { recursive: true });

  const ext = extname(srcPath).toLowerCase();
  let outName = name || basename(srcPath);
  let destPath;
  if (CONVERTIBLE_EXTS.has(ext)) {
    outName = outName.replace(/\.[^.]+$/, '') + '.avif';
    destPath = resolve(destDir, outName);
    await loadSharp()(srcPath)
      .resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true })
      .avif({ quality: 55 }).toFile(destPath);
  } else if (ext === '.pdf') {
    outName = outName.replace(/\.[^.]+$/, '') + '.svg';
    destPath = resolve(destDir, outName);
    await pdfToSvg(srcPath, destPath);
  } else if (COPY_EXTS.has(ext)) {
    if (!/\.[^.]+$/.test(outName)) outName += ext;
    destPath = resolve(destDir, outName);
    await copyFile(srcPath, destPath);
  } else {
    console.error(`unsupported file type ${ext} — use an image, .svg or .pdf`); exit(1);
  }
  const rel = 'images/reports/' + slug + '/' + basename(destPath);
  console.log(rel);
}

// ---------------------------------------------------------------------------
// add — interactive skeleton
// ---------------------------------------------------------------------------
async function cmdAdd() {
  const data = await readReports();
  const rl = createInterface({ input: stdin, output: stdout });
  const title = await prompt(rl, 'title (product name)');
  if (!title) { console.error('title is required'); rl.close(); exit(1); }
  const subtitle = await prompt(rl, 'subtitle');
  const client = await prompt(rl, 'client or purpose');
  const date = await prompt(rl, 'date (YYYY)', String(new Date().getFullYear()));
  let slug = await prompt(rl, 'slug', slugify(title));
  slug = slugify(slug);
  rl.close();
  if (data.some(r => r.slug === slug)) { console.error('slug already exists: ' + slug); exit(1); }

  const report = {
    slug, title, subtitle, client, date,
    status: 'published', project: null,
    footer: DEFAULT_FOOTER,
    pdf: `reports/${slug}.pdf`,
    spreads: [
      { kind: 'single', block: { type: 'cover', name: 'Ricardo Zuccarelli', line: client || title } }
    ]
  };
  data.push(report);
  await writeReports(data);
  console.log(`added ${slug} — now author its spreads in data/reports.json, add media with add-media, then validate + render.`);
}

// ---------------------------------------------------------------------------
// render — headless Chromium print-to-pdf
// ---------------------------------------------------------------------------
async function findChromium() {
  if (process.env.CHROME_BIN && await exists(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const base = '/opt/pw-browsers';
  try {
    const dirs = (await readdir(base)).filter(d => d.startsWith('chromium-')).sort();
    for (const d of dirs.reverse()) {
      const p = join(base, d, 'chrome-linux', 'chrome');
      if (await exists(p)) return p;
    }
  } catch { /* ignore */ }
  for (const c of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (await exists(c)) return c;
  }
  throw new Error('no Chromium found (set CHROME_BIN)');
}

async function renderOne(chrome, report, mode) {
  const suffix = mode === 'booklet' ? '-booklet' : '';
  const outPdf = resolve(reportsDir, `${report.slug}${suffix}.pdf`);
  const tmpHtml = resolve(reportsDir, `.print-${report.slug}${suffix}.html`);
  const html =
`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Space+Mono:wght@400;700&display=swap">
<link rel="stylesheet" href="report.css">
</head><body>
<div id="app"></div>
<script>window.__REPORT__=${JSON.stringify(report)};window.__MODE__=${JSON.stringify(mode)};</script>
<script src="app.js"></script>
</body></html>`;
  await writeFile(tmpHtml, html, 'utf8');

  const args = [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--no-pdf-header-footer', '--run-all-compositor-stages-before-draw',
    '--virtual-time-budget=10000', '--font-render-hinting=none',
    `--print-to-pdf=${outPdf}`, pathToFileURL(tmpHtml).href,
  ];
  const res = spawnSync(chrome, args, { encoding: 'utf8' });
  await unlink(tmpHtml).catch(() => {});
  if (res.status !== 0 || !(await exists(outPdf))) {
    throw new Error(`chromium failed for ${report.slug}${suffix}: ${(res.stderr || '').split('\n').slice(-3).join(' ')}`);
  }
  console.log(`  → ${report.slug}${suffix}.pdf`);
  return `reports/${report.slug}${suffix}.pdf`;
}

async function cmdRender(target, opts) {
  const data = await readReports();
  const list = (!target || target === 'all') ? data : data.filter(r => r.slug === target);
  if (!list.length) { console.error('no matching report: ' + target); exit(1); }
  const chrome = await findChromium();
  for (const report of list) {
    console.log(`rendering ${report.slug} …`);
    const pdf = await renderOne(chrome, report, 'spreads');
    // .htaccess caches *.pdf immutably; a re-rendered report reuses its filename,
    // so stamp a version query to bust the cache on republish.
    const stamp = Date.now();
    report.pdf = pdf + '?v=' + stamp;
    // Media (avif/svg) is cached immutable by .htaccess; the live viewer appends
    // ?v=rev to every media URL so a re-render is never served stale.
    report.rev = stamp;
    // Always ship a real booklet PDF too (imposed single leaves) so the viewer
    // offers "Download booklet" — no reliance on the browser's print dialog.
    const booklet = await renderOne(chrome, report, 'booklet');
    report.pdfBooklet = booklet + '?v=' + stamp;
  }
  await writeReports(data);
  console.log('done. Validate & preview locally: python3 -m http.server 8000  →  /reports/');
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
const [cmd, ...rest] = argv.slice(2);
const flags = new Set(rest.filter(a => a.startsWith('--')));
const pos = rest.filter(a => !a.startsWith('--'));

try {
  switch (cmd) {
    case 'validate': await cmdValidate(); break;
    case 'add': await cmdAdd(); break;
    case 'add-media': await cmdAddMedia(pos[0], pos[1], pos[2]); break;
    case 'render': await cmdRender(pos[0], { booklet: flags.has('--booklet') }); break;
    default:
      console.log('usage: node scripts/reports.mjs <validate|add|add-media|render>');
      console.log('  validate');
      console.log('  add');
      console.log('  add-media <slug> <file> [name]');
      console.log('  render [<slug>|all] [--booklet]');
  }
} catch (e) { console.error(e.message || e); exit(1); }
