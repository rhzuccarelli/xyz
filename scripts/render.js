// zuccarelli.xyz — one page.
//
// The site is a single surface. A 15 × 9 field of cells sits at the top; a feed
// of project bands scrolls directly beneath it in the same scroller. The nav
// does not navigate — it lights more or less of the same field:
//
//   Highlights ⊂ Work ⊂ Archive
//
// Each scope is geometrically a superset of the one before it, so switching
// scope reads as territory growing outward from one centre rather than a page
// change. Project markers are placed once against the full field and never
// move; the island grows around them.
//
// Scope and sub-filter live in the hash, so refresh and the back button work:
//
//   #/                     Highlights
//   #/work                 Work            #/work/<discipline>
//   #/archive              Archive         #/archive/m/<module>
//   #/archive/p/<id>       Archive, scrolled to one project
//   #/unlock               access-code prompt (unlisted)
//
// Mobile (≤640px) renders the same scopes as the phone views it always had —
// a lattice for Highlights and Archive, image cards for Work, both opening a
// peek sheet. See mobile.css.

/* ============================================================
   Elements
   ============================================================ */

const topbarEl   = document.querySelector('.topbar');
const sidebarEl  = document.querySelector('.sidebar');
const scrollerEl = document.querySelector('.scroller');
const gridSection = document.getElementById('grid');
const gridEl     = gridSection.querySelector('.field');
const feedEl     = document.querySelector('.feed');
const unlockSection = document.getElementById('unlock');
const mobileEl   = document.querySelector('.mobile-stage');

/* ============================================================
   Field geometry
   ============================================================ */

const COLS = 15;
const ROWS = 9;
const CX = 7, CY = 4;          // field centre — the cascade radiates from here

// '#' = lit, '.' = unlit. The containment M_HIGHLIGHTS ⊂ M_WORK ⊂ M_ARCHIVE is
// the whole point of the design and must hold if these are ever redrawn.
const M_HIGHLIGHTS = [
    '...............',
    '...............',
    '.....####......',
    '....######.....',
    '....######.....',
    '....######.....',
    '.....####......',
    '...............',
    '...............',
];
const M_WORK = [
    '...............',
    '.....#####.....',
    '...########....',
    '..##########...',
    '..###########..',
    '..##########...',
    '...########....',
    '.....#####.....',
    '...............',
];
const M_ARCHIVE = Array.from({ length: ROWS }, () => '#'.repeat(COLS));

const inMask = (m, r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS && m[r][c] === '#';
const ringOrder = (r, c) => Math.round(Math.hypot(r - CY, (c - CX) * 0.7));

/* ============================================================
   Scopes
   ============================================================ */

const SCOPES = [
    { key: 'highlights', mask: M_HIGHLIGHTS, route: '#/',        test: p => p.landing },
    { key: 'work',       mask: M_WORK,       route: '#/work',    test: p => !!p.work },
    { key: 'archive',    mask: M_ARCHIVE,    route: '#/archive', test: () => true },
];

// Deliberate collision: "Engineering" exists in both taxonomies and means
// different things — a work discipline, and an archive module. The scope row
// above is what disambiguates them, which is why the chips get their own row.
const SUB_LABEL = { work: 'DISCIPLINE', archive: 'MODULE' };
const MODULE_ORDER = ['design', 'furniture', 'engineering', 'music', 'art'];

const titleCase = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// Chips are derived from the catalogue rather than hardcoded, so a new module
// or discipline appears in the bar the moment an entry uses it.
function subFilters(scopeKey) {
    if (scopeKey === 'work') {
        const seen = [...new Set(projects.filter(p => p.work).map(p => p.work))].sort();
        return seen.map(w => ({ key: `work/${w}`, label: titleCase(w), test: p => p.work === w }));
    }
    if (scopeKey === 'archive') {
        const seen = [...new Set(projects.map(p => p.module))]
            .sort((a, b) => MODULE_ORDER.indexOf(a) - MODULE_ORDER.indexOf(b));
        return seen.map(m => ({ key: `m/${m}`, label: titleCase(m), test: p => p.module === m }));
    }
    return [];
}

/* ============================================================
   State
   ============================================================ */

let raw = [];            // records straight from projects.json (locks intact)
let projects = [];       // normalised, published, sorted
let copy = {};           // data/sections.json
let placement = {};      // project id → { r, c } — computed once, never again
let scope = SCOPES[0];
let sub = null;          // sub-filter key or null
let visible = [];        // projects in the current scope+filter, grid order
let activeId = null;     // band under the read line
let hotId = null;        // hovered / keyboard-focused marker
let inFeed = false;
let hasPainted = false;  // the first render never plays the scope cascade

/* ============================================================
   Small utilities
   ============================================================ */

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Seeded RNG (mulberry32): every scatter in the page is deterministic, so the
// field and the INDEX look the same on every load.
function mul32(a) {
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const ease = t => 1 - Math.pow(1 - t, 3);
const count = n => `${n} ${n === 1 ? 'project' : 'projects'}`;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => window.matchMedia('(max-width: 640px)').matches;
const cssEsc = s => (window.CSS && CSS.escape) ? CSS.escape(s) : s;

// Deterministic scroll tween. Native smooth scrolling silently no-ops inside
// some embedded and transformed contexts, and `behavior: 'instant'` is folded
// back into the stylesheet's `scroll-behavior` by some engines — so animate the
// property ourselves and write it directly.
function tween(el, prop, to, ms, done) {
    const max = prop === 'scrollTop' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    const target = Math.max(0, Math.min(to, max));
    const from = el[prop];
    if (reducedMotion() || from === target) { el[prop] = target; if (done) done(); return; }
    const t0 = performance.now();
    let ticked = false;
    const frame = (now) => {
        ticked = true;
        const t = Math.min((now - t0) / ms, 1);
        el[prop] = from + (target - from) * ease(t);
        if (t < 1) requestAnimationFrame(frame); else if (done) done();
    };
    requestAnimationFrame(frame);
    // Frozen-context insurance: if frames aren't being serviced, land anyway.
    setTimeout(() => { if (!ticked) { el[prop] = target; if (done) done(); } }, 140);
}

/* ============================================================
   Locked entries — client mirror of scripts/lockbox.mjs
   ============================================================

   Two kinds, one prompt. A *full* lock replaces the whole entry with a
   ciphertext and hides it from the site until a passphrase opens it. A
   *partial* lock leaves the entry visible and swaps individual fields for
   placeholders, opened by any of several revocable access codes.

   The encrypted bytes ship to every visitor — the passphrase or code is the
   only thing protecting them. See README, "Honest security model". */

const PBKDF2_ITERATIONS = 200_000;
const LOCKED_TEXT = '[locked]';

// The stand-in for a hidden cover or photo. It is an <img> src so every render
// site takes it unchanged, but the image itself is blank: the hatch and padlock
// are painted by CSS on img[src*="lockplate"], which keeps one pitch and one
// lock size whatever box the plate lands in.
const LOCKED_MEDIA_SRC = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160">' +
    '<rect id="lockplate" width="160" height="160" fill="none"/></svg>'
);

function b64decode(s) {
    return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

function readSession(key) {
    try { return JSON.parse(sessionStorage.getItem(key) || '{}'); } catch { return {}; }
}
function writeSession(key, value) {
    // Storage can throw (Safari private mode, quota). The entry is already open
    // in memory, so a failed write must never abort the unlock.
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function deriveKey(secret, salt) {
    return crypto.subtle
        .importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey'])
        .then(material => crypto.subtle.deriveKey(
            { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
            material, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
        ));
}

/* ---- full locks ---- */

async function tryUnlockFull(passphrase) {
    const locked = raw.filter(p => p.status === 'locked' && p.lock);
    if (!locked.length) return 0;
    const stored = readSession('unlockedEntries');
    let count = 0;
    for (const p of locked) {
        try {
            const key = await deriveKey(passphrase, b64decode(p.lock.salt));
            const plain = await crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: b64decode(p.lock.iv) }, key, b64decode(p.lock.ciphertext),
            );
            stored[p.id] = JSON.parse(new TextDecoder().decode(plain));
            applyFullUnlock(p.id, stored[p.id]);
            count++;
        } catch { /* wrong key for this entry — keep trying the others */ }
    }
    if (count) writeSession('unlockedEntries', stored);
    return count;
}

function applyFullUnlock(id, plaintext) {
    const i = raw.findIndex(p => p.id === id);
    if (i === -1) return;
    raw[i] = { id: raw[i].id, module: raw[i].module, status: 'published', ...plaintext, _private: true };
}

function restoreFullSession() {
    for (const [id, plaintext] of Object.entries(readSession('unlockedEntries'))) applyFullUnlock(id, plaintext);
}

/* ---- partial locks ---- */

// PBKDF2 at 200k iterations costs ~150ms, and one code may open several
// entries under one salt — memoise so each code costs a single derivation.
const kekCache = new Map();
function deriveKek(code, saltB64) {
    const cacheKey = code + '\u0000' + saltB64;
    if (!kekCache.has(cacheKey)) kekCache.set(cacheKey, deriveKey(code, b64decode(saltB64)));
    return kekCache.get(cacheKey);
}

// Try each slot in an entry's key ring. A wrong code fails on the GCM auth tag.
async function openKeyRing(keys, code) {
    for (const slot of keys || []) {
        try {
            const kek = await deriveKek(code, slot.salt);
            const out = await crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: b64decode(slot.iv) }, kek, b64decode(slot.wrapped),
            );
            return new Uint8Array(out);
        } catch { /* not this slot */ }
    }
    return null;
}

