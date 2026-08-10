// Equalize the on-screen size of cover SVGs.
//
// Covers come from many tools (Affinity/Serif exports, hand-drawn line art,
// CAD dumps) with wildly different viewBoxes and, more importantly, wildly
// different amounts of empty padding baked around the drawing. The grid renders
// every cover with `object-fit: contain`, so a cover's visual size is driven
// entirely by how much of its viewBox the *visible* ink fills — a drawing that
// floats small inside a big viewBox reads as a smaller icon than its neighbours.
//
// This normaliser reframes a cover's `viewBox` to a square centred on the tight
// bounding box of its visible ink, sized so the longest content side occupies
// TARGET_FILL of the box. Every cover then reads at the same weight in the grid.
// It only rewrites the viewBox attribute — the artwork and its aspect ratio are
// never touched — so it is safe and fully reversible.
//
// Visible-ink bbox is measured by rasterising with sharp (already a project
// dependency) and scanning the alpha channel. This is deliberately *not*
// getBBox(): getBBox counts invisible geometry (e.g. an `opacity:0` full-canvas
// guide rect), which would make a cover look under-filled. Alpha scanning
// measures what the eye actually sees.
//
// Usage (standalone):  node scripts/normalize-cover.mjs <file.svg> [targetFill]
// Import:              import { normalizeCoverSvg } from './normalize-cover.mjs'

import { readFile, writeFile } from 'node:fs/promises';

export const DEFAULT_TARGET_FILL = 0.92; // longest content side / viewBox side
const RASTER = 1024;   // measurement resolution (px per side)
const ALPHA_MIN = 8;   // alpha value (0–255) at/above which a pixel counts as ink
const TOL = 0.005;     // skip rewrite when already within this of the target

let _sharp;
async function loadSharp() {
  if (!_sharp) _sharp = (await import('sharp')).default;
  return _sharp;
}

// Pull the numeric viewBox from an <svg …> opening tag. Falls back to width/
// height (stripping unit suffixes like "mm"/"px") when no viewBox is present.
function parseViewBox(svgTag) {
  const vb = svgTag.match(/viewBox\s*=\s*"([^"]*)"/i);
  if (vb) {
    const n = vb[1].trim().split(/[\s,]+/).map(Number);
    if (n.length === 4 && n.every(Number.isFinite)) {
      return { x: n[0], y: n[1], w: n[2], h: n[3] };
    }
  }
  const wm = svgTag.match(/\bwidth\s*=\s*"([\d.]+)/i);
  const hm = svgTag.match(/\bheight\s*=\s*"([\d.]+)/i);
  if (wm && hm) {
    const w = Number(wm[1]), h = Number(hm[1]);
    if (w > 0 && h > 0) return { x: 0, y: 0, w, h };
  }
  return null;
}

// Visible-ink bbox as fractions (0–1) of the current viewBox, via alpha scan.
async function inkBBoxFractions(svgBuffer) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(svgBuffer, { density: 300 })
    .resize(RASTER, RASTER, { fit: 'fill' }) // map viewBox onto the full raster
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * channels + (channels - 1)] >= ALPHA_MIN) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null; // nothing visible
  return {
    fx: minX / w, fy: minY / h,
    fw: (maxX - minX + 1) / w, fh: (maxY - minY + 1) / h,
  };
}

const round = (n) => { const r = Math.round(n * 1000) / 1000; return Object.is(r, -0) ? 0 : r; };

// Normalize one SVG file in place. Returns a small report object; when the
// cover is not an SVG, has no viewBox, or is already framed correctly, it makes
// no change and reports why (skipped: true).
export async function normalizeCoverSvg(path, { targetFill = DEFAULT_TARGET_FILL } = {}) {
  if (!/\.svg$/i.test(path)) return { path, skipped: true, reason: 'not an svg' };
  const src = await readFile(path, 'utf8');
  const tagMatch = src.match(/<svg\b[^>]*>/i);
  if (!tagMatch) return { path, skipped: true, reason: 'no <svg> tag' };
  const vb = parseViewBox(tagMatch[0]);
  if (!vb) return { path, skipped: true, reason: 'no viewBox/size' };

  const ink = await inkBBoxFractions(Buffer.from(src));
  if (!ink) return { path, skipped: true, reason: 'no visible ink' };

  // Current fill (longest visible side / viewBox side) and centredness.
  const fillMax = Math.max(ink.fw, ink.fh);
  const centred = Math.abs((ink.fx + ink.fw / 2) - 0.5) < TOL &&
                  Math.abs((ink.fy + ink.fh / 2) - 0.5) < TOL;
  if (Math.abs(fillMax - targetFill) < TOL && centred) {
    return { path, skipped: true, reason: 'already normalized', fillMax };
  }

  // Visible box in current user units.
  const bx = vb.x + ink.fx * vb.w, by = vb.y + ink.fy * vb.h;
  const bw = ink.fw * vb.w, bh = ink.fh * vb.h;
  const side = Math.max(bw, bh) / targetFill;
  const cx = bx + bw / 2, cy = by + bh / 2;
  const newVB = `${round(cx - side / 2)} ${round(cy - side / 2)} ${round(side)} ${round(side)}`;

  const oldTag = tagMatch[0];
  const newTag = /viewBox\s*=\s*"[^"]*"/i.test(oldTag)
    ? oldTag.replace(/viewBox\s*=\s*"[^"]*"/i, `viewBox="${newVB}"`)
    : oldTag.replace(/<svg\b/i, `<svg viewBox="${newVB}"`);
  await writeFile(path, src.replace(oldTag, newTag));
  return { path, skipped: false, fromFill: fillMax, targetFill, viewBox: newVB };
}

// CLI: node scripts/normalize-cover.mjs <file.svg> [targetFill]
if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, fillArg] = process.argv.slice(2);
  if (!file) { console.error('usage: node scripts/normalize-cover.mjs <file.svg> [targetFill]'); process.exit(1); }
  const opts = fillArg ? { targetFill: Number(fillArg) } : {};
  const r = await normalizeCoverSvg(file, opts);
  if (r.skipped) console.log(`skip ${file}: ${r.reason}`);
  else console.log(`normalized ${file}: ${(r.fromFill * 100).toFixed(1)}% -> ${(r.targetFill * 100).toFixed(0)}%  viewBox="${r.viewBox}"`);
}