// Fetch one .enc blob and turn it into an object URL the renderer uses like any
// other src. Held for the life of the page: an unlocked entry stays unlocked
// for the session, so there is nothing to revoke until reload.
async function decryptMediaRef(ref, cek) {
    const res = await fetch(ref.path);
    if (!res.ok) throw new Error(`could not fetch ${ref.path}`);
    const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64decode(ref.iv) }, cek, await res.arrayBuffer(),
    );
    return URL.createObjectURL(new Blob([plain], { type: ref.mime }));
}

// Decrypt everything an entry hides and fold it back into the record. Media is
// decrypted up front rather than per-slide: unlocking is a deliberate act and
// the feed loads its images eagerly anyway.
async function openPrivate(record, rawKey) {
    const cek = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64decode(record.private.iv) }, cek, b64decode(record.private.ciphertext),
    )));
    const pm = record.private.media || {};
    const om = plain.media || {};
    const out = { ...record, media: { ...(record.media || {}) } };

    for (const path of record.private.hidden || []) {
        if (path === 'media.cover') {
            out.media.cover = pm.cover ? await decryptMediaRef(pm.cover, cek) : null;
        } else if (path === 'media.gallery') {
            // In parallel: a gallery is one fetch + decrypt per photo, and doing
            // them in series is what a visitor would feel as lag.
            out.media.gallery = await Promise.all((pm.gallery || []).map(async (ref, i) => ({
                src: await decryptMediaRef(ref, cek),
                alt: (om.gallery && om.gallery[i] && om.gallery[i].alt) || '',
                // Blob URLs carry no extension, so the type travels with the item.
                type: /^video\//.test(ref.mime) ? 'video' : 'image',
            })));
        } else {
            out[path] = plain[path];
        }
    }
    delete out.private;
    out._private = true;
    return out;
}

async function tryUnlockPrivate(code) {
    const locked = raw.filter(p => p.private);
    if (!locked.length) return 0;
    const stored = readSession('unlockedPrivate');
    let count = 0;
    for (const p of locked) {
        const rawKey = await openKeyRing(p.private.keys, code);
        if (!rawKey) continue;
        try {
            raw[raw.findIndex(x => x.id === p.id)] = await openPrivate(p, rawKey);
            // Store the unwrapped content key, not the plaintext, so a reload
            // skips the expensive derivation but keeps the copy off disk.
            stored[p.id] = btoa(String.fromCharCode(...rawKey));
            count++;
        } catch (err) {
            console.error(`could not open ${p.id}:`, err);
        }
    }
    if (count) writeSession('unlockedPrivate', stored);
    return count;
}

async function restorePrivateSession() {
    let count = 0;
    for (const [id, keyB64] of Object.entries(readSession('unlockedPrivate'))) {
        const i = raw.findIndex(p => p.id === id);
        if (i === -1 || !raw[i].private) continue;
        try { raw[i] = await openPrivate(raw[i], b64decode(keyB64)); count++; }
        catch { /* key no longer opens this entry (rotated or revoked) */ }
    }
    return count;
}

/* ---- one prompt for both ---- */

async function tryUnlock(secret) {
    const n = await tryUnlockFull(secret) + await tryUnlockPrivate(secret);
    if (n > 0) { rebuild(); applyRoute(); }
    return n;
}

// A shareable link can carry its code: #/archive/p/003-ENG?k=<code>. Strip it
// from the address bar as soon as it is read so it isn't copied onward — though
// it still sits in whatever the link was sent through, and in this history.
function consumeCodeFromHash() {
    const h = location.hash || '';
    const q = h.indexOf('?');
    if (q === -1) return null;
    const code = new URLSearchParams(h.slice(q + 1)).get('k');
    if (!code) return null;
    history.replaceState(null, '', location.pathname + location.search + h.slice(0, q));
    return code;
}

// Swap hidden fields for placeholders. Every render path goes through
// normalize(), so doing it here covers the grid, the feed, the sidebar, the
// INDEX and the mobile sheet at once.
function withPlaceholders(record) {
    if (!record || !record.private) return record;
    const pm = record.private.media || {};
    const out = { ...record, media: { ...(record.media || {}) } };
    for (const path of record.private.hidden || []) {
        if (path === 'media.cover') {
            out.media.cover = LOCKED_MEDIA_SRC;
        } else if (path === 'media.gallery') {
            // Keep the count: "there are two photos here and you can't see them"
            // is the honest shape of a partially locked entry.
            out.media.gallery = (pm.gallery || []).map(() => ({ src: LOCKED_MEDIA_SRC, alt: 'locked', type: 'image' }));
        } else if (path === 'date' || path === 'tags') {
            // These render as "—" when absent; a [locked] string would be sliced
            // into nonsense by the year formatter.
            out[path] = path === 'tags' ? [] : null;
        } else {
            out[path] = LOCKED_TEXT;
        }
    }
    out._locked = true;
    return out;
}

// Body copy with the [locked] marker turned into a redaction bar.
function proseHTML(text) {
    return escapeHtml(text || '')
        .split(LOCKED_TEXT)
        .join('<span class="redacted-text" role="img" aria-label="locked">locked</span>');
}

/* ============================================================
   Project model
   ============================================================ */

// Galleries hold photos and short silent clips. PDFs are stored but never shown
// in a band — a document panel breaks the rhythm of a photo ribbon.
function mediaType(src) {
    const ext = (src || '').split('.').pop().toLowerCase();
    if (['mp4', 'webm', 'ogv', 'm4v'].includes(ext)) return 'video';
    if (ext === 'pdf') return 'pdf';
    return 'image';
}

function normalize(record) {
    const p = withPlaceholders(record);
    const m = p.media || {};
    const surface = Array.isArray(p.surface) ? p.surface : [];
    const workTag = surface.find(s => s.startsWith('work/'));
    const gallery = (Array.isArray(m.gallery) ? m.gallery : [])
        .filter(g => g && g.src)
        .map(g => ({ src: g.src, alt: g.alt || p.title || '', type: g.type || mediaType(g.src) }))
        .filter(g => g.type !== 'pdf');
    return {
        id: p.id,
        title: p.title || '',
        subtitle: p.subtitle ? String(p.subtitle).trim() : '',
        description: p.description || '',
        company: p.company ? String(p.company).trim() : '',
        module: p.module || '',
        work: workTag ? workTag.slice(5) : null,
        landing: surface.includes('landing'),
        year: p.date ? String(p.date).slice(0, 4) : '—',
        date: p.date || '',
        order: p.order ?? null,
        cover: m.cover || null,
        gallery,
        forSale: p.forSale || null,
        isPrivate: !!p._private,
        isLocked: !!p._locked,
    };
}

// Pinned entries first (lower `order` wins), then most recent.
function byOrderThenDate(a, b) {
    const oa = a.order ?? Infinity, ob = b.order ?? Infinity;
    if (oa !== ob) return oa - ob;
    return String(b.date).localeCompare(String(a.date));
}

function rebuild() {
    projects = raw
        .filter(p => { const s = p.status || 'published'; return s !== 'draft' && s !== 'locked'; })
        .map(normalize)
        .sort(byOrderThenDate);
}

/* ============================================================
   Placement — computed once, never recomputed
   ============================================================

   Every project is assigned to the innermost ring it belongs to and keeps that
   cell forever. Switching scope only changes which territory is lit and which
   markers show, so the island visibly grows around the same markers instead of
   re-scattering them. Recomputing this on a filter change would make the
   markers jump, which is the one thing the design must never do. */

function buildPlacement() {
    const RING = {
        core: s => inMask(M_HIGHLIGHTS, s.r, s.c),
        mid: s => inMask(M_WORK, s.r, s.c) && !inMask(M_HIGHLIGHTS, s.r, s.c),
        outer: s => !inMask(M_WORK, s.r, s.c),
    };
    const ringOf = p => p.landing ? 'core' : (p.work ? 'mid' : 'outer');

    const rng = mul32(9314);
    const shuffle = arr => {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        return a;
    };
    const all = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) all.push({ r, c });
    const key = (r, c) => r + ',' + c;
    const chebyshev = (a, b) => Math.max(Math.abs(a.r - b.r), Math.abs(a.c - b.c));

    const occupied = new Set();
    const out = {};
    const claim = (p, slot) => {
        occupied.add(key(slot.r, slot.c));
        occupied.add(key(slot.r + 1, slot.c));
        out[p.id] = slot;
    };
    const overflow = [];

    ['core', 'mid', 'outer'].forEach(ring => {
        const fits = RING[ring];
        // A marker is a vertical pair: icon on top, label below. Both cells have
        // to belong to the ring, which is what keeps a label off the coastline.
        const pairs = shuffle(all.filter(s => fits(s) && fits({ r: s.r + 1, c: s.c })));
        const taken = [];
        projects.filter(p => ringOf(p) === ring).forEach(p => {
            let slot = null;
            // Spread markers out, relaxing the minimum spacing until one fits.
            for (let minD = 3; minD >= 0 && !slot; minD--) {
                for (const s of pairs) {
                    if (occupied.has(key(s.r, s.c)) || occupied.has(key(s.r + 1, s.c))) continue;
                    if (taken.every(t => chebyshev(t, s) >= minD)) { slot = s; break; }
                }
            }
            if (!slot) { overflow.push(p); return; }
            taken.push(slot);
            claim(p, slot);
        });
    });

    // An inner ring can only hold so many markers — the Highlights blob is 26
    // cells, so 14 curated entries would exhaust it. Rather than silently
    // dropping the surplus off the site entirely, park it in the outer field,
    // where it is at least reachable from the Archive.
    if (overflow.length) {
        const spare = shuffle(all.filter(s => s.r + 1 < ROWS));
        overflow.forEach(p => {
            const slot = spare.find(s => !occupied.has(key(s.r, s.c)) && !occupied.has(key(s.r + 1, s.c)));
            if (slot) claim(p, slot);
            else console.warn(`no room on the field for ${p.id}`);
        });
    }
    return out;
}

/* ============================================================
   Topbar
   ============================================================ */

let clockTimer = null;

function buildTopbar() {
    const version = topbarEl.querySelector('.tb-version');
    if (version) version.textContent = copy.version || '';

    const scopeNav = topbarEl.querySelector('.tb-scopes');
    scopeNav.innerHTML = SCOPES.map(s =>
        `<a href="${s.route}" class="tb-scope" data-scope="${s.key}">${escapeHtml(scopeCopy(s.key).label)}</a>`
    ).join('');

    clearInterval(clockTimer);
    const clock = topbarEl.querySelector('.tb-clock');
    const tick = () => { clock.textContent = new Date().toTimeString().slice(0, 8); };
    tick();
    clockTimer = setInterval(tick, 1000);
}

function scopeCopy(key) {
    const c = (copy.scopes && copy.scopes[key]) || {};
    return { label: c.label || titleCase(key), blurb: c.blurb || '' };
}

function paintTopbar() {
    topbarEl.querySelectorAll('.tb-scope').forEach(a => {
        const on = a.dataset.scope === scope.key;
        a.classList.toggle('is-active', on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });

    const row = topbarEl.querySelector('.tb-chips');
    const subs = subFilters(scope.key);
    row.hidden = subs.length === 0;
    if (!subs.length) { row.innerHTML = ''; return; }
    row.innerHTML =
        `<span class="tb-chips-label">${SUB_LABEL[scope.key] || ''}</span>` +
        subs.map(s => {
            const on = sub === s.key;
            // Chips toggle: clicking the active one clears it and returns to the
            // whole scope, so there is no separate "all" chip to maintain.
            const href = on ? scope.route : `${scope.route}/${s.key}`;
            return `<a href="${href}" class="tb-chip${on ? ' is-active' : ''}">${escapeHtml(s.label)}</a>`;
        }).join('');
}

/* ============================================================
   The field
   ============================================================

   All 135 cells are built once. Placement never changes, so a scope switch only
   updates which cells are lit and which markers are showing — no rebuild, and
   the CSS transitions carry the fold. */

function markerHTML(p) {
    const fig = p.cover
        ? `<img src="${escapeHtml(p.cover)}" alt="" loading="lazy" decoding="async" />`
        : `<span class="cell-nocover">${escapeHtml(p.id)}</span>`;
    return {
        icon: `<span class="cell-fig">${fig}</span><span class="cell-idx">${escapeHtml(p.id)}</span>`,
        label: `<span class="cell-label">`
            + `<span class="cl-id">${escapeHtml(p.id)}</span>`
            + `<span class="cl-title">${escapeHtml(p.title)}</span>`
            + `<span class="cl-year">${escapeHtml(p.year)}</span></span>`,
    };
}

let cascadeTimer = null;

function buildField() {
    const markers = {};     // "r,c" → { kind, id }
    projects.forEach(p => {
        const s = placement[p.id];
        if (!s) return;
        markers[s.r + ',' + s.c] = { kind: 'icon', p };
        markers[(s.r + 1) + ',' + s.c] = { kind: 'label', p };
    });

    gridEl.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            const cell = document.createElement('div');
            cell.className = 'cell';
            cell.dataset.r = r;
            cell.dataset.c = c;
            cell.dataset.ord = ringOrder(r, c);
            const m = markers[r + ',' + c];
            if (m) {
                cell.dataset.id = m.p.id;
                cell.dataset.kind = m.kind;
                cell.innerHTML = markerHTML(m.p)[m.kind];
                if (m.kind === 'icon') {
                    cell.setAttribute('role', 'button');
                    cell.setAttribute('aria-label', `${m.p.id} — ${m.p.title}`);
                }
            }
            frag.appendChild(cell);
        }
    }
    gridEl.appendChild(frag);
}

// Light the scope's territory and show the markers that survive the filter.
// `animate` is false on first paint, so the page doesn't open mid-cascade.
function paintField(animate) {
    const mask = scope.mask;
    const shown = new Set(visible.map(p => p.id));
    const lit = (r, c) => inMask(mask, r, c);

    gridEl.querySelectorAll('.cell').forEach(cell => {
        const r = +cell.dataset.r, c = +cell.dataset.c;
        const on = lit(r, c);
        cell.classList.toggle('is-lit', on);
        cell.classList.toggle('edge-top', on && !lit(r - 1, c));
        cell.classList.toggle('edge-left', on && !lit(r, c - 1));
        // The marker needs both of its cells lit, or a label would print onto
        // unlit ground with its icon folded away above it.
        const id = cell.dataset.id;
        const paired = id && placement[id] && lit(placement[id].r, placement[id].c) && lit(placement[id].r + 1, placement[id].c);
        cell.classList.toggle('has-marker', !!(id && paired && shown.has(id)));
        // The cascade radiates from the field centre; ×0.7 on the horizontal
        // compresses it into an ellipse that reads as a circle on a wide field.
        cell.style.transitionDelay = animate
            ? (Number(cell.dataset.ord) * (on ? 34 : 30)) + 'ms'
            : '';
        // paint() writes opacity and transform inline on lit cells only, so a
        // cell going dark has to hand those back to the stylesheet or it would
        // stay at whatever the last bloom frame left it at and never fold.
        if (!on) { cell.style.opacity = ''; cell.style.transform = ''; }
    });

    if (animate) {
        // Clear the cascade once it has played, so the scroll bloom below —
        // which carries its own radial ordering in the maths — stays crisp.
        clearTimeout(cascadeTimer);
        cascadeTimer = setTimeout(() => {
            gridEl.querySelectorAll('.cell').forEach(c => { c.style.transitionDelay = ''; });
        }, 700);
    }

    gridSection.querySelector('.gs-name').textContent = stateLabel();
    // The blurb describes the whole scope ("everything, unfiltered"), so it has
    // to stand down once a chip has narrowed it.
    const blurb = sub ? '' : scopeCopy(scope.key).blurb;
    gridSection.querySelector('.gs-count').textContent =
        blurb ? `${count(visible.length)} · ${blurb}` : count(visible.length);
    gridSection.querySelector('.gs-down').textContent = `↓ ${count(visible.length)} in the feed`;
    gridSection.querySelector('.gs-down').hidden = visible.length === 0;

    paintZoom();
}

// Zoom the field so the *lit* territory fills the stage, rather than sitting as
// a small blob adrift in the middle of a 15 × 9 grid that is mostly folded
// away — the nested reading made literal: the further out the territory
// reaches, the further back the camera stands.
//
// The whole field is transformed rather than the cell resized, so the change is
// a composited scale (cheap, and it animates on the house curve alongside the
// fold). Hairlines divide the zoom back out so they stay one pixel at any size.
//
// The cap is on the *cell*, not the zoom factor: fitting Highlights edge to
// edge blew its six markers up to 158px squares, at which size a line drawing
// stops being a tile and starts being a poster. Fitting stops here and the
// remaining space stays as margin.
const MAX_CELL = 116;

function paintZoom() {
    const mask = scope.mask;
    let r0 = ROWS, r1 = -1, c0 = COLS, c1 = -1;
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            if (!inMask(mask, r, c)) continue;
            if (r < r0) r0 = r;
            if (r > r1) r1 = r;
            if (c < c0) c0 = c;
            if (c > c1) c1 = c;
        }
    }
    if (r1 < 0) { gridEl.style.transform = ''; return; }

    // offsetWidth, not a bounding rect: it reports the *layout* width, so the
    // measurement is not fed back through the transform already on the field.
    const cell = gridEl.offsetWidth / COLS;
    if (!cell) return;
    const padX = 40, padY = 64;   // the stage's own padding, doubled
    const zoom = Math.min(
        MAX_CELL / cell,
        (gridSection.clientWidth - padX) / ((c1 - c0 + 1) * cell),
        (gridSection.clientHeight - padY) / ((r1 - r0 + 1) * cell),
    );

    // The field is centred in the stage, so shift it by the offset between the
    // field's centre and the lit territory's — otherwise an off-centre mask
    // (which every organic silhouette is) would zoom about the wrong point.
    const dx = ((c0 + c1 + 1) / 2 - COLS / 2) * cell * zoom;
    const dy = ((r0 + r1 + 1) / 2 - ROWS / 2) * cell * zoom;

    gridEl.style.setProperty('--zoom', zoom.toFixed(4));
    gridEl.style.transform = `translate(${-dx}px, ${-dy}px) scale(${zoom.toFixed(4)})`;
}

function stateLabel() {
    const s = scopeCopy(scope.key).label.toUpperCase();
    if (!sub) return s;
    const hit = subFilters(scope.key).find(f => f.key === sub);
    return hit ? `${s} · ${hit.label.toUpperCase()}` : s;
}

function setHot(id) {
    if (hotId === id) return;
    hotId = id;
    gridEl.querySelectorAll('.cell.is-hot').forEach(c => c.classList.remove('is-hot'));
    if (!id) return;
    gridEl.querySelectorAll(`.cell[data-id="${cssEsc(id)}"]`).forEach(c => c.classList.add('is-hot'));
}

function paintHere() {
    gridEl.querySelectorAll('.cell.is-here').forEach(c => c.classList.remove('is-here'));
    if (!inFeed || !activeId) return;
    gridEl.querySelector(`.cell[data-kind="icon"][data-id="${cssEsc(activeId)}"]`)?.classList.add('is-here');
}

/* ============================================================
   The feed
   ============================================================ */

// The carousel is photographs, full stop. The cover drawing and the notes are
// already on screen beside the band — the drawing in the field marker and the
// INDEX, the copy in the sidebar — so repeating them as panels only made the
// ribbon longer without adding anything to look at.
//
// An entry with no photographs falls back to its cover, so a band is never an
// empty rectangle.
function bandPanels(p) {
    if (p.gallery.length) return p.gallery.map(g => ({ kind: g.type, src: g.src, alt: g.alt }));
    return p.cover ? [{ kind: 'image', src: p.cover, alt: p.title }] : [];
}

function panelHTML(panel) {
    const media = panel.kind === 'video'
        ? `<video src="${escapeHtml(panel.src)}" autoplay muted loop playsinline preload="metadata" aria-label="${escapeHtml(panel.alt)}"></video>`
        // Eager: panels are content-sized, so a lazy image starts 0px wide,
        // never intersects the viewport and never loads — truncating the band.
        : `<img src="${escapeHtml(panel.src)}" alt="${escapeHtml(panel.alt)}" loading="eager" decoding="async" />`;
    return `<div class="panel">${media}</div>`;
}

function buildFeed() {
    feedEl.innerHTML = '';
    if (!visible.length) return;
    const frag = document.createDocumentFragment();
    visible.forEach(p => {
        const panels = bandPanels(p);
        const band = document.createElement('article');
        band.className = 'band';
        band.dataset.id = p.id;
        band.innerHTML =
            `<div class="band-figure">`
            + `<div class="band-track">${panels.map(panelHTML).join('')}</div>`
            + (panels.length > 1
                ? `<button type="button" class="band-arrow band-prev" aria-label="previous panel">←</button>`
                  + `<button type="button" class="band-arrow band-next" aria-label="next panel">→</button>`
                : '')
            + `<span class="band-count">${panels.length} panel${panels.length === 1 ? '' : 's'}</span>`
            + `</div>`;
        frag.appendChild(band);
    });
    feedEl.appendChild(frag);
}

// Step one band's ribbon sideways. The track deliberately carries no
// `scroll-behavior: smooth` — it silently blocks programmatic scrollLeft writes
// in some engines — so the position is animated here instead.
function stepBand(id, dir) {
    const track = feedEl.querySelector(`.band[data-id="${cssEsc(id)}"] .band-track`);
    if (!track) return;
    tween(track, 'scrollLeft', track.scrollLeft + dir * Math.round(track.clientWidth * 0.72), 480);
}

function jumpTo(id) {
    const band = feedEl.querySelector(`.band[data-id="${cssEsc(id)}"]`);
    if (!band) return;
    const delta = band.getBoundingClientRect().top - scrollerEl.getBoundingClientRect().top;
    tween(scrollerEl, 'scrollTop', scrollerEl.scrollTop + delta, 560, paint);
}

/* ============================================================
   Sidebar
   ============================================================ */

function buyHTML(forSale) {
    if (!forSale || !forSale.url) return '';
    return `<a class="buy-button" href="${escapeHtml(forSale.url)}" target="_blank" rel="noopener noreferrer">`
        + `BUY${forSale.price ? ` · ${escapeHtml(forSale.price)}` : ''}</a>`
        + (forSale.note ? `<span class="buy-note">${escapeHtml(forSale.note)}</span>` : '');
}

function paintSidebar() {
    const p = projects.find(x => x.id === activeId) || visible[0] || projects[0];
    const box = sidebarEl.querySelector('.sb-entry');
    if (!p) { box.innerHTML = ''; sidebarEl.querySelector('.sb-index-grid').innerHTML = ''; return; }

    const badge = p.isPrivate ? ' · PRIVATE' : p.isLocked ? ' · LOCKED' : '';
    const meta = `${(p.work || p.module || '').toUpperCase()} · ${p.year}${badge}`;
    box.innerHTML =
        `<span class="sb-id">${escapeHtml(p.id)}</span>`
        + `<span class="sb-title">${escapeHtml(p.title)}</span>`
        + `<p class="sb-meta">${escapeHtml(meta)}</p>`
        + (p.subtitle ? `<p class="sb-subtitle">${proseHTML(p.subtitle)}</p>` : '')
        + (p.description ? `<p class="sb-desc">${proseHTML(p.description)}</p>` : '')
        + (p.company ? `<p class="sb-credit">${proseHTML(p.company)}</p>` : '')
        + (p.forSale ? `<p class="sb-buy">${buyHTML(p.forSale)}</p>` : '');

    paintIndex(p.id);
}

// The INDEX is a sparse map, not a dense list: projects are scattered into a
// 4-wide grid with gaps between them, so it reads like the field it stands for.
function paintIndex(currentId) {
    const grid = sidebarEl.querySelector('.sb-index-grid');
    const rng = mul32(77);
    const slots = {};
    let cursor = 1;
    visible.forEach(p => { cursor += 1 + Math.floor(rng() * 2); slots[cursor] = p; });
    const total = Math.max(12, cursor + 2);

    let html = '';
    for (let i = 0; i < total; i++) {
        const p = slots[i];
        if (!p) { html += `<span class="idx-cell"></span>`; continue; }
        const on = p.id === currentId;
        html += `<button type="button" class="idx-cell is-filled${on ? ' is-active' : ''}"`
            + ` data-id="${escapeHtml(p.id)}" title="${escapeHtml(p.id)} — ${escapeHtml(p.title)}">`
            + (p.cover ? `<img src="${escapeHtml(p.cover)}" alt="" loading="lazy" decoding="async" />` : '')
            + `</button>`;
    }
    grid.innerHTML = html;
}

/* ============================================================
   Scroll-driven paint
   ============================================================

   Everything that changes as you scroll is derived here, in one rAF-throttled
   pass: the field blooms away, the sidebar slides in, and the band under the
   read line becomes the active entry. */

let rafPending = false;
let settleTimer = null;

function paint() {
    if (isMobile() || gridSection.hidden) return;
    const H = scrollerEl.clientHeight;
    const y = scrollerEl.scrollTop;

    // Bloom: cells fade out from the centre as you scroll into the feed, and
    // back in on the way up. The radial order is in the maths, not in a
    // transition delay, so it tracks the scroll rather than lagging behind it.
    const t = 1 - Math.min(1, y / (H * 0.62));
    gridEl.querySelectorAll('.cell.is-lit').forEach(cell => {
        const k = Number(cell.dataset.ord) || 0;
        const l = Math.max(0, Math.min(1, (t - k * 0.055) / 0.5));
        cell.style.opacity = String(l);
        // Whole pixels only — fractional offsets blur the hairlines and read as
        // cells drifting out of the grid.
        cell.style.transform = `translateY(${Math.round((1 - l) * 14)}px)`;
    });

    const nowInFeed = y > H * 0.5;
    if (nowInFeed !== inFeed) {
        inFeed = nowInFeed;
        document.body.classList.toggle('in-feed', inFeed);
    }

    // The band straddling the read line is the one being read.
    const line = scrollerEl.getBoundingClientRect().top + 100;
    let hit = null;
    feedEl.querySelectorAll('.band').forEach(band => {
        const r = band.getBoundingClientRect();
        if (r.top <= line + 40 && r.bottom > line) hit = band.dataset.id;
        band.classList.remove('is-active');
    });
    const nextActive = inFeed ? hit : null;
    if (nextActive) feedEl.querySelector(`.band[data-id="${cssEsc(nextActive)}"]`)?.classList.add('is-active');
    if (nextActive !== activeId) {
        activeId = nextActive;
        paintSidebar();
        paintHere();
    }
}

function onScroll() {
    if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(() => { rafPending = false; paint(); });
    }
    // The active band is only truly knowable at rest — fire a final pass once
    // scrolling settles, or the sidebar keeps whatever the last in-flight frame
    // reported and lags one entry behind.
    clearTimeout(settleTimer);
    settleTimer = setTimeout(paint, 120);
}

/* ============================================================
   Keyboard
   ============================================================ */

// The whole field is one viewport tall, so a focused marker is always on
// screen — nothing here needs to scroll.
function moveFocus(dir) {
    if (!visible.length) return;
    const i = visible.findIndex(p => p.id === hotId);
    setHot(visible[i < 0 ? 0 : (i + dir + visible.length) % visible.length].id);
}

// "←→ step" means the same thing in both regions: over the field it steps from
// marker to marker, inside a band it steps the ribbon along.
function onKey(e) {
    if (isMobile() || gridSection.hidden) return;
    if (document.querySelector('.code-prompt:not([hidden])')) return;
    if (e.target.matches('input, textarea')) return;
    const dir = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1
        : (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 0;
    if (dir) {
        e.preventDefault();
        if (inFeed && activeId) stepBand(activeId, dir); else moveFocus(dir);
    } else if (e.key === 'Enter' && hotId) {
        e.preventDefault();
        jumpTo(hotId);
    } else if (e.key === 'Escape') {
        setHot(null);
        if (inFeed) tween(scrollerEl, 'scrollTop', 0, 560, paint);
    }
}

/* ============================================================
   Mobile
   ============================================================

   The phone keeps the views it has always had — a lattice for Highlights and
   Archive, image cards for Work — both opening the peek sheet. The 15 × 9 field
   is a desktop instrument: at phone width its cells would be 22px across. */

let sheetId = null;

function renderMobile() {
    mobileEl.innerHTML = '';
    if (!visible.length) {
        mobileEl.innerHTML = `<p class="m-empty">Nothing here yet.</p>`;
        return;
    }
    mobileEl.appendChild(scope.key === 'work' ? mobileCards() : mobileLattice());
}

// Image cards: one landscape photo per entry, the title over its top edge.
function mobileCards() {
    const wrap = document.createElement('div');
    wrap.className = 'm-cards';
    wrap.innerHTML = visible.map(p => {
        const photo = (p.gallery.find(g => g.type === 'image') || {}).src || p.cover;
        return `<button type="button" class="m-card" data-id="${escapeHtml(p.id)}">`
            + (photo ? `<img src="${escapeHtml(photo)}" alt="" loading="lazy" decoding="async" />` : '')
            + `<span class="m-card-label">${escapeHtml(p.title)}</span></button>`;
    }).join('');
    return wrap;
}

// A 4-column scatter with the occasional empty square — the same airy rhythm as
// the desktop field, at a size a thumb can hit.
function mobileLattice() {
    const COLS_M = 4;
    const rng = mul32(4211);
    const slots = {};
    let cursor = Math.floor(rng() * COLS_M);
    visible.forEach(p => { cursor += 1 + Math.floor(rng() * 2); slots[cursor] = p; });
    const total = Math.ceil((cursor + 1) / COLS_M) * COLS_M;

    const wrap = document.createElement('div');
    wrap.className = 'm-lattice';
    let html = '';
    for (let i = 0; i < total; i++) {
        const p = slots[i];
        if (!p) { html += `<span class="m-cell"></span>`; continue; }
        html += `<button type="button" class="m-cell is-filled" data-id="${escapeHtml(p.id)}">`
            + (p.cover ? `<img src="${escapeHtml(p.cover)}" alt="" loading="lazy" decoding="async" />` : '')
            + `<span class="m-cell-title">${escapeHtml(p.title)}</span></button>`;
    }
    wrap.innerHTML = html;
    return wrap;
}

// The peek sheet: on a phone this *is* the full entry, so it carries the photo
// ribbon, the whole copy, and the checkout link.
function openSheet(id) {
    const p = visible.find(x => x.id === id) || projects.find(x => x.id === id);
    if (!p) return;
    sheetId = id;
    const shell = document.getElementById('sheet');
    const panels = bandPanels(p);
    const buy = buyHTML(p.forSale);
    shell.innerHTML =
        `<div class="sheet-scrim"></div>`
        + `<div class="sheet-card">`
        + `<button type="button" class="sheet-handle" aria-label="close"></button>`
        + `<div class="band-figure sheet-ribbon"><div class="band-track">${panels.map(panelHTML).join('')}</div></div>`
        + `<div class="sheet-body">`
        + `<span class="sb-id">${escapeHtml(p.id)}</span>`
        + `<span class="sb-title">${escapeHtml(p.title)}</span>`
        + `<p class="sb-meta">${escapeHtml((p.work || p.module || '').toUpperCase())} · ${escapeHtml(p.year)}</p>`
        + (p.subtitle ? `<p class="sb-subtitle">${proseHTML(p.subtitle)}</p>` : '')
        + (p.description ? `<p class="sb-desc">${proseHTML(p.description)}</p>` : '')
        + (p.company ? `<p class="sb-credit">${proseHTML(p.company)}</p>` : '')
        + (buy ? `<p class="sheet-buy">${buy}</p>` : '')
        + `<div class="sheet-nav">`
        + `<button type="button" data-sheet-nav="-1">← prev</button>`
        + `<button type="button" data-sheet-nav="1">next →</button>`
        + `</div></div></div>`;
    shell.hidden = false;
    document.body.style.overflow = 'hidden';
    attachSheetDrag(shell.querySelector('.sheet-card'));
}

function closeSheet() {
    const shell = document.getElementById('sheet');
    sheetId = null;
    shell.hidden = true;
    shell.innerHTML = '';
    document.body.style.overflow = '';
}

function navSheet(delta) {
    if (!visible.length) return;
    const i = visible.findIndex(p => p.id === sheetId);
    openSheet(visible[(i + delta + visible.length) % visible.length].id);
}

// Grab the slot at the top and pull the sheet down. Past a threshold it slides
// away; a short drag springs back. A tap on the slot is a close, not a
// zero-length drag — it is marked up as a button, so people press it.
function attachSheetDrag(card) {
    const handle = card && card.querySelector('.sheet-handle');
    if (!handle) return;
    let startY = 0, dy = 0, dragging = false, moved = false;

    const start = y => { dragging = true; startY = y; dy = 0; moved = false; card.style.transition = 'none'; };
    const move = y => {
        if (!dragging) return;
        dy = Math.max(0, y - startY);
        if (Math.abs(y - startY) > 4) moved = true;
        card.style.transform = `translateY(${dy}px)`;
    };
    const end = () => {
        if (!dragging) return;
        dragging = false;
        card.style.transition = 'transform 0.24s cubic-bezier(0.2, 0.7, 0.3, 1)';
        if (dy > 96) { card.style.transform = 'translateY(100%)'; setTimeout(closeSheet, 240); }
        else card.style.transform = '';
    };

    handle.addEventListener('touchstart', e => start(e.touches[0].clientY), { passive: true });
    handle.addEventListener('touchmove', e => { if (dragging && e.cancelable) e.preventDefault(); move(e.touches[0].clientY); }, { passive: false });
    handle.addEventListener('touchend', end);
    handle.addEventListener('touchcancel', end);
    handle.addEventListener('click', () => { if (!moved) closeSheet(); });
}

/* ============================================================
   Events
   ============================================================ */

function bindEvents() {
    scrollerEl.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('keydown', onKey);

    // Hover anywhere in the field lights both cells of the marker under it.
    gridEl.addEventListener('mouseover', e => {
        const cell = e.target.closest('.cell.has-marker');
        setHot(cell ? cell.dataset.id : null);
    });
    gridEl.addEventListener('mouseleave', () => setHot(null));
    gridEl.addEventListener('click', e => {
        const cell = e.target.closest('.cell.has-marker');
        if (cell) jumpTo(cell.dataset.id);
    });

    gridSection.querySelector('.gs-down').addEventListener('click', () => {
        if (visible.length) jumpTo(visible[0].id);
    });

    topbarEl.querySelector('.tb-back').addEventListener('click', e => {
        e.preventDefault();
        tween(scrollerEl, 'scrollTop', 0, 560, paint);
    });

    feedEl.addEventListener('click', e => {
        const arrow = e.target.closest('.band-arrow');
        if (!arrow) return;
        stepBand(arrow.closest('.band').dataset.id, arrow.classList.contains('band-next') ? 1 : -1);
    });

    sidebarEl.addEventListener('click', e => {
        const cell = e.target.closest('.idx-cell.is-filled');
        if (cell) jumpTo(cell.dataset.id);
    });

    mobileEl.addEventListener('click', e => {
        const item = e.target.closest('[data-id]');
        if (item) openSheet(item.dataset.id);
    });

    document.getElementById('sheet').addEventListener('click', e => {
        if (e.target.closest('.sheet-scrim')) { closeSheet(); return; }
        const nav = e.target.closest('[data-sheet-nav]');
        if (nav) navSheet(Number(nav.dataset.sheetNav));
    });

    // The zoom is measured against the stage, and the stage widens by 240px as
    // the sidebar retracts — so re-measure once that slide has landed, or a
    // scope switched from inside the feed zooms to the narrower stage.
    sidebarEl.addEventListener('transitionend', e => {
        if (e.propertyName === 'margin-left') paintZoom();
    });

    // Crossing the mobile breakpoint swaps which stage is mounted; any other
    // resize just needs the field re-fitted.
    let resizeTimer = null;
    let wasMobile = isMobile();
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (isMobile() !== wasMobile) {
                wasMobile = isMobile();
                closeSheet();
                applyRoute();
            } else if (!isMobile()) {
                paintZoom();
            }
        }, 150);
    }, { passive: true });

    bindUnlockForm();
    bindCodePrompt();
    bindEasterEgg();
}

function bindUnlockForm() {
    const form = unlockSection.querySelector('.unlock-form');
    const input = form.querySelector('.unlock-input');
    const status = unlockSection.querySelector('.unlock-status');
    let timer = null;
    const say = msg => {
        status.textContent = msg;
        status.hidden = false;
        clearTimeout(timer);
        timer = setTimeout(() => { status.hidden = true; }, 3000);
    };
    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!input.value) return;
        say('checking…');
        const n = await tryUnlock(input.value);
        input.value = '';
        if (!n) { say('no match'); return; }
        say(`unlocked ${n} entr${n === 1 ? 'y' : 'ies'}`);
        setTimeout(() => { location.hash = '#/archive'; }, 800);
    });
}

// Clicking any locked placeholder opens the code prompt in place, so a visitor
// never has to leave the page they are looking at to unlock it.
function bindCodePrompt() {
    const box = document.querySelector('.code-prompt');
    const form = box.querySelector('.code-prompt-form');
    const input = box.querySelector('.code-prompt-input');
    const status = box.querySelector('.code-prompt-status');

    const open = () => { box.hidden = false; status.hidden = true; input.value = ''; input.focus(); };
    const close = () => { box.hidden = true; status.hidden = true; input.value = ''; };

    // Anything standing in for a hidden field is a way in: the locked plate or a
    // redaction bar. Not inside a *navigation* control though — a field cell or
    // an INDEX square is a way to reach the entry, not the content itself, and
    // swallowing its click would make a partly locked entry unreachable. The
    // plate shown full size in the band still prompts.
    const isAffordance = el => el && el.nodeType === 1
        && (el.tagName === 'IMG' ? el.getAttribute('src') === LOCKED_MEDIA_SRC : el.classList.contains('redacted-text'));

    document.addEventListener('click', e => {
        if (e.target.closest('.code-prompt')) return;
        if (!isAffordance(e.target)) return;
        if (e.target.closest('.cell, .idx-cell, .m-cell, .m-card')) return;
        e.preventDefault();
        e.stopPropagation();
        open();
    }, true);

    box.querySelector('.code-prompt-close').addEventListener('click', close);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !box.hidden) { e.stopPropagation(); close(); }
        else if (e.key === 'Escape' && sheetId) closeSheet();
    }, true);

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!input.value) return;
        status.textContent = 'checking…';
        status.hidden = false;
        const n = await tryUnlock(input.value);
        input.value = '';
        if (n) close(); else status.textContent = 'no match';
    });
}

// The ".XYZ" of the wordmark plots a cartesian grid over the page, with a live
// cursor read-out. Pure decoration — the overlay is pointer-events: none.
function bindEasterEgg() {
    const egg = topbarEl.querySelector('.tb-egg');
    const overlay = document.querySelector('.cartesian');
    const readout = overlay.querySelector('.cart-readout');
    egg.addEventListener('click', () => {
        const on = document.body.classList.toggle('cartesian-on');
        egg.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    window.addEventListener('pointermove', e => {
        if (!document.body.classList.contains('cartesian-on')) return;
        readout.textContent = `(${Math.round(e.clientX - innerWidth / 2)}, ${Math.round(innerHeight / 2 - e.clientY)})`;
    }, { passive: true });
}

/* ============================================================
   Router
   ============================================================ */

function parseRoute(hash) {
    const h = (hash || '').replace(/^#/, '').replace(/\/$/, '') || '/';
    if (h === '/' || h === '') return { scope: 'highlights', sub: null };
    if (h === '/unlock') return { unlock: true };

    if (h === '/work') return { scope: 'work', sub: null };
    let m = h.match(/^\/work\/([\w-]+)$/);
    if (m) return { scope: 'work', sub: `work/${m[1]}` };

    if (h === '/archive') return { scope: 'archive', sub: null };
    m = h.match(/^\/archive\/m\/([\w-]+)$/);
    if (m) return { scope: 'archive', sub: `m/${m[1]}` };
    m = h.match(/^\/archive\/p\/(.+)$/);
    if (m) return { scope: 'archive', sub: null, focus: decodeURIComponent(m[1]) };

    // Legacy URLs from the three-layer site fold into their scope equivalent.
    m = h.match(/^\/(?:archive\/)?(?:grid|list)(?:\/m\/([\w-]+))?$/);
    if (m) return { redirect: m[1] ? `#/archive/m/${m[1]}` : '#/archive' };
    m = h.match(/^\/m\/([\w-]+)$/);
    if (m) return { redirect: `#/archive/m/${m[1]}` };
    m = h.match(/^\/(?:archive\/(?:feed\/)?)?p\/(.+)$/);
    if (m) return { redirect: `#/archive/p/${m[1]}` };

    // The shop was shelved; its routes land on the whole archive.
    return { redirect: '#/' };
}

function applyRoute() {
    const linkCode = consumeCodeFromHash();
    if (linkCode) tryUnlock(linkCode);

    const route = parseRoute(location.hash);
    if (route.redirect) {
        location.replace(location.pathname + location.search + route.redirect);
        return;
    }

    // The sheet is a view of one entry in one scope — it cannot outlive either.
    closeSheet();

    unlockSection.hidden = !route.unlock;
    if (route.unlock) {
        gridSection.hidden = true;
        feedEl.hidden = true;
        mobileEl.hidden = true;
        topbarEl.hidden = true;
        const input = unlockSection.querySelector('.unlock-input');
        input.value = '';
        input.focus();
        return;
    }
    topbarEl.hidden = false;

    const nextScope = SCOPES.find(s => s.key === route.scope) || SCOPES[0];
    // A sub-filter the catalogue no longer has is dropped rather than showing an
    // empty scope with a chip nothing can clear.
    const subs = subFilters(nextScope.key);
    const nextSub = subs.some(s => s.key === route.sub) ? route.sub : null;
    const changed = nextScope !== scope || nextSub !== sub;
    scope = nextScope;
    sub = nextSub;

    const test = (subs.find(s => s.key === sub) || scope).test;
    visible = projects
        .filter(test)
        .filter(p => placement[p.id] && inMask(scope.mask, placement[p.id].r, placement[p.id].c)
            && inMask(scope.mask, placement[p.id].r + 1, placement[p.id].c))
        // Feed order follows grid reading order, so the feed matches the spatial
        // arrangement of the markers rather than a separate sort.
        .sort((a, b) => placement[a.id].r - placement[b.id].r || placement[a.id].c - placement[b.id].c);

    paintTopbar();

    if (isMobile()) {
        gridSection.hidden = true;
        feedEl.hidden = true;
        mobileEl.hidden = false;
        document.body.classList.remove('in-feed');
        renderMobile();
        scrollerEl.scrollTop = 0;
        if (route.focus) openSheet(route.focus);
        return;
    }

    mobileEl.hidden = true;
    gridSection.hidden = false;
    feedEl.hidden = false;

    activeId = null;
    setHot(null);
    paintHere();   // the previous scope's "you are here" wash has to go with it
    buildFeed();
    paintField(changed && hasPainted);
    if (!route.focus) {
        scrollerEl.scrollTop = 0;
        inFeed = false;
        document.body.classList.remove('in-feed');
    }
    paintSidebar();
    // Synchronously, not on the next frame: switching scope from inside the
    // feed leaves every lit cell at whatever opacity the last bloom frame wrote,
    // and one frame of an invisible field reads as a flicker.
    paint();
    if (route.focus) requestAnimationFrame(() => requestAnimationFrame(() => jumpTo(route.focus)));
    hasPainted = true;
}

/* ============================================================
   Boot
   ============================================================ */

Promise.all([
    fetch('data/projects.json').then(r => r.json()),
    fetch('data/sections.json').then(r => r.json()).catch(() => ({})),
])
    .then(([records, sections]) => {
        raw = records;
        copy = sections || {};
        restoreFullSession();
        rebuild();
        placement = buildPlacement();
        buildTopbar();
        buildField();
        bindEvents();
        applyRoute();
        reveal();
        // Re-opening partial locks needs a fetch per encrypted file, so start it
        // alongside the first render rather than after it — the locked state
        // paints first and swaps in when the keys land.
        restorePrivateSession().then(n => { if (n) { rebuild(); applyRoute(); } });
    })
    .catch(err => {
        console.error('could not load the archive:', err);
        reveal();
    });

window.addEventListener('hashchange', applyRoute);

// The layout is held invisible until the first render paints (the .booting class
// set inline in <head>), so nobody sees an unstyled shell flash past.
function reveal() {
    requestAnimationFrame(() => document.documentElement.classList.remove('booting'));
}
setTimeout(() => document.documentElement.classList.remove('booting'), 2500);
