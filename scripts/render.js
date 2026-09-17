// Static archive renderer.
// Three-tier IA:
//   Surface — #/                              homepage: the lattice grid of recent work
//   Middle  — #/work, #/work/<slug>            curated portfolio (Engineering, Product)
//             #/own (alias #/shop)             the shop — one picture grid of every object
//             #/archive                        entry to the full archive
//   Depth   — #/archive, #/archive/m/<mod>,    the existing list / grid / detail flow
//             #/archive/grid, #/archive/grid/m/<mod>, #/p/<id>
//   Aux     — #/unlock                         passphrase prompt (unlisted)

const audio = document.getElementById('audio');
const homeSection    = document.getElementById('home');
const landingSection = document.getElementById('landing');
const indexSection = document.getElementById('index');
const detailSection = document.getElementById('detail');
const unlockSection = document.getElementById('unlock');
const projectSection = indexSection.querySelector('.project-plane');
const projectList = indexSection.querySelector('.project-list');
const projectRows = indexSection.querySelector('.project-rows');
const feedEl = indexSection.querySelector('.feed');
const shopGridEl = indexSection.querySelector('.shop-grid');
const previewInner = indexSection.querySelector('.preview-pane-inner');
const sectionHeader = indexSection.querySelector('.section-header');
const viewToggle = indexSection.querySelector('.view-toggle');
const archiveNotice = indexSection.querySelector('.archive-notice');
const mainEl = document.querySelector('.main-content');

// The static #home markup (mobile lattice). The desktop "Continuous Plate"
// (renderPlate) overwrites #home with its own field + furniture, so we keep the
// original to restore for the mobile path and when leaving the plate.
const HOME_STATIC_HTML = homeSection.innerHTML;

// --- Continuous Plate state (desktop #/) ---
// The merged landing + work page: the 15×9 field with the island as its lit
// subset, the work feed directly beneath in one scroller, and the archive as an
// in-page flood of the surrounding sea. All view state is derived from
// scrollTop; archiveOpen is the one explicit boolean.
let plateActive       = false;
let plateArchiveOpen  = false;
let plateFeedIds      = new Set(); // project ids that have a work band to jump to
let plateFloodOnEnter = false;     // "back to grid" from the archive: land flooded
let plateFocusId      = null;      // keyboard-focused island icon
let plateOrder        = [];        // island icon ids in reading order (traversal)
let plateRafPending   = false;
let plateSettleTimer  = null;
let plateScrollHandler = null;
let plateClickHandler  = null;
let plateKeyHandler    = null;
let plateOverHandler   = null;

// Desktop scrolls .main-content; the mobile layer (mobile.css, ≤640px) sets it
// to overflow: visible so the document scrolls instead. Programmatic scrolling
// and scroll math go through these helpers so both scrollers work.
function docScrolls() {
    return getComputedStyle(mainEl).overflowY === 'visible';
}
function pageScrollTop() {
    return docScrolls() ? window.scrollY : mainEl.scrollTop;
}
function pageViewportH() {
    return docScrolls() ? window.innerHeight : mainEl.clientHeight;
}
function pageScrollTo(opts) {
    if (docScrolls()) window.scrollTo(opts);
    else mainEl.scrollTo(opts);
}
// Scroll without animating, whatever the stylesheet says.
//
// There is no scroll option that reliably means "jump". `behavior: 'auto'` —
// the default, and what every mount-time reset in this file used — does not
// mean instant; it means *use the CSS scroll-behavior*, and both scrollers
// carry `scroll-behavior: smooth`. So a page mounting at the top glided there
// from wherever the last route was left, and "↑ back to grid" out of a deep
// archive entry visibly scrolled the new page up. `behavior: 'instant'` is no
// better: Chromium honours it, other engines (Safari) fold it back into 'auto'
// and glide anyway. An inline scroll-behavior outranks the sheet everywhere,
// so that is what a jump has to be.
function withoutScrollAnimation(el, scroll) {
    const prev = el.style.scrollBehavior;
    el.style.scrollBehavior = 'auto';
    scroll();                    // the used value is read as the scroll starts…
    el.style.scrollBehavior = prev;   // …so restoring right after is safe
}

// Park at the top, now, with no glide.
function pageJumpTop() {
    if (docScrolls()) withoutScrollAnimation(document.documentElement, () => window.scrollTo(0, 0));
    else withoutScrollAnimation(mainEl, () => { mainEl.scrollTop = 0; });
}

// Let an element take its new state without animating into it — for the frame
// where a route change gives it a different resting style, not for anything the
// visitor did. Restored on the frame *after* the browser has committed the
// jump, so the transition is back in place for the next real change.
function suppressTransitionOnce(el) {
    if (!el) return;
    el.style.transition = 'none';
    requestAnimationFrame(() => {
        requestAnimationFrame(() => { el.style.transition = ''; });
    });
}

// The mobile layer (mobile.css, ≤640px) forks a few flows: Work and Archive
// read as index lists whose rows open a bottom-sheet "peek" overlay instead of
// the desktop ribbon feed. Gate those forks on the same breakpoint so desktop
// behaviour is never touched. Evaluated at render/click time so a resize across
// the breakpoint picks up the right path on the next interaction.
function isMobile() {
    return window.matchMedia('(max-width: 640px)').matches;
}

const HOME_SEED = (Math.random() * 1e9) | 0;

const waveObjects = [];
let currentlyPlayingSrc = null;
let allProjects = [];
let sections = null;

// --- Lattice state (shared by the homepage and the archive grid view) ---
// Only one lattice is mounted at a time, so the home* state is reused for both.
let latticeGridEl   = null; // the .grid element the lattice is currently rendered into
let homeProjects    = [];   // grid-format projects { id, title, cat, glyph, year, ... }
let homeHoverId     = null;
let homeFocusId     = null;
let homeOpenId      = null;
let homeLayout      = null;  // { rows, cols, map, placed }
let homeOrder       = [];    // traversal order
let homeCols        = 0;
let homeLayoutSig   = '';    // signature of the current layout (re-render on change)
let homeKbHandler   = null;
let homeResizeHandler = null;
let currentFilter = 'all';
let currentView = (() => {
    try { return sessionStorage.getItem('xyz.view') || 'grid'; }
    catch { return 'grid'; }
})();

function persistView(v) {
    currentView = v;
    try { sessionStorage.setItem('xyz.view', v); } catch {}
}

const OP_NOTES = {
    landing:        { title: 'OP · HOME',          body: 'Pick a door. WORK for collaborations, ARCHIVE for everything.' },
    archive:        { title: 'OP · ARCHIVE',       body: 'Showing the full archive. Use XY- or -YZ to narrow by module.' },
    design:         { title: 'OP · DESIGN',        body: 'Concepts and outcomes in product and spatial design.' },
    furniture:      { title: 'OP · FURNITURE',     body: 'Physical objects for domestic and public interaction.' },
    engineering:    { title: 'OP · ENGINEERING',   body: 'Technical development serving function and aesthetics.' },
    music:          { title: 'OP · MUSIC',         body: 'Early-stage sonic studies, recorded live, mostly raw.' },
    art:            { title: 'OP · ART',           body: 'Image-based, motion, mixed-media and photographic work.' },
    detail:         { title: 'OP · ENTRY',         body: 'Use ←/→ to step through the carousel or adjacent entries; press Esc to return.' },
    shop:           { title: 'OP · SHOP',          body: 'Items currently for sale. Checkout is hosted by Stripe; this site never sees card data.' },
    work:           { title: 'OP · WORK',          body: 'Selected client work. Pick a discipline.' },
    'work/engineering': { title: 'OP · WORK / ENGINEERING', body: 'Hardware and embedded systems — collaborations with product teams.' },
    'work/product':     { title: 'OP · WORK / PRODUCT',     body: 'Industrial and product design — from sketch to shipping.' },
    own:            { title: 'OP · SHOP',          body: 'Things you can buy. Pick a category.' },
    'own/furniture':    { title: 'OP · SHOP / FURNITURE',   body: 'One-off and small-batch furniture pieces.' },
    'own/editions':     { title: 'OP · SHOP / EDITIONS',    body: 'Limited prints, art objects, and small runs.' },
};

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --- Locked entries (client-side AES-GCM + PBKDF2 mirror of scripts/lockbox.mjs) ---

const PBKDF2_ITERATIONS = 200_000;

function b64decode(s) {
    return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

async function decryptLock(blob, passphrase) {
    const salt = b64decode(blob.salt);
    const iv = b64decode(blob.iv);
    const ciphertext = b64decode(blob.ciphertext);
    const material = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(passphrase),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    const key = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
    );
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext));
}

function readSessionUnlocks() {
    try {
        return JSON.parse(sessionStorage.getItem('unlockedEntries') || '{}');
    } catch {
        return {};
    }
}

function applyUnlock(id, plaintext) {
    const i = allProjects.findIndex(p => p.id === id);
    if (i === -1) return;
    const stub = allProjects[i];
    allProjects[i] = {
        id: stub.id,
        module: stub.module,
        status: 'published',
        ...plaintext,
        _private: true,
    };
}

function restoreUnlockedSession() {
    const stored = readSessionUnlocks();
    for (const [id, plaintext] of Object.entries(stored)) applyUnlock(id, plaintext);
}

async function tryUnlockFull(passphrase) {
    const locked = allProjects.filter(p => p.status === 'locked' && p.lock);
    if (!locked.length) return 0;
    const stored = readSessionUnlocks();
    let count = 0;
    for (const p of locked) {
        try {
            const plaintext = await decryptLock(p.lock, passphrase);
            stored[p.id] = plaintext;
            applyUnlock(p.id, plaintext);
            count++;
        } catch {
            // wrong key — keep trying others
        }
    }
    if (count > 0) {
        // Storage can throw (Safari private mode, quota) — the entry is already
        // decrypted in memory, so a failed write must not abort the unlock.
        try { sessionStorage.setItem('unlockedEntries', JSON.stringify(stored)); } catch {}
    }
    return count;
}

// Both lock kinds answer to one prompt: whole-entry passphrases and per-field
// access codes are tried against the same input.
async function tryUnlock(code) {
    const full = await tryUnlockFull(code);
    const partial = await tryUnlockPrivate(code);
    if (full + partial > 0) applyRoute();
    return full + partial;
}

function bindUnlockForm() {
    const form = document.querySelector('.unlock-form');
    const input = form?.querySelector('.unlock-input');
    const status = document.querySelector('.unlock-status');
    if (!form || !input) return;
    let statusTimer = null;
    const showStatus = (msg) => {
        if (!status) return;
        status.textContent = msg;
        status.hidden = false;
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => { status.hidden = true; }, 3000);
    };
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pass = input.value;
        if (!pass) return;
        showStatus('checking…');
        const n = await tryUnlock(pass);
        input.value = '';
        if (n === 0) {
            showStatus('no match');
        } else {
            showStatus(`unlocked ${n} entr${n === 1 ? 'y' : 'ies'}`);
            if (location.hash.startsWith('#/unlock')) {
                setTimeout(() => { location.hash = '#/archive'; }, 800);
            }
        }
    });
}

// --- End locked entries ---

// --- Partially locked entries (the `private` block) ---
//
// A partially-locked entry still renders: it keeps its id, module and title
// row, and shows placeholders where its hidden fields would be. Typing a valid
// access code unwraps the entry's content key, decrypts the hidden fields, and
// fetches + decrypts its media into blob URLs.
//
// The wire format and the envelope scheme are documented in scripts/lockbox.mjs.

const LOCKED_TEXT = '[locked]';

// The stand-in for a hidden cover or gallery item. It is an <img> src so every
// existing render site (grid cell, feed slide, preview pane, peek sheet, shop
// card) takes it unchanged — but the image itself is deliberately blank: the
// plate is painted by CSS on `img[src*="lockplate"]` instead.
//
// Drawing it inside the SVG meant the artwork was stretched to whatever box it
// landed in — a 160-square hatch pulled across an 1143 × 857 feed slide came
// out with a different pitch and angle on every entry, and the padlock grew to
// a 200px sign. Painted in CSS the hatch keeps one pitch and the lock one size
// wherever the plate lands. The `lockplate` id stays as the marker the CSS and
// the click handler both key on.
const LOCKED_MEDIA_SRC = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160">' +
    '<rect id="lockplate" width="160" height="160" fill="none"/></svg>'
);

// PBKDF2 at 200k iterations costs ~150ms, so a code that opens six entries
// must not derive six times. The CLI gives a label one salt across every entry
// it opens; this memoises on (code, salt) so each code costs one derivation.
const kekCache = new Map();

function deriveKek(code, saltB64) {
    const cacheKey = code + '\u0000' + saltB64;
    if (!kekCache.has(cacheKey)) {
        kekCache.set(cacheKey, (async () => {
            const material = await crypto.subtle.importKey(
                'raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']
            );
            return crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt: b64decode(saltB64), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
                material,
                { name: 'AES-GCM', length: 256 },
                false,
                ['decrypt']
            );
        })());
    }
    return kekCache.get(cacheKey);
}

// Try each slot in an entry's key ring. A wrong code fails on the GCM auth tag.
async function openKeyRing(keys, code) {
    for (const slot of keys || []) {
        try {
            const kek = await deriveKek(code, slot.salt);
            const raw = await crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: b64decode(slot.iv) }, kek, b64decode(slot.wrapped)
            );
            return new Uint8Array(raw);
        } catch {
            // not this slot
        }
    }
    return null;
}

function importCek(rawKey) {
    return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

async function decryptUnderCek(ivB64, bytes, cekKey) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(ivB64) }, cekKey, bytes);
}

function mimeToType(mime) {
    if (/^video\//.test(mime)) return 'video';
    if (mime === 'application/pdf') return 'pdf';
    return 'image';
}

// Fetch one .enc blob and turn it into an object URL the renderer can use like
// any other src. Held for the life of the page — an unlocked entry stays
// unlocked for the session, so there is nothing to revoke until reload.
async function decryptMediaRef(ref, cekKey) {
    const res = await fetch(ref.path);
    if (!res.ok) throw new Error(`could not fetch ${ref.path}`);
    const plain = await decryptUnderCek(ref.iv, await res.arrayBuffer(), cekKey);
    return URL.createObjectURL(new Blob([plain], { type: ref.mime }));
}

// Decrypt everything an entry is hiding and fold it back into the record.
// Media is decrypted up front rather than per-slide: unlocking is a deliberate
// act, and the feed renders its images eagerly anyway.
async function openPrivate(raw, rawKey) {
    const cekKey = await importCek(rawKey);
    const plain = JSON.parse(new TextDecoder().decode(
        await decryptUnderCek(raw.private.iv, b64decode(raw.private.ciphertext), cekKey)
    ));
    const pm = raw.private.media || {};
    const om = plain.media || {};
    const out = { ...raw, media: { ...(raw.media || {}) } };

    for (const path of raw.private.hidden || []) {
        if (path === 'media.cover') {
            out.media.cover = pm.cover ? await decryptMediaRef(pm.cover, cekKey) : null;
        } else if (path === 'media.audio') {
            out.media.audio = pm.audio ? await decryptMediaRef(pm.audio, cekKey) : null;
        } else if (path === 'media.gallery') {
            // In parallel: a gallery is one fetch + decrypt per photo, and
            // doing them in series is what a visitor would feel as lag.
            out.media.gallery = await Promise.all((pm.gallery || []).map(async (ref, i) => ({
                src: await decryptMediaRef(ref, cekKey),
                alt: (om.gallery && om.gallery[i] && om.gallery[i].alt) || '',
                // Blob URLs carry no extension, so the type has to travel with
                // the item rather than be sniffed from the path.
                type: mimeToType(ref.mime),
            })));
        } else {
            out[path] = plain[path];
        }
    }
    delete out.private;
    out._private = true;
    return out;
}

function readSessionCeks() {
    try {
        return JSON.parse(sessionStorage.getItem('unlockedPrivate') || '{}');
    } catch {
        return {};
    }
}

// Try a code against every still-locked entry. Stores the unwrapped content
// key (not the plaintext) so a reload skips the expensive PBKDF2 step.
async function tryUnlockPrivate(code) {
    const locked = allProjects.filter(p => p.private);
    if (!locked.length) return 0;
    const stored = readSessionCeks();
    let count = 0;
    for (const p of locked) {
        const rawKey = await openKeyRing(p.private.keys, code);
        if (!rawKey) continue;
        try {
            const opened = await openPrivate(p, rawKey);
            allProjects[allProjects.findIndex(x => x.id === p.id)] = opened;
            stored[p.id] = btoa(String.fromCharCode(...rawKey));
            count++;
        } catch (err) {
            console.error(`could not open ${p.id}:`, err);
        }
    }
    if (count > 0) {
        try { sessionStorage.setItem('unlockedPrivate', JSON.stringify(stored)); } catch {}
    }
    return count;
}

async function restorePrivateSession() {
    const stored = readSessionCeks();
    let count = 0;
    for (const [id, keyB64] of Object.entries(stored)) {
        const i = allProjects.findIndex(p => p.id === id);
        if (i === -1 || !allProjects[i].private) continue;
        try {
            allProjects[i] = await openPrivate(allProjects[i], b64decode(keyB64));
            count++;
        } catch {
            // key no longer opens this entry (rotated or revoked) — stay locked
        }
    }
    return count;
}

// Swap hidden fields for placeholders. Every render path funnels through
// normalizeProject or toGridProject, so doing it here covers the grid, the
// list rows, the preview pane, the feed, the shop and the peek sheet at once.
function withPlaceholders(raw) {
    if (!raw || !raw.private) return raw;
    const pm = raw.private.media || {};
    const out = { ...raw, media: { ...(raw.media || {}) } };
    for (const path of raw.private.hidden || []) {
        if (path === 'media.cover') {
            out.media.cover = LOCKED_MEDIA_SRC;
        } else if (path === 'media.gallery') {
            // Keep the count: "there are six photos here and you can't see
            // them" is the honest shape of a partially locked entry.
            out.media.gallery = (pm.gallery || []).map(() => ({
                src: LOCKED_MEDIA_SRC, alt: 'locked', type: 'image',
            }));
        } else if (path === 'media.audio') {
            out.media.audio = null;
        } else if (path === 'date' || path === 'tags') {
            // These render as "—" when absent; a [locked] string would be
            // sliced into nonsense by the year/tag formatters.
            out[path] = path === 'tags' ? [] : null;
        } else {
            out[path] = LOCKED_TEXT;
        }
    }
    out._locked = true;
    return out;
}

// Body copy with the [locked] marker turned into a redaction bar.
function descriptionHTML(text) {
    return escapeHtml(text || '')
        .split(LOCKED_TEXT)
        .join('<span class="redacted-text" role="img" aria-label="locked">locked</span>');
}

// A shareable link can carry its code: #/archive/p/003-ENG?k=<code>. The code
// is stripped from the address bar as soon as it is read, so it does not sit
// in the URL to be copied onward — but it is still in whatever the link was
// sent through, and in this browser's history.
function consumeCodeFromHash() {
    const h = location.hash || '';
    const q = h.indexOf('?');
    if (q === -1) return null;
    const code = new URLSearchParams(h.slice(q + 1)).get('k');
    if (!code) return null;
    history.replaceState(null, '', location.pathname + location.search + h.slice(0, q));
    return code;
}

// The prompt is a page-level dialog, so leaving the page has to dismiss it —
// otherwise it hangs over whatever renders next. Called by hideAllStages().
function closeCodePrompt() {
    const box = document.querySelector('.code-prompt');
    if (!box) return;
    box.hidden = true;
    const status = box.querySelector('.code-prompt-status');
    if (status) status.hidden = true;
    const input = box.querySelector('.code-prompt-input');
    if (input) input.value = '';
}

// Clicking any locked placeholder opens a code prompt in place, so a visitor
// never has to leave the page they are looking at to unlock it.
function bindCodePrompt() {
    const box = document.querySelector('.code-prompt');
    const form = box?.querySelector('.code-prompt-form');
    const input = box?.querySelector('.code-prompt-input');
    const status = box?.querySelector('.code-prompt-status');
    if (!box || !form || !input) return;

    const openPrompt = () => {
        box.hidden = false;
        if (status) status.hidden = true;
        input.value = '';
        input.focus();
    };
    const closePrompt = closeCodePrompt;

    // Anything standing in for a hidden field is a way in: the locked plate,
    // a redaction bar, or a bare [locked] label (a hidden title in a list row
    // or grid cell, which has no element of its own to hang a class on).
    const isLockAffordance = (el) => {
        if (!el || el.nodeType !== 1) return false;
        if (el.tagName === 'IMG') return el.getAttribute('src') === LOCKED_MEDIA_SRC;
        if (el.classList.contains('redacted-text')) return true;
        return el.textContent.trim() === LOCKED_TEXT;
    };

    // …unless the placeholder is standing in for a hidden *cover* inside a
    // navigation control. A grid cell, a locator cell, a list row and a shop
    // card are ways to reach the entry, not the content itself — swallowing
    // their click would make a partially locked entry unreachable. Let them
    // navigate; the plate shown full size at the destination still prompts.
    const NAV_HOSTS = '.cell, .loc-cell, .project-row, .s3-item, .work-m-card';
    const isNavigationControl = (el) => !!el.closest(NAV_HOSTS);

    document.addEventListener('click', (e) => {
        if (e.target.closest('.code-prompt')) return;
        if (!isLockAffordance(e.target)) return;
        if (isNavigationControl(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        openPrompt();
    }, true);

    box.querySelector('.code-prompt-close')?.addEventListener('click', closePrompt);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !box.hidden) { e.stopPropagation(); closePrompt(); }
    }, true);

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = input.value;
        if (!code) return;
        if (status) { status.textContent = 'checking…'; status.hidden = false; }
        const n = await tryUnlock(code);
        input.value = '';
        if (n === 0) {
            if (status) status.textContent = 'no match';
        } else {
            closePrompt();
        }
    });
}

// --- End partially locked entries ---

// Classify a media file by its extension. Galleries may hold photos, silent
// looping clips, or PDFs; the cover is always an image.
function mediaType(src) {
    const ext = (src || '').split('.').pop().toLowerCase();
    if (['mp4', 'webm', 'ogv', 'm4v'].includes(ext)) return 'video';
    if (ext === 'pdf') return 'pdf';
    return 'image';
}

// The single place a gallery item becomes markup: <img>, a muted autoplay
// <video>, or an inline PDF <iframe>. Reused by the Work ribbon and the detail
// carousel so the three media kinds render identically everywhere.
function mediaItemHTML(item, { eager = false } = {}) {
    const src = escapeHtml(item.src);
    const alt = escapeHtml(item.alt || '');
    if (item.type === 'video') {
        return `<video src="${src}" autoplay muted loop playsinline preload="metadata" aria-label="${alt}"></video>`;
    }
    if (item.type === 'pdf') {
        return `<iframe class="media-pdf" src="${src}" title="${alt || 'PDF document'}" loading="lazy"></iframe>`;
    }
    return `<img src="${src}" alt="${alt}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" />`;
}

// The checkout link. Stripe (or any hosted checkout) owns the payment page —
// this is only ever an outbound link, so nothing sensitive touches the site.
// Returns '' for entries that are not for sale.
function buyButtonHTML(forSale, { className = 'buy-button', withNote = true } = {}) {
    if (!forSale || !forSale.url) return '';
    return `<a class="${className}" href="${escapeHtml(forSale.url)}" target="_blank" rel="noopener noreferrer">`
        + `BUY${forSale.price ? ` &middot; ${escapeHtml(forSale.price)}` : ''}</a>`
        + (withNote && forSale.note ? `<span class="buy-note">${escapeHtml(forSale.note)}</span>` : '');
}

// Body copy: description + company credit (subtitle is kept separate so it
// can be rendered with its own visual style).
function displayDescription(p) {
    const parts = [
        p.description || '',
        p.company ? String(p.company).trim() : '',
    ].filter(Boolean);
    // Hiding both description and company would otherwise stack two identical
    // markers; one redaction bar says it just as well.
    return parts.filter((s, i) => !(s === LOCKED_TEXT && parts[i - 1] === LOCKED_TEXT)).join('\n\n');
}

function normalizeProject(raw) {
    const p = withPlaceholders(raw);
    const m = p.media || {};
    const gallery = Array.isArray(m.gallery)
        ? m.gallery.filter(g => g && g.src).map(g => ({
            src: g.src,
            alt: g.alt || p.title || '',
            // Decrypted media arrives as a blob URL with no extension, so an
            // explicit type on the item wins over sniffing the path.
            type: g.type || mediaType(g.src),
        }))
        : [];
    return {
        id: p.id,
        title: p.title || '',
        module: p.module,
        subtitle: p.subtitle ? String(p.subtitle).trim() : '',
        description: displayDescription(p),
        status: p.status || 'published',
        cover: m.cover || null,
        gallery,
        isAudio: !!m.audio,
        audio: m.audio || null,
        waveIndex: m.waveIndex ?? null,
        isPrivate: !!p._private,
        isLocked: !!p._locked,
        forSale: p.forSale || null,
        surface: Array.isArray(p.surface) ? p.surface : [],
    };
}

function stopAllAudio() {
    if (!audio.paused) audio.pause();
    waveObjects.forEach(w => w.deactivate());
    currentlyPlayingSrc = null;
}

function toggleAudio(project, waveObj) {
    const src = project.audio;
    const isSame = currentlyPlayingSrc === src;
    if (!audio.paused && isSame) {
        audio.pause();
        waveObj.deactivate();
        currentlyPlayingSrc = null;
        return;
    }
    waveObjects.forEach(w => w.deactivate());
    waveObj.activate();
    audio.src = src;
    currentlyPlayingSrc = src;
    audio.play();
}

function publishedProjects() {
    return allProjects.filter(p => {
        const s = p.status || 'published';
        return s !== 'draft' && s !== 'locked';
    });
}

function filteredProjects(filter) {
    const list = publishedProjects();
    return filter === 'all' ? list : list.filter(p => p.module === filter);
}

function surfaceFilteredProjects(surfaceKey) {
    return publishedProjects().filter(p => Array.isArray(p.surface) && p.surface.includes(surfaceKey));
}

// The shop is one feed: every object you might buy, gathered in a single grid.
// An entry belongs in the shop if it's explicitly for sale, tagged for an
// own/* surface, or is an object module. "furniture" is the only object module
// in the schema — "editions" is an own/* surface, not a module, so it is
// matched by the surface clause below rather than here.
const SHOP_MODULES = new Set(['furniture']);
function shopProjects() {
    return publishedProjects().filter(p =>
        (p.forSale && p.forSale.url) ||
        SHOP_MODULES.has(p.module) ||
        (Array.isArray(p.surface) && p.surface.some(s => s.startsWith('own/')))
    );
}

function setOperationalNote(key) {
    const note = document.getElementById('op-note');
    if (!note) return;
    const t = OP_NOTES[key] || OP_NOTES.landing;
    note.innerHTML = `<p class="note">${t.title}</p><p class="note">${t.body}</p>`;
}

function setSidebarMode(mode, project) {
    const details = document.querySelector('.sidebar .project-details');
    if (mode === 'detail' && project) {
        details?.classList.remove('hidden');
        details.querySelector('.project-title').textContent = `${project.id} — ${project.title}`;
        const moduleEl = details.querySelector('.project-module');
        const privateBadge = project.isPrivate ? ' · PRIVATE'
            : project.isLocked ? ' · LOCKED' : '';
        moduleEl.textContent = `${project.module}${privateBadge}`;
        const descEl = details.querySelector('.project-description');
        const body = descriptionHTML(project.description);
        if (project.subtitle) {
            descEl.innerHTML = `<span class="project-subtitle">${descriptionHTML(project.subtitle)}</span>${body}`;
        } else {
            descEl.innerHTML = body;
        }
        const buyEl = details.querySelector('.project-buy');
        buyEl.innerHTML = buyButtonHTML(project.forSale);
        buyEl.hidden = !buyEl.innerHTML;
        setOperationalNote('detail');
    } else {
        details?.classList.add('hidden');
        setOperationalNote(mode in OP_NOTES ? mode : 'landing');
    }
}

// --- Sticky page bar (topbar) ---
// One static bar (index.html) whose variant is chosen by body[data-topnav].
// 'work'/'archive' show the title + horizontal nav; 'home' shows the status
// line (and runs a live clock). Any other route (shop/detail/unlock) clears it,
// leaving the sidebar as the only nav — matching the pre-existing behaviour.
function setTopbar(mode) {
    if (mode) document.body.dataset.topnav = mode;
    else delete document.body.dataset.topnav;
    // Unfold the active section's sublinks to the right of its top-level
    // label; collapse the others. (Which section you're in is shown by the
    // bold top-level link — no separate page title needed.)
    document.querySelectorAll('.tb-group').forEach(g => {
        g.classList.toggle('is-open', g.dataset.tb === mode);
    });

    // The bar's one cross-section move: back up to the grid — flooded if the
    // visitor came down through the archive, so they land where they left.
    const tbBack = document.querySelector('.tb-back');
    if (tbBack) {
        tbBack.onclick = (ev) => {
            ev.preventDefault();
            if (plateActive) { pageScrollTo({ top: 0, behavior: 'smooth' }); return; }
            plateFloodOnEnter = (mode === 'archive');
            location.hash = '#/';
        };
    }
    if (mode) {
        // The bar's height varies (Work fits one line; Archive's module filters
        // can wrap at narrower widths). Publish the real height as --topbar-h so
        // the feed's scroll-padding lands projects a consistent gap below it.
        // Measure now, then again once the sublink unfold has settled (it can
        // change the wrap and therefore the height).
        measureTopbar();
        setTimeout(measureTopbar, 380);
    }
    // Home and shop both carry the name + live clock status line, so keep the
    // clock ticking for either; every other route clears it.
    if (mode === 'home' || mode === 'own') startHomeClock();
    else stopHomeClock();
}

function measureTopbar() {
    const bar = document.querySelector('.topbar');
    if (bar && bar.offsetHeight && document.body.dataset.topnav) {
        document.documentElement.style.setProperty('--topbar-h', bar.offsetHeight + 'px');
    }
}

let homeClockTimer = null;
function startHomeClock() {
    stopHomeClock();
    const tick = () => {
        const c = document.querySelector('.tb-clock');
        if (c) c.textContent = new Date().toTimeString().slice(0, 8);
    };
    tick();
    homeClockTimer = setInterval(tick, 1000);
}
function stopHomeClock() {
    if (homeClockTimer) { clearInterval(homeClockTimer); homeClockTimer = null; }
}

// Easter egg: clicking the ".XYZ" of the ZUCCARELLI.XYZ name plots a
// cartesian/blueprint grid over the main content (with origin crosshair + a
// live cursor read-out). The name lives in both the sidebar and the home
// topbar, so any ".XYZ" toggles it. Pure decoration — the overlay is
// pointer-events:none, so it never blocks the page.
function bindCartesianEgg() {
    const eggs = Array.from(document.querySelectorAll('.brand-egg'));
    const grid = document.querySelector('.cartesian-grid');
    if (!eggs.length || !grid) return;
    const readout = grid.querySelector('.cart-readout');
    const toggle = (e) => {
        // The sidebar trigger sits inside the home link — don't navigate.
        e.preventDefault();
        e.stopPropagation();
        const on = document.body.classList.toggle('cartesian');
        eggs.forEach(el => el.setAttribute('aria-pressed', on ? 'true' : 'false'));
    };
    eggs.forEach(el => {
        el.addEventListener('click', toggle);
        // Span triggers (inside the <a>) need explicit keyboard activation.
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') toggle(e);
        });
    });
    // Cursor coordinates relative to the screen centre (the origin).
    window.addEventListener('pointermove', (e) => {
        if (!document.body.classList.contains('cartesian') || !readout) return;
        const x = Math.round(e.clientX - window.innerWidth / 2);
        const y = Math.round(window.innerHeight / 2 - e.clientY);
        readout.textContent = `(${x}, ${y})`;
    }, { passive: true });
}

function setActiveSection(name) {
    // Drives sidebar group visibility via CSS (body[data-section="..."])
    document.body.dataset.section = name;
    // Highlight the active top-level group
    document.querySelectorAll('.sb-section').forEach(li => {
        li.classList.toggle('is-active', li.dataset.section === name);
    });
    // The Work submenu is force-opened by renderWork (#work-sub.open). Hash
    // navigation never reloads, so collapse it again whenever we leave Work —
    // otherwise the Engineering / Product row stays stuck open on Shop /
    // Archive (most visible in the mobile top bar).
    if (name !== 'work') {
        const workSub = document.getElementById('work-sub');
        if (workSub && workSub.classList.contains('open')) {
            workSub.classList.remove('open');
            document.querySelector('[data-target="work-sub"]')?.setAttribute('aria-expanded', 'false');
        }
    }
}

function markActiveSidebarLink(hash, moduleFilter) {
    // The nav lives in two roots now — the sidebar and the topbar — so sync
    // active states across both.
    const roots = [document.querySelector('.sidebar'), document.querySelector('.topbar')].filter(Boolean);
    if (!roots.length) return;
    const normalized = hash ? hash.replace(/\/$/, '') : null;
    roots.forEach(root => {
        root.querySelectorAll('a[aria-current="page"]').forEach(a => a.removeAttribute('aria-current'));
        root.querySelectorAll('.module-filter.is-active').forEach(a => a.classList.remove('is-active'));
        if (normalized) {
            const link = root.querySelector(`a[href="${normalized}"]`) || root.querySelector(`a[href="${normalized}/"]`);
            if (link) link.setAttribute('aria-current', 'page');
        }
        if (moduleFilter && moduleFilter !== 'all') {
            const mf = root.querySelector(`.module-filter[data-module="${moduleFilter}"]`);
            if (mf) mf.classList.add('is-active');
        }
    });
}

// --- Homepage helpers (archive grid / asymmetric lattice) ---
// Ported from the "Archive Grid" design handoff: a square lattice where each
// project = an icon cell + a label cell directly below it, scattered across the
// grid with deliberate empty squares. Clicking an icon opens a modal preview.

const NAV_LINKS = [
    { kind: 'link', word: 'Work',    tag: 'WK', href: '#/work' },
    { kind: 'link', word: 'Archive', tag: 'AR', href: '#/archive' },
];

// L2 city-map homepage: the landing lattice charts only the live landing
// entries onto an irregular island footprint. '#' = a lattice cell exists,
// '.' = water/street (no element rendered) — that's what makes the edge
// irregular. Kept compact (11×7) so the cells match the archive grid's size
// and the whole island fits the viewport. Tune the silhouette freely.
const HOME_MASK = [
    '...####....',
    '..######...',
    '.####.####.',
    '.########..',
    '.#######...',
    '..#####.#..',
    '...####....',
];

// module → grid category code + placeholder glyph type
const MODULE_CAT = {
    music: 'MUS', furniture: 'FUR', engineering: 'ENG',
    design: 'DES', art: 'ART',
};
const MODULE_GLYPH = {
    music: 'wave', furniture: 'shell', engineering: 'blob',
    design: 'bars', art: 'pixels',
};

function toGridProject(input) {
    const raw = withPlaceholders(input);
    const mod = raw.module || '';
    // Overlay description: keep subtitle inline since the overlay renders
    // all copy as one block (no separate subtitle element).
    const parts = [
        raw.subtitle ? String(raw.subtitle).trim() : '',
        raw.description || '',
        raw.company ? String(raw.company).trim() : '',
    ].filter(Boolean);
    const fullDesc = parts
        .filter((s, i) => !(s === LOCKED_TEXT && parts[i - 1] === LOCKED_TEXT))
        .join('\n\n');
    return {
        id: raw.id,
        title: raw.title || '',
        cat: MODULE_CAT[mod] || mod.slice(0, 3).toUpperCase() || '—',
        glyph: MODULE_GLYPH[mod] || 'wave',
        cover: raw.media?.cover || null,
        year: raw.date ? String(raw.date).slice(0, 4) : '—',
        module: mod,
        description: fullDesc,
        isLocked: !!raw._locked,
        // Carried through for the mobile peek sheet, which stands in for the
        // full entry on phones (there is no feed there to put a BUY on).
        forSale: raw.forSale || null,
    };
}

// The grid cell figure: the project's cover SVG when it has one, otherwise the
// procedural glyph as a fallback (audio-only entries have no cover).
function homeFigure(p, stroke = 1.4) {
    return p.cover
        ? `<img src="${escapeHtml(p.cover)}" alt="" loading="lazy" decoding="async" />`
        : homeGlyphSvg(p.glyph, p.id, stroke);
}

// Seeded RNG (mulberry32) so layouts/glyphs are stable across renders.
function mul32(a) {
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function seedOf(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}

// ---- procedural glyphs (viewBox 0 0 120 120, stroke=currentColor) ----
function waveformPath(rng, freq, amp, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
        const x = 22 + (76 * i) / n;
        const y = 60 + Math.sin((i / n) * Math.PI * 2 * freq + rng() * 6) * amp
            + (rng() - 0.5) * amp * 0.5;
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return 'M' + pts.join(' L');
}
const GLYPH_BUILDERS = {
    wave(rng) {
        return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">`
            + `<line x1="22" y1="60" x2="98" y2="60" stroke-width="1" opacity="0.35"/>`
            + `<path d="${waveformPath(rng, 3 + rng() * 2, 14, 60)}" stroke-width="2"/>`
            + `<path d="${waveformPath(rng, 6 + rng() * 3, 9, 60)}" stroke-width="1" opacity="0.55" stroke-dasharray="1 2.5"/>`
            + `</g>`;
    },
    shell(rng) {
        const ribs = 5 + Math.floor(rng() * 2);
        const top = 30, bot = 84, cx = 60, rx = 34;
        let lines = '';
        for (let i = 1; i < ribs; i++) {
            const x = cx - rx + (2 * rx * i) / ribs;
            const curve = (x - cx) / rx;
            lines += `<path d="M${x} ${bot} C ${x + curve * 8} ${top + 18}, ${cx + curve * 14} ${top + 4}, ${cx} ${top}" fill="none" stroke-width="1.5"/>`;
        }
        return `<g stroke-linecap="round" stroke-linejoin="round">`
            + `<path d="M${cx - rx} ${bot} A ${rx} ${rx} 0 0 1 ${cx + rx} ${bot}" fill="none" stroke-width="2"/>`
            + `<line x1="${cx - rx}" y1="${bot}" x2="${cx + rx}" y2="${bot}" stroke-width="2"/>`
            + `<path d="M${cx - rx + 4} ${bot - 16} A ${rx - 4} ${rx - 4} 0 0 1 ${cx + rx - 4} ${bot - 16}" fill="none" stroke-width="1" opacity="0.5"/>`
            + lines + `</g>`;
    },
    blob(rng) {
        const n = 7, cx = 60, cy = 58, base = 30;
        const pts = [];
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 - Math.PI / 2;
            const r = base * (0.7 + rng() * 0.55) * (1 + 0.25 * Math.cos(a * 2));
            pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.92]);
        }
        let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
        for (let i = 1; i <= n; i++) {
            const p = pts[i % n], prev = pts[(i - 1) % n];
            const mx = (p[0] + prev[0]) / 2, my = (p[1] + prev[1]) / 2;
            d += ` Q ${prev[0].toFixed(1)} ${prev[1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
        }
        d += ' Z';
        return `<g fill="none" stroke-linejoin="round">`
            + `<path d="${d}" stroke-width="2"/>`
            + `<line x1="${cx}" y1="${cy + 4}" x2="${cx}" y2="92" stroke-width="1" opacity="0.4"/>`
            + `<line x1="${cx - 9}" y1="92" x2="${cx + 9}" y2="92" stroke-width="2"/>`
            + `</g>`;
    },
    pixels(rng) {
        let cells = '';
        const g = 6, step = 76 / g, o = 22;
        for (let r = 0; r < g; r++) {
            for (let c = 0; c < g; c++) {
                const v = rng();
                if (v < 0.42) continue;
                const filled = v > 0.72;
                cells += `<rect x="${(o + c * step + 1.2).toFixed(1)}" y="${(o + r * step + 1.2).toFixed(1)}" width="${(step - 2.4).toFixed(1)}" height="${(step - 2.4).toFixed(1)}" fill="${filled ? 'currentColor' : 'none'}" stroke-width="1"/>`;
            }
        }
        return `<g>${cells}</g>`;
    },
    rings(rng) {
        let rings = '';
        const cx = 60, cy = 60;
        const count = 4 + Math.floor(rng() * 2);
        for (let i = 0; i < count; i++) {
            const rr = 8 + (i * 30) / count;
            const dx = (rng() - 0.5) * 8, dy = (rng() - 0.5) * 8;
            rings += `<circle cx="${(cx + dx).toFixed(1)}" cy="${(cy + dy).toFixed(1)}" r="${rr.toFixed(1)}" fill="none" stroke-width="${i === 0 ? 2 : 1.3}" opacity="${i === 0 ? 1 : 0.7}"/>`;
        }
        return `<g>${rings}</g>`;
    },
    lissajous(rng) {
        const a = 2 + Math.floor(rng() * 3), b = 3 + Math.floor(rng() * 3);
        const ph = rng() * Math.PI, pts = [];
        for (let i = 0; i <= 120; i++) {
            const t = (i / 120) * Math.PI * 2;
            const x = 60 + Math.sin(a * t + ph) * 34;
            const y = 60 + Math.sin(b * t) * 30;
            pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        }
        return `<path d="M${pts.join(' L')}" fill="none" stroke-width="1.5" stroke-linejoin="round"/>`;
    },
    bars(rng) {
        let bars = '';
        const n = 7, o = 22, step = 76 / n, bot = 90;
        for (let i = 0; i < n; i++) {
            const h = 14 + rng() * 50;
            const x = (o + i * step + step / 2).toFixed(1);
            bars += `<line x1="${x}" y1="${bot}" x2="${x}" y2="${(bot - h).toFixed(1)}" stroke-width="${(step - 4).toFixed(1)}" opacity="0.9"/>`;
        }
        return `<g stroke-linecap="butt">${bars}</g>`;
    },
};

function homeGlyphSvg(type, seed, stroke = 2) {
    const rng = mul32(seedOf(seed || type));
    const build = GLYPH_BUILDERS[type] || GLYPH_BUILDERS.wave;
    return `<svg viewBox="0 0 120 120" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" `
        + `style="display:block;color:currentColor" stroke="currentColor" stroke-width="${stroke}" `
        + `vector-effect="non-scaling-stroke">${build(rng)}</svg>`;
}

// Build an asymmetric lattice: projects = 2-cell (icon+label), links = 1-cell.
function homeBuildLayout(cols, items, seed, airiness) {
    const rng = mul32(seed);
    const occ = new Set();
    const key = (r, c) => r + ',' + c;
    const free = (r, c) => c >= 0 && c < cols && !occ.has(key(r, c));

    const order = items.slice();
    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }

    const placed = [];
    let cursor = Math.floor(rng() * Math.min(2, cols));
    let maxRow = 0;
    for (const it of order) {
        cursor += Math.floor(rng() * (airiness + 1));
        let r = 0, c = 0, guard = 0;
        const needTwo = it.kind !== 'link';
        while (guard++ < 5000) {
            r = Math.floor(cursor / cols); c = cursor % cols;
            if (free(r, c) && (!needTwo || free(r + 1, c))) break;
            cursor++;
        }
        occ.add(key(r, c));
        if (needTwo) occ.add(key(r + 1, c));
        placed.push({ it, r, c });
        maxRow = Math.max(maxRow, needTwo ? r + 1 : r);
        cursor = r * cols + c + 1;
    }
    const rows = maxRow + 1;
    const map = {};
    for (const { it, r, c } of placed) {
        if (it.kind === 'link') {
            map[key(r, c)] = { kind: 'link', link: it };
        } else {
            map[key(r, c)] = { kind: 'icon', p: it };
            map[key(r + 1, c)] = { kind: 'label', p: it };
        }
    }
    return { rows, cols, map, placed };
}

// L2 city-map placement: scatter the items across an irregular boolean mask
// instead of the rectangular grid. Seeded by `seed` (the random HOME_SEED), so
// the markers land in a different spot on the island on every visit — the same
// "rearranges on each load" behaviour the original scatter homepage had.
// Returns the same { rows, cols, map, placed } shape as homeBuildLayout so
// buildHomeCell + the hover/keyboard code work unchanged. Water cells (mask
// '.') host nothing; renderLattice skips them.
function homeBuildMaskLayout(mask, items, seed) {
    const rows = mask.length;
    const cols = mask[0].length;
    const isLand = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols && mask[r][c] === '#';
    const key = (r, c) => r + ',' + c;
    const dist = (a, b) => Math.max(Math.abs(a.r - b.r), Math.abs(a.c - b.c));
    const rng = mul32((seed >>> 0) || 1);
    const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    };

    const occ = new Set();
    const map = {};
    const placed = [];
    const taken = []; // cells already used by a marker (for spread checks)

    // Pick the first free candidate that keeps clear of the markers already
    // placed; relax the minimum spacing until something fits, so the few
    // markers stay scattered rather than clustering.
    const pick = (candidates, needsLabel) => {
        for (let minD = 3; minD >= 0; minD--) {
            for (const s of candidates) {
                if (occ.has(key(s.r, s.c))) continue;
                if (needsLabel && occ.has(key(s.r + 1, s.c))) continue;
                if (taken.every(t => dist(t, s) >= minD)) return s;
            }
        }
        return null;
    };

    const works = shuffle(items.filter(it => it.kind !== 'link'));
    const links = items.filter(it => it.kind === 'link'); // keep WK/SH/AR order

    // An icon needs its label in the cell directly below it (the existing
    // 2-cell project unit) — so a work can only sit where both (r,c) and
    // (r+1,c) are land.
    const pairSlots = shuffle(
        [].concat(...Array.from({ length: rows }, (_, r) =>
            Array.from({ length: cols }, (_, c) => ({ r, c }))))
            .filter(s => isLand(s.r, s.c) && isLand(s.r + 1, s.c))
    );
    for (const w of works) {
        const slot = pick(pairSlots, true);
        if (!slot) break;
        occ.add(key(slot.r, slot.c));
        occ.add(key(slot.r + 1, slot.c));
        map[key(slot.r, slot.c)] = { kind: 'icon', p: w };
        map[key(slot.r + 1, slot.c)] = { kind: 'label', p: w };
        placed.push({ it: w, r: slot.r, c: slot.c });
        taken.push(slot);
    }

    // Nav links drop into the remaining free land cells, also scattered.
    const freeLand = shuffle(
        [].concat(...Array.from({ length: rows }, (_, r) =>
            Array.from({ length: cols }, (_, c) => ({ r, c }))))
            .filter(s => isLand(s.r, s.c) && !occ.has(key(s.r, s.c)))
    );
    for (const link of links) {
        const cell = pick(freeLand, false);
        if (!cell) continue;
        occ.add(key(cell.r, cell.c));
        map[key(cell.r, cell.c)] = { kind: 'link', link };
        placed.push({ it: link, r: cell.r, c: cell.c });
        taken.push(cell);
    }

    return { rows, cols, map, placed };
}

// Lattice mode: the homepage renders a compact, centered block beside the
// section nav ('home'); the archive grid view keeps the wider full-bleed
// layout ('archive'). latticeAiriness overrides the auto scatter when set.
let latticeMode     = 'archive';
let latticeAiriness = null;

function homeColsForWidth() {
    const w = window.innerWidth;
    if (latticeMode === 'home') {
        if (w < 560) return 4;
        if (w < 960) return 5;
        return 6;
    }
    const lg = 12; // desktop default (matches the attached design)
    if (w < 560) return 4; // mobile: 4-up (mobile exploration, grid A)
    if (w < 960) return Math.max(4, Math.round(lg * 0.62)); // ~7
    return lg;
}

function buildHomeCell(data) {
    if (!data) {
        const cell = document.createElement('div');
        cell.className = 'cell empty';
        return cell;
    }

    if (data.kind === 'link') {
        const cell = document.createElement('a');
        cell.className = 'cell link';
        cell.href = data.link.href;
        cell.innerHTML =
            `<div class="link-inner">` +
            `<span class="link-tag">${escapeHtml(data.link.tag)}</span>` +
            `<span class="link-word">${escapeHtml(data.link.word)}</span>` +
            `</div><span class="link-arrow">↗</span>`;
        return cell;
    }

    const cell = document.createElement('div');
    const p = data.p;
    cell.dataset.id = p.id;
    if (data.kind === 'icon') {
        cell.className = 'cell icon';
        cell.setAttribute('role', 'button');
        cell.setAttribute('aria-label', `${p.id} — ${p.title}`);
        cell.innerHTML = `<div class="icon-inner">`
            + `<div class="glyph">${homeFigure(p)}</div>`
            + `<span class="idx">${escapeHtml(p.id)}</span></div>`;
        cell.addEventListener('mouseenter', () => setHomeHot(p.id));
        cell.addEventListener('mouseleave', () => setHomeHot(null));
        // Archive grid: jump straight to the project in the feed below — no
        // intermediate preview popup. The homepage lattice keeps the popup.
        // On mobile the archive has no inline feed (simplified), so the grid
        // mirrors the list and opens the peek sheet instead.
        cell.addEventListener('click', () => {
            if (latticeMode === 'archive' && !isMobile()) scrollToFeedEntry(p.id, true);
            else openHomeOverlay(p);
        });
    } else {
        cell.className = 'cell label';
        cell.innerHTML = `<div class="label-inner">`
            + `<span class="l-id">${escapeHtml(p.id)}</span>`
            + `<span class="l-title">${escapeHtml(p.title)}</span>`
            + `<span class="l-meta">${escapeHtml(p.cat)} · ${escapeHtml(p.year)}</span></div>`;
        cell.addEventListener('mouseenter', () => setHomeHot(p.id));
        cell.addEventListener('mouseleave', () => setHomeHot(null));
    }
    return cell;
}

// The homepage charts the landing entries onto the irregular city-map island
// (L2); the archive grid and narrow homepage keep the rectangular scatter.
function homeUsesCityMap() {
    return latticeMode === 'home' && !isMobile();
}

function renderLattice() {
    const grid = latticeGridEl;
    if (!grid) return;

    const useMask = homeUsesCityMap();
    let cols, isLand = null;
    if (useMask) {
        cols = HOME_MASK[0].length;
        isLand = (r, c) => r >= 0 && r < HOME_MASK.length && c >= 0 && c < cols
            && HOME_MASK[r][c] === '#';
        homeLayout = homeBuildMaskLayout(HOME_MASK, homeProjects, HOME_SEED);
    } else {
        cols = homeColsForWidth();
        const seed = HOME_SEED + cols;
        const airiness = latticeAiriness != null
            ? latticeAiriness
            : 1 + Math.round((12 - cols) / 4);
        homeLayout = homeBuildLayout(cols, homeProjects, seed, airiness);
    }
    homeCols = cols;
    homeLayoutSig = useMask ? 'mask' : 'cols' + cols;
    homeOrder = [...homeLayout.placed]
        .filter(x => x.it.kind !== 'link')
        .sort((a, b) => a.r - b.r || a.c - b.c)
        .map(x => x.it);

    grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    grid.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let r = 0; r < homeLayout.rows; r++) {
        for (let c = 0; c < cols; c++) {
            // Water cells render nothing — that's what makes the coastline
            // irregular.
            if (useMask && !isLand(r, c)) continue;
            const data = homeLayout.map[r + ',' + c] || null;
            const el = buildHomeCell(data);
            // Per-cell coastline hairlines: every cell draws right+bottom (the
            // base .cell rule); add top/left only where there's water (or the
            // grid edge) beyond — a complete lattice with no doubled interior
            // lines.
            if (useMask) {
                if (!isLand(r - 1, c)) el.classList.add('edge-top');
                if (!isLand(r, c - 1)) el.classList.add('edge-left');
            }
            el.style.gridColumn = String(c + 1);
            el.style.gridRow    = String(r + 1);
            frag.appendChild(el);
        }
    }
    grid.appendChild(frag);

    // City-map mode draws its hairlines per-cell, so the wrap drops the
    // container's top/left border and the map furniture (compass, scale,
    // coordinates) layers over the frame.
    const wrap = grid.closest('.lattice-wrap');
    if (wrap) wrap.classList.toggle('land-map', useMask);
    document.body.classList.toggle('home-citymap', useMask);
    if (useMask) {
        const coords = document.querySelector('.map-furniture .mm-coords');
        if (coords) coords.textContent = `${homeLayout.cols} × ${homeLayout.rows} cells`;
    }

    applyHomeHot();
}

// Mount the lattice into a given .grid element from a set of grid-format
// projects, then wire up keyboard traversal and responsive re-flow. Both the
// homepage and the archive grid view go through here so they look and behave
// identically. Always paired with cleanupHome() (run by hideAllStages).
function mountLattice(gridEl, gridProjects) {
    latticeGridEl = gridEl;
    homeProjects  = gridProjects;
    homeHoverId   = null;
    homeFocusId   = null;
    homeOpenId    = null;

    renderLattice();

    homeKbHandler = makeHomeKeyHandler();
    window.addEventListener('keydown', homeKbHandler);

    // Re-flow the lattice when the column count changes on resize
    let resizeTimer = null;
    homeResizeHandler = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            // Re-flow when the column count changes, or when crossing the
            // mobile boundary swaps the city-map mask for the scatter (or back).
            const sig = homeUsesCityMap() ? 'mask' : 'cols' + homeColsForWidth();
            if (sig !== homeLayoutSig) renderLattice();
        }, 150);
    };
    window.addEventListener('resize', homeResizeHandler);
}

function setHomeHot(id) {
    homeHoverId = id;
    applyHomeHot();
}

// Apply the .hot class (hover OR keyboard focus) to both cells of a project,
// and reveal its label (labelMode: hover).
function applyHomeHot() {
    const grid = latticeGridEl;
    if (!grid) return;
    const hot = homeHoverId || homeFocusId;
    grid.querySelectorAll('.cell.hot').forEach(c => c.classList.remove('hot'));
    grid.querySelectorAll('.label-inner.show').forEach(c => c.classList.remove('show'));
    if (!hot) return;
    grid.querySelectorAll(`.cell[data-id="${hot}"]`).forEach(c => {
        c.classList.add('hot');
        const li = c.querySelector('.label-inner');
        if (li) li.classList.add('show');
    });
}

function scrollHomeFocusIntoView() {
    if (!homeFocusId) return;
    const grid = latticeGridEl;
    const cell = grid && grid.querySelector(`.cell.icon[data-id="${homeFocusId}"]`);
    if (cell) cell.scrollIntoView({ block: 'nearest' });
}

function homeFocusBy(dir) {
    if (!homeOrder.length) return;
    const cur = homeFocusId;
    let i = homeOrder.findIndex(p => p.id === cur);
    if (i < 0) {
        homeFocusId = homeOrder[0].id;
    } else if (dir === 'next') {
        homeFocusId = homeOrder[(i + 1) % homeOrder.length].id;
    } else if (dir === 'prev') {
        homeFocusId = homeOrder[(i - 1 + homeOrder.length) % homeOrder.length].id;
    } else {
        // up / down: move within the same column to the nearest project
        const cellOf = (id) => homeLayout.placed.find(x => x.it && x.it.id === id);
        const cc = cellOf(cur);
        // The focused entry is always one the current layout placed — but a
        // re-flow between keystrokes could drop it, and reading .c off
        // undefined would kill the handler for the rest of the session.
        if (!cc) { homeFocusId = homeOrder[0].id; applyHomeHot(); return; }
        const cand = homeLayout.placed
            .filter(x => x.it.kind !== 'link' && x.c === cc.c && (dir === 'down' ? x.r > cc.r : x.r < cc.r))
            .sort((a, b) => dir === 'down' ? a.r - b.r : b.r - a.r)[0];
        if (cand) {
            homeFocusId = cand.it.id;
        } else {
            homeFocusId = dir === 'down'
                ? homeOrder[(i + 1) % homeOrder.length].id
                : homeOrder[(i - 1 + homeOrder.length) % homeOrder.length].id;
        }
    }
    homeHoverId = null;
    applyHomeHot();
    scrollHomeFocusIntoView();
}

// --- Grid project preview popup (the modal overlay from the design) ---

function buildOverlayHTML(p) {
    const desc = p.description ? `<p class="ovl-desc">${descriptionHTML(p.description)}</p>` : '';
    return `
        <div class="ovl">
            <div class="ovl-card">
                <div class="ovl-figure">${homeFigure(p, 1.6)}</div>
                <div class="ovl-meta">
                    <div class="ovl-row"><span>ID</span><b>${escapeHtml(p.id)}</b></div>
                    <div class="ovl-title">${escapeHtml(p.title)}</div>
                    <div class="ovl-row"><span>CATEGORY</span><b>${escapeHtml(p.cat)}</b></div>
                    <div class="ovl-row"><span>YEAR</span><b>${escapeHtml(p.year)}</b></div>
                    ${desc}
                    <div class="ovl-foot">
                        <button type="button" data-nav="-1">← prev</button>
                        <button type="button" data-nav="close">esc</button>
                        <button type="button" data-nav="1">next →</button>
                    </div>
                    <button type="button" class="ovl-open" data-open-full>open full entry →</button>
                </div>
            </div>
        </div>`;
}

// Mobile peek sheet: the figure becomes a swipeable photo ribbon (gallery only,
// no cover SVG), the "esc" and "open full entry" actions are gone — the sheet is
// dismissed by dragging the slot at the top — and the rest is a simplified card.
function buildMobileOverlayHTML(p) {
    const desc = p.description ? `<p class="ovl-desc">${descriptionHTML(p.description)}</p>` : '';
    const buy = buyButtonHTML(p.forSale);
    return `
        <div class="ovl ovl--mobile">
            <div class="ovl-card">
                <div class="ovl-handle" aria-label="close — tap, or drag down" role="button" tabindex="0"></div>
                <div class="ovl-ribbon"></div>
                <div class="ovl-meta">
                    <div class="ovl-row"><span>ID</span><b>${escapeHtml(p.id)}</b></div>
                    <div class="ovl-title">${escapeHtml(p.title)}</div>
                    <div class="ovl-row"><span>CATEGORY</span><b>${escapeHtml(p.cat)}</b></div>
                    <div class="ovl-row"><span>YEAR</span><b>${escapeHtml(p.year)}</b></div>
                    ${desc}
                    ${buy ? `<div class="ovl-buy">${buy}</div>` : ''}
                    <div class="ovl-foot">
                        <button type="button" data-nav="-1">← prev</button>
                        <button type="button" data-nav="1">next →</button>
                    </div>
                </div>
            </div>
        </div>`;
}

function openHomeOverlay(project) {
    const shell = document.getElementById('home-overlay');
    if (!shell) return;
    homeOpenId = project.id;
    homeFocusId = project.id;
    document.body.style.overflow = 'hidden';

    const mobile = isMobile();
    shell.innerHTML = mobile ? buildMobileOverlayHTML(project) : buildOverlayHTML(project);
    shell.hidden = false;

    if (mobile) {
        // The figure slot becomes the project's photo ribbon — cover SVG dropped,
        // starting on the first picture (imagesOnly drops PDFs, hideDesc keeps the
        // copy in the card below). Reuses the feed carousel so swipe/arrows match.
        const ribbon = shell.querySelector('.ovl-ribbon');
        const raw = allProjects.find(x => x.id === project.id);
        if (ribbon && raw) {
            ribbon.appendChild(buildFeedCarousel(normalizeProject(raw), {
                hideCover: true, hideDesc: true, imagesOnly: true,
            }));
        }
    }

    shell.querySelector('.ovl').addEventListener('click', closeHomeOverlay);
    shell.querySelector('.ovl-card').addEventListener('click', (e) => e.stopPropagation());
    shell.querySelectorAll('[data-nav]').forEach(btn => {
        btn.addEventListener('click', () => {
            const v = btn.dataset.nav;
            if (v === 'close') closeHomeOverlay();
            else navHomeOverlay(parseInt(v, 10));
        });
    });
    const openBtn = shell.querySelector('[data-open-full]');
    if (openBtn) openBtn.addEventListener('click', () => openFullEntry(project.id));
    if (mobile) attachSheetDrag(shell.querySelector('.ovl-card'));
    applyHomeHot();
}

// Drag-to-dismiss for the mobile peek sheet: grab the slot at the top and pull
// the sheet down. Past a threshold it slides away and closes (back to where you
// were); a short drag springs back. Pointer events cover touch + mouse.
function attachSheetDrag(card) {
    const handle = card && card.querySelector('.ovl-handle');
    if (!handle) return;
    let startY = 0, dy = 0, dragging = false, moved = false;

    const start = (clientY) => {
        dragging = true; startY = clientY; dy = 0; moved = false;
        card.style.transition = 'none';
    };
    const move = (clientY) => {
        if (!dragging) return;
        dy = Math.max(0, clientY - startY);
        if (Math.abs(clientY - startY) > 4) moved = true;
        card.style.transform = `translateY(${dy}px)`;
    };
    const end = () => {
        if (!dragging) return;
        dragging = false;
        card.style.transition = 'transform 0.24s cubic-bezier(0.2, 0.7, 0.3, 1)';
        if (dy > 96) {
            card.style.transform = 'translateY(100%)';
            card.addEventListener('transitionend', closeHomeOverlay, { once: true });
            setTimeout(closeHomeOverlay, 300);
        } else {
            card.style.transform = '';
        }
    };

    handle.addEventListener('touchstart', (e) => start(e.touches[0].clientY), { passive: true });
    handle.addEventListener('touchmove', (e) => {
        if (dragging && e.cancelable) e.preventDefault();
        move(e.touches[0].clientY);
    }, { passive: false });
    handle.addEventListener('touchend', end);
    handle.addEventListener('touchcancel', end);

    handle.addEventListener('mousedown', (e) => {
        start(e.clientY);
        const mm = (ev) => move(ev.clientY);
        const mu = () => { end(); window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
        window.addEventListener('mousemove', mm);
        window.addEventListener('mouseup', mu);
    });
    // A tap on the slot is a close, not a zero-length drag: it is marked up as
    // a button, so people press it instead of dragging. Only a real drag
    // (which sets `moved`) is left to the spring-back above.
    handle.addEventListener('click', () => { if (!moved) closeHomeOverlay(); });
    // Keyboard / assistive: activating the slot closes the sheet.
    handle.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); closeHomeOverlay(); }
    });
}

// Open the peek sheet for a project id (mobile list rows). Seeds the focus from
// the raw record; homeProjects (seeded by the list/grid renderer) drives prev/next.
function openOverlayById(id) {
    const raw = allProjects.find(p => p.id === id);
    if (!raw) return;
    // A direct #/archive/p/<id> deep-link can name any entry, including one
    // that's unpublished (draft) or locked and therefore absent from every
    // grid/feed. Don't let the sheet resurrect it — leave the visitor on the
    // grid, which already omits it.
    const s = raw.status || 'published';
    if (s === 'draft' || s === 'locked') return;
    openHomeOverlay(toGridProject(raw));
}

function navHomeOverlay(delta) {
    const projects = homeProjects.filter(p => p.kind !== 'link');
    if (!projects.length) return;
    const i = projects.findIndex(p => p.id === homeOpenId);
    const n = projects[(i + delta + projects.length) % projects.length];
    openHomeOverlay(n);
}

function closeHomeOverlay() {
    const shell = document.getElementById('home-overlay');
    homeOpenId = null;
    if (shell) { shell.hidden = true; shell.innerHTML = ''; }
    document.body.style.overflow = '';
}

// Set when "open full entry" is hit from a page that has no feed mounted (the
// homepage); renderArchive consumes it once the archive feed has rendered.
let pendingFeedScroll = null;

// Set when a direct #/shop or #/own URL is opened: applyRoute folds the route
// back to home and pops the shop "coming soon" door once home has rendered.
let pendingShopPopup = false;

// Scroll .main-content to a position. CSS scroll-snap silently cancels JS
// smooth scrolling, so for a smooth tween we lift snap for the duration and
// restore it on arrival — the target is itself a snap point, so the position
// holds and the bar-relative landing is preserved.
function scrollMainTo(top, smooth) {
    if (!smooth) {
        withoutScrollAnimation(mainEl, () => { mainEl.scrollTop = top; });
        return;
    }
    if (getComputedStyle(mainEl).scrollSnapType === 'none') {
        mainEl.scrollTo({ top, behavior: 'smooth' });
        return;
    }
    mainEl.style.scrollSnapType = 'none';
    void mainEl.offsetHeight;   // force the 'none' to apply before the tween starts
    mainEl.scrollTo({ top, behavior: 'smooth' });
    let done = false;
    const restore = () => {
        if (done) return;
        done = true;
        mainEl.removeEventListener('scrollend', restore);
        mainEl.style.scrollSnapType = '';
    };
    mainEl.addEventListener('scrollend', restore);
    setTimeout(restore, 1000);   // fallback if scrollend never fires
}

// Smooth-scroll the on-page archive feed to a project's entry. Returns false
// when the feed isn't mounted (e.g. opened from the homepage).
function scrollToFeedEntry(id, smooth = true) {
    if (!id || feedEl.hidden) return false;
    const sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id;
    const el = feedEl.querySelector(`.feed-entry[data-id="${sel}"]`);
    if (!el) return false;
    if (docScrolls()) {
        // Document scroller (mobile): land below the sticky top bar.
        const bar = document.querySelector('.sidebar');
        const barH = bar && getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0;
        const y = el.getBoundingClientRect().top + window.scrollY - barH;
        if (smooth) window.scrollTo({ top: y, behavior: 'smooth' });
        else withoutScrollAnimation(document.documentElement, () => window.scrollTo(0, y));
    } else {
        // Desktop scroller: measure from live rects — the feed is its own
        // positioning context, so el.offsetTop is measured against the feed
        // rather than the scroller and lands ~900px off.
        const pad = parseFloat(getComputedStyle(mainEl).scrollPaddingTop) || 0;
        const delta = el.getBoundingClientRect().top - mainEl.getBoundingClientRect().top;
        scrollMainTo(Math.max(0, mainEl.scrollTop + delta - pad), smooth);
    }
    return true;
}

// The popup's "open full entry" action: close the popup and navigate to the
// project's natural home — work section if it has a work/* surface tag,
// archive otherwise. If the feed is already mounted, scroll directly.
function openFullEntry(id) {
    closeHomeOverlay();
    if (!scrollToFeedEntry(id)) {
        const raw = allProjects.find(p => p.id === id);
        const surfaces = (raw && Array.isArray(raw.surface)) ? raw.surface : [];
        const workSurface = surfaces.find(s => s.startsWith('work/'));
        pendingFeedScroll = id;
        location.hash = workSurface ? `#/${workSurface}` : '#/archive';
    }
}

// Esc / ←→ inside the preview belong to the preview, not to the lattice that
// happened to open it — the mobile sheet is reached from list rows and work
// cards, where no lattice is mounted. Bound once at boot; the lattice handler
// below stands down while the preview is open.
function bindOverlayKeys() {
    window.addEventListener('keydown', (e) => {
        if (!homeOpenId) return;
        if (e.key === 'Escape') closeHomeOverlay();
        else if (e.key === 'ArrowRight') navHomeOverlay(1);
        else if (e.key === 'ArrowLeft') navHomeOverlay(-1);
    });
}

function makeHomeKeyHandler() {
    return function onHomeKey(e) {
        // Active whenever a lattice is mounted (homepage or archive grid view).
        if (!latticeGridEl) return;
        if (homeOpenId) return;   // the preview owns the keyboard — see above

        if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
            e.preventDefault();
            homeFocusBy(
                e.key === 'ArrowRight' ? 'next'
                : e.key === 'ArrowLeft' ? 'prev'
                : e.key === 'ArrowDown' ? 'down' : 'up'
            );
        } else if (e.key === 'Enter' && homeFocusId) {
            const p = homeProjects.find(x => x.id === homeFocusId);
            if (p) {
                if (latticeMode === 'archive') scrollToFeedEntry(p.id, true);
                else openHomeOverlay(p);
            }
        } else if (e.key === 'Escape') {
            homeFocusId = null;
            homeHoverId = null;
            applyHomeHot();
        }
    };
}

function cleanupHome() {
    if (homeKbHandler) {
        window.removeEventListener('keydown', homeKbHandler);
        homeKbHandler = null;
    }
    if (homeResizeHandler) {
        window.removeEventListener('resize', homeResizeHandler);
        homeResizeHandler = null;
    }
    closeHomeOverlay();
    document.body.classList.remove('home-citymap');
    // Drop the cells with the mount. Left in place they stay in the document
    // (hidden) as a second set of .cell[data-id] nodes for every later query
    // to trip over.
    if (latticeGridEl) latticeGridEl.innerHTML = '';
    latticeGridEl = null;
}

// --- End homepage helpers ---

function hideAllStages() {
    cleanupHome();
    plateCleanup();
    closeCodePrompt();
    unbindWorkScroll();
    unbindArchiveScroll();
    setTopbar(null);
    unmountLocator();
    const topBtn = document.querySelector('.archive-top');
    if (topBtn) { topBtn.hidden = true; topBtn.classList.remove('is-visible'); }
    homeSection.hidden = true;
    landingSection.hidden = true;
    indexSection.hidden = true;
    detailSection.hidden = true;
    unlockSection.hidden = true;
    // The shop "room" is a sibling inside #index; keep it from bleeding into
    // the archive/work views that share the section.
    const room = indexSection.querySelector('.shop-room');
    if (room) room.hidden = true;
}

// --- Row builder ---

function buildRow(rawProject, num, opts = {}) {
    const project = normalizeProject(rawProject);
    const row = document.createElement('a');
    row.className = 'project-row';
    if (opts.isShop) {
        row.href = `#/p/${project.id}`;
    } else if (opts.openOverlay) {
        // Mobile list rows (Work + Archive) open the peek sheet in place — the
        // same contextual card the homepage lattice unrolls. Href is a fallback.
        row.href = `#/archive/p/${encodeURIComponent(project.id)}`;
        row.addEventListener('click', (e) => { e.preventDefault(); openOverlayById(project.id); });
    } else {
        // Archive rows scroll straight down to the project in the feed below —
        // no intermediate popup. The href is a progressive-enhancement fallback.
        row.href = `#/archive/p/${encodeURIComponent(project.id)}`;
        row.addEventListener('click', (e) => { e.preventDefault(); scrollToFeedEntry(project.id, true); });
    }
    row.dataset.id = project.id;
    if (project.cover) row.dataset.cover = project.cover;
    const previewImg = project.gallery.find(g => g.type === 'image');  // thumbnails stay image-only
    if (previewImg) row.dataset.preview = previewImg.src;
    row.dataset.isAudio = project.isAudio ? '1' : '0';

    const dateText = rawProject.date || '—';
    const rightCol = opts.isShop && project.forSale?.price
        ? `<span class="row-price">${escapeHtml(project.forSale.price)}</span>`
        : `<span class="row-tags">${escapeHtml((rawProject.tags || []).join(' · ') || '')}</span>`;

    row.innerHTML = `
        <span class="row-num">${String(num).padStart(3, '0')}</span>
        <span class="row-id">${escapeHtml(project.id)}</span>
        <span class="row-title">${escapeHtml(project.title)}</span>
        <span class="row-date">${escapeHtml(dateText)}</span>
        <span class="row-module">${escapeHtml(project.module)}</span>
        ${rightCol}
    `;
    return row;
}

function updatePreview(row) {
    if (!row) {
        previewInner.innerHTML = '';
        return;
    }
    const cover = row.dataset.cover || row.dataset.preview;
    const isAudio = row.dataset.isAudio === '1';
    if (cover) {
        previewInner.innerHTML = `<img src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async" />`;
    } else if (isAudio) {
        previewInner.innerHTML = `<div class="preview-placeholder">${escapeHtml(row.dataset.id)}<br><small>audio</small></div>`;
    } else {
        previewInner.innerHTML = `<div class="preview-placeholder">${escapeHtml(row.dataset.id)}</div>`;
    }
}

// --- List / grid renderers (used by archive, shop, work/own sub-pages) ---

function renderListView(opts = {}) {
    stopAllAudio();
    waveObjects.length = 0;
    projectRows.innerHTML = '';

    let visible;
    if (opts.list) {
        visible = opts.list;                       // caller supplies the exact records
    } else if (opts.shop) {
        visible = publishedProjects().filter(p => p.forSale && p.forSale.url);
    } else if (opts.surface) {
        visible = surfaceFilteredProjects(opts.surface);
    } else {
        visible = filteredProjects(opts.filter || 'all');
    }

    visible.forEach((rawProject, i) => {
        const row = buildRow(rawProject, i + 1, { isShop: !!opts.isShopRow || !!opts.shop, openOverlay: !!opts.openOverlay });
        row.addEventListener('mouseenter', () => updatePreview(row));
        row.addEventListener('focus', () => updatePreview(row));
        projectRows.appendChild(row);
    });

    if (!visible.length) {
        const empty = document.createElement('p');
        empty.className = 'shop-empty';
        empty.textContent = opts.emptyText || 'Nothing here yet.';
        projectRows.appendChild(empty);
    }

    updatePreview(projectRows.firstElementChild);

    projectList.hidden = false;
    projectSection.hidden = true;
    feedEl.hidden = true;
    shopGridEl.hidden = true;

    if (opts.openOverlay) {
        // Mobile list (Work / Archive): physically tear down any archive lattice
        // left in the project-plane from a prior grid view, so the grid can never
        // bleed into the list — belt-and-braces on top of the hidden attribute.
        projectSection.classList.remove('lattice-wrap');
        projectSection.innerHTML = '';
    }
}

function renderGridView(filter) {
    stopAllAudio();
    waveObjects.length = 0;

    // The archive grid view reuses the homepage lattice (the "winner" grid)
    // so the whole site shares one grid language. Build a .grid host inside
    // the project-plane and mount the lattice into it, in full-bleed mode.
    latticeMode = 'archive';
    latticeAiriness = null;
    projectSection.innerHTML = '';
    projectSection.classList.add('lattice-wrap');
    const grid = document.createElement('div');
    grid.className = 'grid';
    projectSection.appendChild(grid);

    mountLattice(grid, filteredProjects(filter).map(toGridProject));

    projectList.hidden = true;
    projectSection.hidden = false;
    feedEl.hidden = true;
    shopGridEl.hidden = true;
}

// --- Vertical scroll feed (Work) ---
// Each entry is shown in full: a continuous horizontal ribbon whose first panel
// is the cover, second is the description ("NOTES"), and the rest are gallery
// photos. Each photo fills the band height at its natural width. The visitor
// scrolls vertically through entries and scrolls each one's ribbon sideways in
// place (arrows, trackpad/wheel, touch). See design-reference / the Work-feed handoff.

// Ordered slide list: description → media (cover omitted when hideCover is true).
// Each media slide carries its item ({ src, alt, type }) so the ribbon can render
// photos, videos, and PDFs the same way.
function buildFeedSlides(p, { hideCover = false, hideDesc = false, imagesOnly = false } = {}) {
    const media = [];
    if (!hideCover && p.cover) media.push({ src: p.cover, alt: p.title, type: 'image' });
    p.gallery.forEach(g => media.push({ src: g.src, alt: g.alt, type: g.type }));

    // The work feed is a clean, uniform image ribbon — drop PDF document
    // panels so every entry reads the same (videos autoplay like images).
    const visible = imagesOnly ? media.filter(m => m.type !== 'pdf') : media;

    const slides = [];
    if (visible.length) slides.push({ type: 'media', item: visible[0], lead: true });
    else slides.push({ type: 'glyph' });                        // line-art fallback
    const noteText = [p.subtitle, p.description].filter(Boolean).join('\n\n');
    if (!hideDesc && noteText) slides.push({ type: 'desc', text: noteText, id: p.id });
    for (let i = 1; i < visible.length; i++) slides.push({ type: 'media', item: visible[i] });
    return slides;
}

function buildFeedCarousel(p, { hideCover = false, hideDesc = false, imagesOnly = false } = {}) {
    const slides = buildFeedSlides(p, { hideCover, hideDesc, imagesOnly });
    const fig = document.createElement('figure');
    fig.className = 'feed-figure';

    const track = document.createElement('div');
    track.className = 'feed-track';
    slides.forEach(s => {
        const slide = document.createElement('div');
        let cls = 'feed-slide';
        if (s.type === 'desc') cls += ' is-desc';
        else if (s.type === 'glyph') cls += ' is-glyph';
        else if (s.item.type === 'video') cls += ' is-video';
        else if (s.item.type === 'pdf') cls += ' is-pdf';
        if (s.lead) cls += ' is-lead';
        slide.className = cls;
        if (s.type === 'media') {
            // Eager: ribbon slides are content-sized (width: auto), so a lazy
            // image starts 0px wide, never intersects the viewport, and never
            // loads — truncating the ribbon. The feed IS the content here.
            slide.innerHTML = mediaItemHTML(s.item, { eager: true });
            if (s.item.type === 'image') {
                const canvas = document.createElement('canvas');
                canvas.className = 'pix-canvas';
                const img = slide.querySelector('img');
                if (img) {
                    slide.appendChild(canvas);
                    if (img.complete && img.naturalWidth) {
                        pixelReveal(img, canvas);
                    } else {
                        img.addEventListener('load', () => pixelReveal(img, canvas), { once: true });
                    }
                }
            } else if (s.item.type === 'video') {
                const video = slide.querySelector('video');
                if (video) {
                    video.addEventListener('canplay', () => slide.classList.add('is-loaded'), { once: true });
                }
            }
        } else if (s.type === 'glyph') {
            slide.innerHTML = homeGlyphSvg(MODULE_GLYPH[p.module] || 'wave', p.id, 1.4);
        } else {
            slide.innerHTML = `<div class="feed-desc"><span class="feed-desc-label">${escapeHtml(s.id)} · NOTES</span><p>${descriptionHTML(s.text)}</p></div>`;
        }
        track.appendChild(slide);
    });
    fig.appendChild(track);

    // Arrows only render when there's more than one panel to scroll through. They
    // nudge the ribbon sideways; trackpad/wheel and touch scroll it natively.
    if (slides.length > 1) {
        const prev = document.createElement('button');
        prev.type = 'button'; prev.className = 'feed-arrow feed-prev';
        prev.setAttribute('aria-label', 'scroll left'); prev.textContent = '←';
        const next = document.createElement('button');
        next.type = 'button'; next.className = 'feed-arrow feed-next';
        next.setAttribute('aria-label', 'scroll right'); next.textContent = '→';

        // Deterministic animation: native smooth scrolling silently no-ops in
        // some embedded/transformed contexts, so tween scrollLeft ourselves.
        // Reduced-motion jumps instantly.
        const step = () => Math.max(track.clientWidth * 0.8, 240);
        const nudge = (dx) => {
            const from = track.scrollLeft;
            const to = Math.max(0, Math.min(from + dx, track.scrollWidth - track.clientWidth));
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                track.scrollTo({ left: to, behavior: 'instant' });
                return;
            }
            const t0 = performance.now();
            const dur = 280;
            const ease = (t) => 1 - Math.pow(1 - t, 3); // ease-out cubic
            let ticked = false;
            const frame = (now) => {
                ticked = true;
                const t = Math.min((now - t0) / dur, 1);
                track.scrollTo({ left: from + (to - from) * ease(t), behavior: 'instant' });
                if (t < 1) requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
            // Frozen-context insurance: if animation frames aren't being
            // serviced (offscreen/embedded iframes), land instantly.
            setTimeout(() => { if (!ticked) track.scrollTo({ left: to, behavior: 'instant' }); }, 120);
        };
        prev.addEventListener('click', (e) => { e.stopPropagation(); nudge(-step()); });
        next.addEventListener('click', (e) => { e.stopPropagation(); nudge(step()); });

        // Dim an arrow once the ribbon can't scroll any further that way.
        const syncArrows = () => {
            const max = track.scrollWidth - track.clientWidth - 1;
            prev.classList.toggle('is-disabled', track.scrollLeft <= 0);
            next.classList.toggle('is-disabled', track.scrollLeft >= max);
        };
        track.addEventListener('scroll', syncArrows, { passive: true });

        // The slide images are eager but not yet loaded when we first measure,
        // so scrollWidth can still equal clientWidth — which wrongly disables
        // "next" until the user nudges the ribbon and the scroll listener fires.
        // Re-sync as each media element lands, and whenever the track's own box
        // changes (viewport resize), so the arrows reflect the real overflow
        // straight away instead of after a manual scroll.
        track.querySelectorAll('img, video').forEach((m) => {
            if (m.tagName === 'IMG') {
                if (!(m.complete && m.naturalWidth)) {
                    m.addEventListener('load', syncArrows, { once: true });
                }
            } else {
                m.addEventListener('loadedmetadata', syncArrows, { once: true });
            }
        });
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(syncArrows).observe(track);
        }

        fig.append(prev, next);
        requestAnimationFrame(syncArrows);                          // measure once mounted
    }
    return fig;
}

// Render the whole feed column for a list of (raw) project records.
function renderFeedView(list, opts = {}) {
    feedEl.innerHTML = '';
    feedEl.classList.toggle('feed--work', !!opts.workFeed);
    // When appending (archive: feed sits below the grid/list), leave the
    // index/grid visible; otherwise the feed owns the stage on its own.
    if (!opts.append) {
        projectList.hidden = true;
        projectSection.hidden = true;
    }
    feedEl.hidden = false;
    shopGridEl.hidden = true;

    if (!list.length) {
        feedEl.innerHTML = `<p class="shop-empty">${escapeHtml(opts.emptyText || 'Nothing here yet.')}</p>`;
        return;
    }

    const frag = document.createDocumentFragment();
    list.forEach((raw) => {
        const p = normalizeProject(raw);
        const cat = MODULE_CAT[p.module] || (p.module || '').slice(0, 3).toUpperCase() || '—';
        const year = raw.date ? String(raw.date).slice(0, 4) : '—';
        const price = opts.isShop && raw.forSale && raw.forSale.price
            ? `<span class="feed-price">${escapeHtml(raw.forSale.price)}</span>` : '';

        const entry = document.createElement('article');
        entry.className = 'feed-entry';
        entry.dataset.id = p.id;
        entry.appendChild(buildFeedCarousel(p, { hideCover: !!opts.hideCover, hideDesc: !!opts.hideDesc, imagesOnly: !!opts.workFeed }));

        const meta = document.createElement('div');
        meta.className = 'feed-meta';
        // The feed entry is where an entry is shown in full, so it carries the
        // checkout link for anything for sale — there is no separate detail
        // page to put it on.
        const buy = buyButtonHTML(p.forSale);
        meta.innerHTML = `
            <div class="feed-tags">
                <span class="feed-id">${escapeHtml(p.id)}</span>
                <span class="feed-cat">${escapeHtml(cat)} · ${escapeHtml(year)}</span>
                ${price}
            </div>
            <h2 class="feed-title">${escapeHtml(p.title)}</h2>
            ${buy ? `<div class="feed-buy">${buy}</div>` : ''}`;
        entry.appendChild(meta);
        frag.appendChild(entry);
    });
    feedEl.appendChild(frag);
}

/* ---- Work feed: active-entry tracking ----
   On scroll, the entry whose centre is nearest the viewport centre
   drives the sidebar caption with a quiet cross-fade. */
let workActiveId = null;
let workRafPending = false;
let workScrollBound = false;

function updateWorkActive() {
    workRafPending = false;
    const mid = pageViewportH() / 2;
    let best = null, bestDist = Infinity;
    feedEl.querySelectorAll('.feed-entry').forEach(el => {
        const r = el.getBoundingClientRect();
        const d = Math.abs(r.top + r.height / 2 - mid);
        if (d < bestDist) { bestDist = d; best = el; }
    });
    if (!best) return;
    feedEl.querySelectorAll('.feed-entry.is-active').forEach(e => e.classList.remove('is-active'));
    best.classList.add('is-active');
    const id = best.dataset.id;
    if (id !== workActiveId) {
        workActiveId = id;
        paintWorkCaption(allProjects.find(p => p.id === id));
        updateLocator(id);
    }

    // Hide scroll hint once user has scrolled past the first entry;
    // on single-entry feeds it stays visible permanently.
    const hint = feedEl.querySelector('.work-scroll-hint');
    if (hint) {
        const entries = feedEl.querySelectorAll('.feed-entry');
        const entryIdx = Array.from(entries).indexOf(best);
        hint.classList.toggle('is-hidden', entries.length > 1 && entryIdx > 0);
    }
}

function paintWorkCaption(rawProject) {
    if (!rawProject) return;
    const p = normalizeProject(rawProject);
    const body = document.querySelector('.wc-body');
    if (!body) return;
    // Derive label from the work/* surface tag so every entry on the
    // Engineering page shows ENG and every entry on Product shows PRD,
    // regardless of the project's underlying module field.
    const WORK_CAT = { 'work/engineering': 'ENG', 'work/product': 'PRD' };
    const workSurface = (rawProject.surface || []).find(s => s.startsWith('work/'));
    const cat = (workSurface && WORK_CAT[workSurface])
        || MODULE_CAT[p.module]
        || (p.module || '').slice(0, 3).toUpperCase()
        || '—';
    const year = rawProject.date ? String(rawProject.date).slice(0, 4) : '—';
    const html = `
        <span class="wc-id">${escapeHtml(p.id)}</span>
        <span class="wc-title">${escapeHtml(p.title)}</span>
        <p class="wc-meta">${escapeHtml(cat)} · ${escapeHtml(year)}</p>
        ${p.subtitle ? `<p class="wc-subtitle">${escapeHtml(p.subtitle)}</p>` : ''}
        ${p.description ? `<p class="wc-desc">${descriptionHTML(p.description)}</p>` : ''}`;
    body.classList.add('is-swapping');
    setTimeout(() => {
        body.innerHTML = html;
        requestAnimationFrame(() => body.classList.remove('is-swapping'));
    }, 160);
}

function onWorkScroll() {
    if (!workRafPending) {
        workRafPending = true;
        requestAnimationFrame(updateWorkActive);
    }
}

function bindWorkScroll() {
    if (workScrollBound) return;
    // Both scrollers: only the live one fires (document on mobile).
    mainEl.addEventListener('scroll', onWorkScroll, { passive: true });
    window.addEventListener('scroll', onWorkScroll, { passive: true });
    workScrollBound = true;
}

function unbindWorkScroll() {
    if (!workScrollBound) return;
    mainEl.removeEventListener('scroll', onWorkScroll);
    window.removeEventListener('scroll', onWorkScroll);
    workScrollBound = false;
    workActiveId = null;
    const cap = document.querySelector('.work-caption');
    if (cap) cap.classList.remove('is-visible');
}

/* ---- Locator ----
   A miniaturised archive lattice in the sidebar: one cell per project,
   scattered into a 3-wide virtual grid with the occasional empty cell. A
   fixed 7-row window slides (translateY) so the active project's row stays
   centred as the visitor scrolls the feed. Mounted on Work and Archive;
   driven from updateWorkActive(). */
const LOC_COLS = 4;
const LOC_VISIBLE_ROWS = 4;
let locPlaced = null;   // [{ p, r, c }]
let locRows = 0;

function buildLocatorLayout(items) {
    // Fresh scatter on every mount: 0–1 empty cells between projects,
    // mirroring the archive grid's airy rhythm. A random seed each time
    // means the INDEX lattice arranges itself differently on every load.
    const rng = mul32((Math.random() * 4294967296) | 0);
    const placed = [];
    let cursor = Math.floor(rng() * LOC_COLS);
    for (const p of items) {
        cursor += 1 + Math.floor(rng() * 2);
        placed.push({ p, r: Math.floor(cursor / LOC_COLS), c: cursor % LOC_COLS });
    }
    return placed;
}

function mountLocator(rawProjects, opts = {}) {
    const box = document.querySelector('.locator');
    const grid = document.querySelector('.locator-grid');
    if (!box || !grid || !rawProjects || !rawProjects.length) { unmountLocator(); return; }

    const items = rawProjects.map(toGridProject);
    locPlaced = buildLocatorLayout(items);
    locRows = Math.max(LOC_VISIBLE_ROWS, locPlaced[locPlaced.length - 1].r + 1);

    // Render the FULL grid the way the archive lattice does — every cell is a
    // real bordered square; project cells carry the cover, the rest are empty
    // spacers. Row-major order lets the grid auto-flow into the 3 columns.
    const map = {};
    locPlaced.forEach(({ p, r, c }) => { map[r + ',' + c] = p; });

    grid.style.transform = '';
    grid.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let r = 0; r < locRows; r++) {
        for (let c = 0; c < LOC_COLS; c++) {
            const p = map[r + ',' + c];
            let cell;
            if (p) {
                cell = document.createElement('button');
                cell.type = 'button';
                cell.className = 'loc-cell';
                cell.dataset.id = p.id;
                cell.title = `${p.id} — ${p.title}`;
                cell.setAttribute('aria-label', `${p.id} — ${p.title}`);
                // Same figure as the archive grid: the project's cover icon
                // (heavier glyph stroke as fallback so it still reads small).
                cell.innerHTML = `<div class="loc-fig">${homeFigure(p, 6)}</div>`;
                cell.addEventListener('click', () => scrollToFeedEntry(p.id, true));
            } else {
                cell = document.createElement('div');
                cell.className = 'loc-cell loc-empty';
            }
            frag.appendChild(cell);
        }
    }
    grid.appendChild(frag);

    // Work shows the locator immediately; Archive starts it hidden and reveals
    // it on scroll into the feed (updateArchiveCaption), since the grid owns
    // the top of the page there.
    const show = !opts.startHidden;
    box.classList.toggle('is-visible', show);
    box.setAttribute('aria-hidden', show ? 'false' : 'true');
}

function updateLocator(activeId) {
    const grid = document.querySelector('.locator-grid');
    if (!grid || !locPlaced) return;
    grid.querySelectorAll('.loc-cell.is-active').forEach(c => c.classList.remove('is-active'));
    const hit = locPlaced.find(x => x.p.id === activeId);
    if (!hit) return;
    const sel = (window.CSS && CSS.escape) ? CSS.escape(activeId) : activeId;
    grid.querySelector(`.loc-cell[data-id="${sel}"]`)?.classList.add('is-active');

    // Slide the window so the active row sits in the middle (clamped to the
    // grid bounds). Square cells: row height = viewport width / 3.
    const vp = grid.parentElement;
    const cellH = vp.clientWidth / LOC_COLS;
    const maxShift = Math.max(0, locRows - LOC_VISIBLE_ROWS) * cellH;
    const wanted = (hit.r - Math.floor(LOC_VISIBLE_ROWS / 2)) * cellH;
    const shift = Math.min(maxShift, Math.max(0, wanted));
    grid.style.transform = `translateY(${-shift}px)`;
}

function unmountLocator() {
    const box = document.querySelector('.locator');
    if (box) { box.classList.remove('is-visible'); box.setAttribute('aria-hidden', 'true'); }
    const grid = document.querySelector('.locator-grid');
    if (grid) { grid.innerHTML = ''; grid.style.transform = ''; }
    locPlaced = null;
    locRows = 0;
}

/* ---- Pixelated image reveal ----
   Draws a coarse (24-column) version of the image onto the canvas overlay
   so the image appears instantly as a pixel mosaic, then fades away to
   reveal the full-quality image beneath. */
function pixelReveal(imgEl, canvasEl) {
    const W = canvasEl.offsetWidth  || imgEl.offsetWidth;
    const H = canvasEl.offsetHeight || imgEl.offsetHeight;
    if (!W || !H) { canvasEl.classList.add('is-done'); return; }

    const COLS = 24;
    const ROWS = Math.max(1, Math.round(COLS * H / W));

    const tmp = document.createElement('canvas');
    tmp.width = COLS; tmp.height = ROWS;
    tmp.getContext('2d').drawImage(imgEl, 0, 0, COLS, ROWS);

    canvasEl.width  = W;
    canvasEl.height = H;
    const ctx = canvasEl.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, W, H);

    requestAnimationFrame(() => canvasEl.classList.add('is-done'));
}

function setSectionHeader(header) {
    // Section intro headers (blurb + contact) are intentionally not shown —
    // pages start straight at their content. Kept as a no-op so callers and
    // the sections.json data don't need to change.
    sectionHeader.hidden = true;
}

function updateViewToggle(view, filter, visible) {
    if (!viewToggle) return;      // toggle markup removed with the list view
    if (!visible) {
        viewToggle.hidden = true;
        return;
    }
    viewToggle.hidden = false;
    const links = indexSection.querySelectorAll('.view-toggle-link');
    links.forEach(a => {
        const v = a.dataset.view;
        a.classList.toggle('is-active', v === view);
        const sub = filter && filter !== 'all' ? `/m/${filter}` : '';
        a.href = v === 'grid' ? `#/archive/grid${sub}` : `#/archive/list${sub}`;
    });
}

// --- Page renderers ---

// ============================================================
//  Continuous Plate — merged landing + work (desktop #/)
//  The landing lattice sits at the top of the work feed in one
//  continuous scroller. The full 15×9 field always exists; the
//  island is its lit subset and the surrounding "sea" folds away,
//  flooding back in when the archive is opened. All state is a
//  function of scrollTop; archiveOpen is the one explicit boolean.
// ============================================================

// The island silhouette (HOME_MASK, 11×7) offset into the 15×9 field so it
// lands centred. The 92 surrounding cells are the sea.
const PLATE_COLS = 15;
const PLATE_ROWS = 9;
const PLATE_OFF_C = 2;
const PLATE_OFF_R = 1;
const PLATE_CELL = 87.33; // px — the fixed grid cell (matches the archive grid)

// The plate's #home markup: the island field + the map furniture that dresses
// the lattice frame (keyboard shortcuts, and the archive header that fades in
// when the sea floods).
const PLATE_HOME_HTML = `
    <div class="plate-island lattice-wrap">
        <div class="grid"></div>
    </div>
    <div class="map-furniture plate-furniture" aria-hidden="true">
        <div class="plate-shortcuts">
            <span class="ps-item"><span class="a-kbd">←→</span>step</span>
            <span class="ps-item"><span class="a-kbd">↑↓</span>traverse</span>
            <span class="ps-item"><span class="a-kbd">↵</span>open</span>
            <span class="ps-item"><span class="a-kbd">esc</span>close</span>
        </div>
    </div>`;

// Deterministic tween of a scroll property — native smooth scrolling silently
// no-ops in some embedded/transformed contexts (as buildFeedCarousel documents).
function plateTween(el, prop, to, onDone) {
    const done = () => { if (onDone) onDone(); };
    const max = prop === 'scrollTop' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    const target = Math.max(0, Math.min(to, max));
    const from = el[prop];
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || from === target) {
        el[prop] = target; done(); return;
    }
    const dur = prop === 'scrollTop' ? 520 : 280;
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    let ticked = false;
    const frame = (now) => {
        ticked = true;
        const t = Math.min((now - t0) / dur, 1);
        el[prop] = from + (target - from) * ease(t);
        if (t < 1) requestAnimationFrame(frame); else done();
    };
    requestAnimationFrame(frame);
    setTimeout(() => { if (!ticked) { el[prop] = target; done(); } }, 140);
}

// Scatter the landing projects (2-cell icon+label units) onto the island, drop
// the three nav links into remaining land cells, and lay real archive records
// onto sea pairs. Seeded so the map recomposes differently per load.
function plateBuildFieldData(landingItems, navLinks, seaItems, seed) {
    const rng = mul32(seed);
    const mask = HOME_MASK;
    const land = (r, c) => {
        const mr = r - PLATE_OFF_R, mc = c - PLATE_OFF_C;
        return mr >= 0 && mr < mask.length && mc >= 0 && mc < mask[0].length && mask[mr][mc] === '#';
    };
    const shuffle = (arr) => {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
        return a;
    };
    const k = (r, c) => r + ',' + c;
    const all = [];
    for (let r = 0; r < PLATE_ROWS; r++) for (let c = 0; c < PLATE_COLS; c++) all.push({ r, c });
    const occ = new Set();
    const map = {};
    let arch = { r: 4, c: 7 };

    const pairs = shuffle(all.filter(s => land(s.r, s.c) && land(s.r + 1, s.c)));
    landingItems.forEach(p => {
        const s = pairs.find(s => !occ.has(k(s.r, s.c)) && !occ.has(k(s.r + 1, s.c)));
        if (!s) return;
        occ.add(k(s.r, s.c)); occ.add(k(s.r + 1, s.c));
        map[k(s.r, s.c)] = { kind: 'icon', p };
        map[k(s.r + 1, s.c)] = { kind: 'label', p };
    });
    const free = shuffle(all.filter(s => land(s.r, s.c) && !occ.has(k(s.r, s.c))));
    navLinks.forEach((l, i) => {
        const s = free[i * 3];
        if (!s) return;
        occ.add(k(s.r, s.c));
        map[k(s.r, s.c)] = { kind: 'link', l };
        if (l.tag === 'AR') arch = s;
    });
    // Real archive records fill the sea: same two-cell unit as the island, so
    // they hover-reveal identically. Records with a work band jump like the
    // island cells; the rest are inert.
    const seaPairs = shuffle(all.filter(s =>
        !land(s.r, s.c) && !land(s.r + 1, s.c) && s.r + 1 < PLATE_ROWS
    ));
    seaItems.forEach(p => {
        const s = seaPairs.find(s => !occ.has(k(s.r, s.c)) && !occ.has(k(s.r + 1, s.c)));
        if (!s) return;
        occ.add(k(s.r, s.c)); occ.add(k(s.r + 1, s.c));
        map[k(s.r, s.c)] = { kind: 'icon', p };
        map[k(s.r + 1, s.c)] = { kind: 'label', p };
    });

    const cells = [];
    for (let r = 0; r < PLATE_ROWS; r++) {
        for (let c = 0; c < PLATE_COLS; c++) {
            const isLand = land(r, c);
            const d = map[k(r, c)] || null;
            const kind = d ? d.kind : (isLand ? 'empty' : 'sea');
            cells.push({
                r, c, isLand, kind, d,
                ord: Math.round(Math.hypot(r - (3 + PLATE_OFF_R), (c - (5 + PLATE_OFF_C)) * 0.7)),
                aord: Math.round(Math.hypot(r - arch.r, (c - arch.c) * 0.7)),
                edgeTop: isLand && !land(r - 1, c),
                edgeLeft: isLand && !land(r, c - 1),
                // Sea cells touching the coast drop the shared hairline (the
                // island draws it), so the flooded field has no doubled lines.
                coastB: !isLand && land(r + 1, c),
                coastR: !isLand && land(r, c + 1),
            });
        }
    }
    return { cells, arch };
}

function plateCellEl(cell) {
    const { d, kind, isLand } = cell;
    let el;
    if (kind === 'link') {
        el = document.createElement('a');
        el.className = 'cell link';
        el.href = d.l.href;
        el.dataset.link = d.l.tag;
        // The ARCHIVE tile is also the way back out: flooded, it swaps its word
        // for "close" and its ↗ for an ✕ (CSS, off body.plate-archive), so the
        // door you came through is the door you leave by — no chrome floating
        // over the field to say so.
        const isArch = d.l.tag === 'AR';
        el.innerHTML =
            `<div class="link-inner"><span class="link-tag">${escapeHtml(d.l.tag)}</span>` +
            `<span class="link-word">${escapeHtml(d.l.word)}</span>` +
            (isArch ? '<span class="link-word link-word-close">CLOSE</span>' : '') +
            `</div><span class="link-arrow">↗</span>` +
            (isArch ? '<span class="link-arrow link-arrow-close">✕</span>' : '');
    } else if (kind === 'icon') {
        const p = d.p;
        el = document.createElement('div');
        el.className = 'cell icon';
        el.dataset.id = p.id;
        el.dataset.kind = 'icon';
        if (plateFeedIds.has(p.id)) { el.classList.add('jumps'); el.setAttribute('role', 'button'); }
        el.innerHTML = `<div class="icon-inner"><div class="glyph">${homeFigure(p)}</div>` +
            `<span class="idx">${escapeHtml(p.id)}</span></div>`;
    } else if (kind === 'label') {
        const p = d.p;
        el = document.createElement('div');
        el.className = 'cell label';
        el.dataset.id = p.id;
        el.dataset.kind = 'label';
        if (plateFeedIds.has(p.id)) el.classList.add('jumps');
        el.innerHTML = `<div class="label-inner"><span class="l-id">${escapeHtml(p.id)}</span>` +
            `<span class="l-title">${escapeHtml(p.title)}</span>` +
            // The discipline is already the id's suffix (005-ENG) — printing it
            // again cost the tile a line it doesn't have room for.
            `<span class="l-meta">${escapeHtml(p.year)}</span></div>`;
    } else {
        el = document.createElement('div');
        el.className = 'cell empty';
    }
    if (!isLand) el.classList.add('sea');
    if (cell.edgeTop) el.classList.add('edge-top');
    if (cell.edgeLeft) el.classList.add('edge-left');
    if (cell.coastB) el.classList.add('coast-b');
    if (cell.coastR) el.classList.add('coast-r');
    el.dataset.ord = cell.ord;
    el.dataset.aord = cell.aord;
    return el;
}

function plateGrid() { return homeSection.querySelector('.grid'); }

function plateRenderField(data) {
    const grid = plateGrid();
    grid.innerHTML = '';
    const frag = document.createDocumentFragment();
    data.cells.forEach(cell => frag.appendChild(plateCellEl(cell)));
    grid.appendChild(frag);
    plateOrder = data.cells
        .filter(c => c.kind === 'icon' && c.isLand)
        .map(c => c.d.p.id);
}

// Hover (or keyboard focus): light both cells of a unit and reveal its label.
function plateSetHot(id) {
    const grid = plateGrid();
    if (!grid) return;
    grid.querySelectorAll('.cell.hot').forEach(c => c.classList.remove('hot'));
    grid.querySelectorAll('.label-inner.show').forEach(l => l.classList.remove('show'));
    if (!id) return;
    const sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id;
    grid.querySelectorAll(`.cell[data-id="${sel}"]`).forEach(c => {
        c.classList.add('hot');
        const li = c.querySelector('.label-inner');
        if (li) li.classList.add('show');
    });
}

// Scroll the feed to a project's band. Measured from live rects (the feed is
// its own positioning context, so offsetTop lands ~900px off).
function plateJump(id) {
    const sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id;
    const entry = feedEl.querySelector(`.feed-entry[data-id="${sel}"]`);
    if (!entry) return;
    const delta = entry.getBoundingClientRect().top - mainEl.getBoundingClientRect().top;
    plateTween(mainEl, 'scrollTop', mainEl.scrollTop + delta, () => platePaint());
}

// Scroll from the landing down into the feed (WORK nav / lattice WK cell).
function plateGotoFeed() {
    plateTween(mainEl, 'scrollTop', homeSection.offsetHeight, () => platePaint());
}

// Flood or drain the sea. The cascade radiates from the ARCHIVE cell, so the
// expansion visibly starts where you clicked; closing runs outside-in.
function plateArchive(on, instant) {
    if (plateArchiveOpen === on && !instant) return;
    plateArchiveOpen = on;
    const grid = plateGrid();
    if (!grid) return;
    // Opening: clear the scroll recomposition first, so no island cell keeps a
    // partial offset while the sea rises to meet it — and park the scroller at
    // the top, since flooding locks it (any offset would strand rows off-screen).
    if (on) {
        pageJumpTop();
        grid.querySelectorAll('.cell:not(.sea)').forEach(c => {
            c.style.opacity = '';
            c.style.transform = '';
        });
    }
    const sea = Array.from(grid.querySelectorAll('.cell.sea'));
    let maxOrd = 0;
    sea.forEach(c => { maxOrd = Math.max(maxOrd, Number(c.dataset.aord) || 0); });
    sea.forEach(c => {
        const kk = Number(c.dataset.aord) || 0;
        const step = on ? kk : (maxOrd - kk);
        c.style.transitionDelay = instant ? '0ms' : (step * 42) + 'ms';
        c.style.opacity = on ? '1' : '0';
        c.style.transform = on ? 'perspective(900px) rotateX(0deg)' : 'perspective(900px) rotateX(-92deg)';
        c.style.pointerEvents = on ? 'auto' : 'none';
    });
    // Zoom to fit: the open field must fill the viewport, never overflow it.
    const island = homeSection.querySelector('.plate-island');
    if (island) {
        // Measure the live field: the cell is responsive now, so the fixed
        // PLATE_CELL would over-report the footprint on narrow viewports.
        const gw = grid.offsetWidth || PLATE_COLS * PLATE_CELL;
        const gh = grid.offsetHeight || PLATE_ROWS * PLATE_CELL;
        const s = Math.min(1, (mainEl.clientWidth - 52) / gw, (mainEl.clientHeight - 64) / gh);
        island.style.transform = on ? 'scale(' + s.toFixed(4) + ')' : 'none';
    }
    const dims = homeSection.querySelector('.mm-coords');
    if (dims) dims.textContent = on
        ? (PLATE_COLS + ' × ' + PLATE_ROWS + ' cells')
        : (HOME_MASK[0].length + ' × ' + HOME_MASK.length + ' cells');
    // The ARCHIVE tile carries the close affordance while the field is open —
    // it needs to say so to a screen reader too.
    const archCell = grid.querySelector('.cell.link[data-link="AR"]');
    if (archCell) {
        archCell.setAttribute('aria-label', on ? 'Close the archive' : 'Open the archive');
        archCell.title = on ? 'close the archive (esc)' : 'open the archive';
    }
    // The archive owns the viewport while open: lock the scroller.
    mainEl.style.overflowY = on ? 'hidden' : '';
    document.body.classList.toggle('plate-archive', on);
}

// Scroll-driven paint: cell bloom, sidebar slide, nav fade, active band +
// caption + locator (reused), and the "you are here" wash.
function platePaint() {
    if (!plateActive) return;
    const grid = plateGrid();
    if (!grid) return;
    const H = homeSection.offsetHeight || mainEl.clientHeight;
    const y = mainEl.scrollTop;

    // Re-composition: island cells bloom back from the centre outwards on the
    // way up, dissolve inward on the way down.
    const p = Math.min(1, y / (H * 0.62));
    const t = 1 - p;
    // Flooded, the field is one settled plane: any residual recomposition offset
    // would leave island cells sitting half a step off the sea's hairlines.
    if (plateArchiveOpen) {
        grid.querySelectorAll('.cell:not(.sea)').forEach(c => {
            c.style.opacity = '';
            c.style.transform = '';
        });
    } else {
        grid.querySelectorAll('.cell:not(.sea)').forEach(c => {
            const kk = Number(c.dataset.ord) || 0;
            const l = Math.max(0, Math.min(1, (t - kk * 0.055) / 0.5));
            c.style.opacity = String(l);
            // Whole pixels only — fractional offsets blur the hairlines and read
            // as cells drifting out of the grid.
            c.style.transform = 'translateY(' + Math.round((1 - l) * 14) + 'px)';
        });
    }

    // The island's zoom-to-fit belongs to the flooded state only: at rest it must
    // be exactly 1, or a scale left over from a flood makes the grid come back
    // smaller than it went away.
    const island = homeSection.querySelector('.plate-island');
    if (island && !plateArchiveOpen && island.style.transform !== 'none') {
        island.style.transform = 'none';
    }

    const inFeed = y > H * 0.5;
    document.body.classList.toggle('plate-feed', inFeed);
    // Pull the sidebar row in by its own rendered width (a negative margin, so
    // nothing paints across the scroller's clipped left edge).
    const side = document.querySelector('.sidebar');
    if (side) {
        const sw = side.offsetWidth || 231;
        side.style.marginLeft = inFeed ? '0px' : (-sw) + 'px';
    }

    // Active band → caption + locator + band borders + scroll hint (reused).
    updateWorkActive();

    // "You are here" wash on the active island icon cell only.
    const id = workActiveId;
    grid.querySelectorAll('.cell.icon').forEach(c => {
        c.classList.toggle('is-here', inFeed && c.dataset.id === id);
    });
}

// Keyboard traversal over the island icons; Enter opens (jumps).
function plateFocusMove(dir) {
    if (!plateOrder.length) return;
    let i = plateOrder.indexOf(plateFocusId);
    if (i < 0) i = 0;
    else if (dir === 1) i = (i + 1) % plateOrder.length;
    else i = (i - 1 + plateOrder.length) % plateOrder.length;
    plateFocusId = plateOrder[i];
    plateSetHot(plateFocusId);
}

function plateBindEvents() {
    plateScrollHandler = () => {
        if (!plateRafPending) {
            plateRafPending = true;
            requestAnimationFrame(() => { plateRafPending = false; platePaint(); });
        }
        // The active entry is only truly knowable at rest, so fire a final
        // repaint after scrolling settles — otherwise the caption and locator
        // keep whatever the last in-flight frame reported and lag one entry.
        clearTimeout(plateSettleTimer);
        plateSettleTimer = setTimeout(platePaint, 120);
    };
    mainEl.addEventListener('scroll', plateScrollHandler, { passive: true });

    plateClickHandler = (ev) => {
        if (!plateActive) return;
        if (ev.__plateHandled) return;
        ev.__plateHandled = true;
        const t = ev.target;
        if (!t || !t.closest) return;

        // Sidebar "↑ back to landing".
        if (t.closest('.archive-top')) { plateTween(mainEl, 'scrollTop', 0, () => platePaint()); return; }

        // Topbar nav: WORK scrolls to the feed, ARCHIVE floods (after returning
        // to the top so the cascade plays on screen); everything else navigates.
        const tbA = t.closest('.tb-nav a');
        if (tbA) {
            const href = tbA.getAttribute('href') || '';
            if (/\/work\/?$/.test(href)) { ev.preventDefault(); plateGotoFeed(); return; }
            if (/\/archive\/?$/.test(href)) { ev.preventDefault(); plateTween(mainEl, 'scrollTop', 0, () => plateArchive(true)); return; }
            return;
        }

        // Lattice nav cells.
        const linkCell = t.closest('.cell.link');
        if (linkCell) {
            const tag = linkCell.dataset.link;
            if (tag === 'WK') { ev.preventDefault(); plateGotoFeed(); return; }
            if (tag === 'AR') {
                ev.preventDefault();
                // Same path as the topbar link: return to the top first, or the
                // flood locks the scroller with the field half off-screen.
                if (plateArchiveOpen) { plateArchive(false); return; }
                plateTween(mainEl, 'scrollTop', 0, () => plateArchive(true));
                return;
            }
            return; // any other link cell keeps its default navigation
        }

        // A project cell. While the archive is flooded open, every project —
        // work or archive-only — opens in the full archive scrolled to its
        // entry (the plate feed below only holds work bands, so archive-only
        // records have nothing to jump to on the plate itself). On the normal
        // home plate, work entries jump down to their band in the feed.
        const cell = t.closest('.cell[data-id]');
        if (cell) {
            const id = cell.dataset.id;
            if (plateArchiveOpen) {
                location.hash = `#/archive/p/${encodeURIComponent(id)}`;
            } else if (plateFeedIds.has(id)) {
                plateJump(id);
            }
        }
    };
    document.addEventListener('click', plateClickHandler);

    plateKeyHandler = (ev) => {
        if (!plateActive) return;
        if (ev.key === 'Escape') {
            if (plateArchiveOpen) { plateArchive(false); return; }
            plateFocusId = null; plateSetHot(null); return;
        }
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') { ev.preventDefault(); plateFocusMove(1); }
        else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') { ev.preventDefault(); plateFocusMove(-1); }
        else if (ev.key === 'Enter' && plateFocusId) {
            if (plateArchiveOpen) {
                location.hash = `#/archive/p/${encodeURIComponent(plateFocusId)}`;
            } else if (plateFeedIds.has(plateFocusId)) {
                plateJump(plateFocusId);
            }
        }
    };
    window.addEventListener('keydown', plateKeyHandler);

    plateOverHandler = (ev) => {
        if (!plateActive) return;
        const t = ev.target;
        if (!t || !t.closest) return;
        const cell = t.closest('.cell[data-id]');
        plateSetHot(cell && cell.dataset.id ? cell.dataset.id : null);
    };
    document.addEventListener('mouseover', plateOverHandler);
}

function plateCleanup() {
    document.body.classList.remove('plate', 'plate-feed', 'plate-archive');
    mainEl.style.overflowY = '';
    const side = document.querySelector('.sidebar');
    if (side) { side.style.marginLeft = ''; side.style.opacity = ''; }
    clearTimeout(plateSettleTimer);
    if (plateScrollHandler) { mainEl.removeEventListener('scroll', plateScrollHandler); plateScrollHandler = null; }
    if (plateClickHandler) { document.removeEventListener('click', plateClickHandler); plateClickHandler = null; }
    if (plateKeyHandler) { window.removeEventListener('keydown', plateKeyHandler); plateKeyHandler = null; }
    if (plateOverHandler) { document.removeEventListener('mouseover', plateOverHandler); plateOverHandler = null; }
    plateActive = false;
    plateArchiveOpen = false;
    plateFocusId = null;
    // Restore the static (mobile) #home markup for any later render.
    if (homeSection.innerHTML !== HOME_STATIC_HTML) homeSection.innerHTML = HOME_STATIC_HTML;
}

// Desktop merged plate: lattice (#home) + work feed (#index .feed) in one
// scroller, with the archive folded into the same page.
function renderPlate() {
    stopAllAudio();
    hideAllStages(); // runs plateCleanup + unbindWorkScroll + unmountLocator
    // The scroller keeps the offset of the route we came from. Land at the top
    // before anything paints, or the first frames of the plate read as "in the
    // feed": the sidebar slides in and the bar unfolds WORK's sublinks over a
    // page the visitor asked to see the *grid* of ("↑ back to grid" out of an
    // archive entry is exactly that trip).
    pageJumpTop();
    document.body.classList.add('plate');
    // …and the bar's nav is lit on every route the plate can be reached from,
    // so let it *be* hidden here rather than fade out — a 350ms fade is long
    // enough to read WORK, Engineering, Product on the way past.
    suppressTransitionOnce(document.querySelector('.tb-nav'));
    homeSection.hidden = false;
    indexSection.hidden = false;
    setActiveSection('home');
    setSidebarMode('landing', null);
    setTopbar('home');
    // The plate always shows WORK's Engineering / Product sublinks (setTopbar
    // folds every non-active group, so open it back up after).
    document.querySelector('.tb-group[data-tb="work"]')?.classList.add('is-open');

    // Feed = every work/* entry (pinned first, then date desc). The lattice
    // shows the curated landing subset, so the feed is the longer list.
    const workRaw = publishedProjects()
        .filter(p => Array.isArray(p.surface) && p.surface.some(s => s.startsWith('work/')))
        .sort((a, b) => {
            const oa = a.order ?? Infinity, ob = b.order ?? Infinity;
            if (oa !== ob) return oa - ob;
            return String(b.date || '').localeCompare(String(a.date || ''));
        });
    plateFeedIds = new Set(workRaw.map(p => p.id));

    const landingItems = surfaceFilteredProjects('landing').map(toGridProject);
    const landingIds = new Set(landingItems.map(p => p.id));
    // The sea shows the rest of the archive — published entries not on the
    // island — so opening the archive reads as "see everything at once".
    const seaItems = publishedProjects()
        .filter(p => !landingIds.has(p.id))
        .map(toGridProject);
    const navLinks = NAV_LINKS.map(l => ({ tag: l.tag, word: l.word, href: l.href }));

    // Build the field.
    homeSection.innerHTML = PLATE_HOME_HTML;
    const fieldData = plateBuildFieldData(landingItems, navLinks, seaItems, HOME_SEED);
    plateRenderField(fieldData);
    const cnt = document.querySelector('.tb-arch-count');
    if (cnt) cnt.textContent = `${landingItems.length} published · ${seaItems.length} ${seaItems.length === 1 ? 'record' : 'records'}`;
    const dims = homeSection.querySelector('.mm-coords');
    if (dims) dims.textContent = `${HOME_MASK[0].length} × ${HOME_MASK.length} cells`;

    // Build the feed into the shared feed element, then hide the rest of the
    // #index chrome so only the bands show beneath the lattice.
    renderFeedView(workRaw, { workFeed: true, hideCover: true, hideDesc: true, append: true, emptyText: 'No work entries yet.' });
    projectList.hidden = true;
    projectSection.hidden = true;
    shopGridEl.hidden = true;
    if (viewToggle) viewToggle.hidden = true;
    if (archiveNotice) archiveNotice.hidden = true;

    // Scroll hint on the first band.
    const firstEntry = feedEl.querySelector('.feed-entry');
    if (firstEntry && workRaw.length) {
        const hint = document.createElement('p');
        hint.className = 'work-scroll-hint';
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = '↓ scroll';
        firstEntry.appendChild(hint);
    }

    // Sidebar blocks (ride inside the sliding sidebar): NOW VIEWING caption,
    // INDEX locator, "↑ back to landing".
    const cap = document.querySelector('.work-caption');
    if (cap) cap.classList.add('is-visible');
    if (workRaw.length) mountLocator(workRaw);

    plateActive = true;
    plateArchiveOpen = false;
    plateFocusId = null;
    workActiveId = null;
    plateBindEvents();

    // Fold the sea, then settle the derived state once layout is measured.
    plateArchive(false, true);
    pageJumpTop();
    requestAnimationFrame(() => { platePaint(); requestAnimationFrame(platePaint); });
    setTimeout(platePaint, 160);

    if (plateFloodOnEnter) {
        plateFloodOnEnter = false;
        setTimeout(() => plateArchive(true), 200);
    }
}

function renderHomepage() {
    // Desktop gets the merged Continuous Plate; mobile keeps its card stack
    // (mobile.css is out of scope) — restore the static #home markup for it.
    if (!isMobile()) { renderPlate(); return; }
    if (homeSection.innerHTML !== HOME_STATIC_HTML) homeSection.innerHTML = HOME_STATIC_HTML;

    stopAllAudio();
    hideAllStages(); // also calls cleanupHome
    homeSection.hidden = false;
    setActiveSection('home');
    setSidebarMode('landing', null);
    setTopbar('home');

    // Build the lattice from the entries tagged for the landing surface, in a
    // compact 6-column block. Fall back to the full published catalogue so the
    // homepage is never blank if nothing is tagged yet.
    latticeMode = 'home';
    latticeAiriness = 1;
    const tagged = surfaceFilteredProjects('landing');
    const featured = tagged.length ? tagged : publishedProjects();
    const gridItems = featured.map(toGridProject);
    NAV_LINKS.forEach(l => gridItems.push(l));
    mountLattice(homeSection.querySelector('.grid'), gridItems);

    pageJumpTop();
}

// Mobile work page: a vertical stack of landscape image cards, one per project.
// Tapping a card opens the same peek sheet as the homepage lattice.
// Uses the first real photo (not the procedural glyph) for each entry.
function renderWorkMobileGrid(projects, emptyText) {
    stopAllAudio();
    waveObjects.length = 0;
    projectRows.innerHTML = '';
    projectSection.classList.remove('lattice-wrap');
    projectSection.innerHTML = '';

    if (!projects.length) {
        const empty = document.createElement('p');
        empty.className = 'shop-empty';
        empty.textContent = emptyText || 'No entries yet.';
        projectRows.appendChild(empty);
    } else {
        const grid = document.createElement('div');
        grid.className = 'work-m-grid';
        projects.forEach(raw => {
            const p = normalizeProject(raw);
            const photo = (p.gallery.find(g => g.type === 'image') || {}).src || p.cover;
            const card = document.createElement('div');
            card.className = 'work-m-card';
            card.dataset.id = p.id;
            card.setAttribute('role', 'button');
            card.setAttribute('tabindex', '0');
            card.setAttribute('aria-label', p.title);
            if (photo) {
                card.innerHTML = `<img src="${escapeHtml(photo)}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" />`
                    + `<div class="work-m-label"><span class="work-m-label-title">${escapeHtml(p.title)}</span></div>`;
            } else {
                card.innerHTML = `<div class="work-m-card-glyph">${homeGlyphSvg(MODULE_GLYPH[p.module] || 'wave', p.id, 1)}</div>`
                    + `<div class="work-m-label"><span class="work-m-label-title">${escapeHtml(p.title)}</span></div>`;
            }
            card.addEventListener('click', () => openOverlayById(p.id));
            card.addEventListener('keydown', e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openOverlayById(p.id); }
            });
            grid.appendChild(card);
        });
        projectRows.appendChild(grid);
    }

    projectList.hidden = false;
    projectSection.hidden = true;
    feedEl.hidden = true;
    shopGridEl.hidden = true;
}

function renderWorkSection(slug) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('work');
    setSidebarMode(slug === 'all' ? 'work' : `work/${slug}`, null);
    setTopbar('work');
    setArchiveNotice(null);

    let projects;
    if (slug === 'all') {
        projects = publishedProjects().filter(p =>
            Array.isArray(p.surface) && p.surface.some(s => s.startsWith('work/'))
        );
        const blurb = sections?.work?.intro || '';
        const contact = sections?.work?.contact || null;
        setSectionHeader({ blurb, contact });
    } else {
        const conf = (sections?.work?.[slug]) || {};
        projects = surfaceFilteredProjects(`work/${slug}`);
        setSectionHeader(null);
    }
    updateViewToggle('index', null, false);

    const workSub = document.getElementById('work-sub');
    const workToggle = document.querySelector('[data-target="work-sub"]');
    if (workSub && !workSub.classList.contains('open')) {
        workSub.classList.add('open');
        workToggle?.setAttribute('aria-expanded', 'true');
    }

    // Mobile: Work shows landscape image cards you scroll through; tapping a
    // card unrolls the peek sheet. No index rows, no ribbon feed, no sidebar.
    if (isMobile()) {
        homeProjects = projects.map(toGridProject);   // drives the sheet's prev/next
        renderWorkMobileGrid(projects, slug === 'all' ? 'No work entries yet.' : 'No entries yet.');
        pageJumpTop();
        return;
    }

    renderFeedView(projects, {
        workFeed: true,
        hideCover: true,
        hideDesc: true,
        emptyText: slug === 'all'
            ? 'No work entries yet.'
            : 'No entries yet — add `surface: ["work/' + slug + '"]` to projects.json to feature them here.',
    });

    // Show the sidebar live-caption and track the active entry on scroll.
    const cap = document.querySelector('.work-caption');
    if (projects.length) {
        if (cap) cap.classList.add('is-visible');
        mountLocator(projects);

        // Inject in-feed scroll hint inside the first entry
        const hint = document.createElement('p');
        hint.className = 'work-scroll-hint';
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = '↓ scroll';
        const firstEntry = feedEl.querySelector('.feed-entry');
        if (firstEntry) firstEntry.appendChild(hint);

        bindWorkScroll();
        requestAnimationFrame(() => requestAnimationFrame(updateWorkActive));
        setTimeout(updateWorkActive, 150);
    } else if (cap) {
        cap.classList.remove('is-visible');
    }

    // Land on a specific project (from "open full entry" on the homepage)
    // once layout has settled, else start at the top.
    const target = pendingFeedScroll;
    pendingFeedScroll = null;
    if (target) {
        const jump = () => scrollToFeedEntry(target, false);
        requestAnimationFrame(() => requestAnimationFrame(jump));
        setTimeout(jump, 160);
    } else {
        pageJumpTop();
    }
}

function setArchiveNotice(filter) {
    if (!archiveNotice) return;
    const parts = [];
    if (filter && filter !== 'all') {
        parts.push(`<span class="notice-pill">filtered · ${escapeHtml(filter)} <a href="#/archive" class="notice-clear" aria-label="clear filter">×</a></span>`);
    }
    const lockedCount = allProjects.filter(p => (p.status || 'published') === 'locked').length;
    if (lockedCount > 0) {
        parts.push(`<a href="#/unlock" class="notice-lock">${lockedCount} entr${lockedCount === 1 ? 'y' : 'ies'} locked · enter passphrase</a>`);
    }
    if (parts.length) {
        archiveNotice.innerHTML = parts.join('');
        archiveNotice.hidden = false;
    } else {
        archiveNotice.innerHTML = '';
        archiveNotice.hidden = true;
    }
}

// --- Archive "back to grid" button: a floating control that returns the page
// to the top (the grid/list) once the visitor has scrolled into the feed. ---
let archiveScrollBound = false;

function onArchiveScroll() {
    updateArchiveCaption();
}

// Overscroll up = back out to the landing grid, still flooded. The archive's own
// grid at the top of this page is the old, duplicated view of the same thing;
// pulling up past it hands the visitor back to the plate they came from.
let archiveUpAccum = 0;
let archiveUpLeaving = false;
function onArchiveOverscrollUp(ev) {
    if (archiveUpLeaving) return;
    const top = (mainEl.scrollTop || 0) < 2 && (window.scrollY || 0) < 2;
    if (!top || ev.deltaY >= 0) { archiveUpAccum = 0; return; }
    archiveUpAccum += -ev.deltaY;
    if (archiveUpAccum < 140) return;
    archiveUpAccum = 0;
    archiveUpLeaving = true;
    plateFloodOnEnter = true;
    location.hash = '#/';
    setTimeout(() => { archiveUpLeaving = false; }, 600);
}
// The sidebar feed widgets (NOW VIEWING caption, INDEX locator) and the
// "back to grid" button belong to the feed, not the grid — reveal them all
// together once the viewport centre has entered the feed region below the grid.
function updateArchiveCaption() {
    if (feedEl.hidden) return;
    const inFeed = feedEl.getBoundingClientRect().top <= pageViewportH() / 2;
    document.querySelector('.work-caption')?.classList.toggle('is-visible', inFeed);
    const loc = document.querySelector('.locator');
    if (loc && locPlaced) {
        loc.classList.toggle('is-visible', inFeed);
        loc.setAttribute('aria-hidden', inFeed ? 'false' : 'true');
    }
    document.querySelector('.archive-top')?.classList.toggle('is-visible', inFeed);
}
function bindArchiveScroll() {
    if (archiveScrollBound) return;
    // Both scrollers: only the live one fires (document on mobile).
    mainEl.addEventListener('scroll', onArchiveScroll, { passive: true });
    window.addEventListener('scroll', onArchiveScroll, { passive: true });
    mainEl.addEventListener('wheel', onArchiveOverscrollUp, { passive: true });
    window.addEventListener('wheel', onArchiveOverscrollUp, { passive: true });
    archiveScrollBound = true;
}
function unbindArchiveScroll() {
    if (!archiveScrollBound) return;
    mainEl.removeEventListener('scroll', onArchiveScroll);
    window.removeEventListener('scroll', onArchiveScroll);
    mainEl.removeEventListener('wheel', onArchiveOverscrollUp);
    window.removeEventListener('wheel', onArchiveOverscrollUp);
    archiveUpAccum = 0;
    archiveScrollBound = false;
}
function setupArchiveTopButton() {
    const btn = document.querySelector('.archive-top');
    if (!btn) return;
    btn.hidden = false;
    btn.classList.remove('is-visible');
    // The plate relabels this button "back to landing"; the archive owns "grid".
    btn.textContent = '↑ back to grid';
    btn.onclick = () => pageScrollTo({ top: 0, behavior: 'smooth' });
}

function renderArchive(filter, view, scrollTo) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('archive');
    setSidebarMode(filter === 'all' ? 'archive' : filter, null);
    setTopbar('archive');
    setSectionHeader(null);
    setArchiveNotice(filter);

    renderGridView(filter);

    // Mobile: the grid mirrors Work — tapping a cell unrolls the peek sheet
    // (there's no inline ribbon feed below on mobile). mountLattice already
    // seeded homeProjects so the sheet's prev/next work.
    if (isMobile()) {
        updateViewToggle(null, filter, false);
        // Deep-link straight to a project (#/archive/p/<id>) opens its sheet.
        if (scrollTo) openOverlayById(scrollTo);
        pageJumpTop();
        return;
    }

    // The full feed of every project lives on the same page, below the grid —
    // same ribbon style as Work. Clicking a grid cell scrolls straight down to
    // its entry here (see buildHomeCell's archive click handler).
    const projects = filteredProjects(filter);
    renderFeedView(projects, {
        workFeed: true, hideCover: true, hideDesc: true, append: true,
        emptyText: 'No entries yet.',
    });

    updateViewToggle(null, filter, false);
    setupArchiveTopButton();
    bindArchiveScroll();

    // Drive the Work-style sidebar caption ("NOW VIEWING") from the active feed
    // entry as the visitor scrolls — but only once they've scrolled into the
    // feed. While the grid fills the screen the caption stays hidden.
    const cap = document.querySelector('.work-caption');
    if (cap && projects.length) {
        cap.classList.remove('is-visible');
        // Locator (and the caption + back-to-grid) stay hidden while the grid
        // owns the screen, then reveal together on scroll into the feed.
        mountLocator(projects, { startHidden: true });
        bindWorkScroll();
        const sync = () => { updateWorkActive(); updateArchiveCaption(); };
        requestAnimationFrame(() => requestAnimationFrame(sync));
        setTimeout(sync, 150);
    } else if (cap) {
        cap.classList.remove('is-visible');
    }

    // Land on a specific project (deep-link / "open full entry" from the
    // homepage) once layout has settled, else start at the top (grid/list).
    const target = scrollTo || pendingFeedScroll;
    pendingFeedScroll = null;
    if (target) {
        const jump = () => scrollToFeedEntry(target, false);
        requestAnimationFrame(() => requestAnimationFrame(jump));
        setTimeout(jump, 160);
    } else {
        pageJumpTop();
    }
}

// A shop "plinth" figure (S3): the real product photo cut-out reads best on
// the lit plinth — first gallery photo, falling back to the cover. A photoless
// entry falls back to the procedural glyph plate. Either way a soft contact
// shadow grounds the object.
function shopRoomPlate(p) {
    const photo = (p.gallery.find(g => g.type === 'image') || {}).src || p.cover;
    if (photo) {
        return `<div class="plate has-photo">`
            + `<img src="${escapeHtml(photo)}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" />`
            + `<div class="plate-shadow"></div></div>`;
    }
    const glyph = MODULE_GLYPH[p.module] || 'wave';
    return `<div class="plate">`
        + `<div class="plate-glyph">${homeGlyphSvg(glyph, p.id, 1.5)}</div>`
        + `<div class="plate-shadow"></div></div>`;
}

// Threshold reveal: clicking ENTER (or the door) lifts it. Remember "entered"
// in sessionStorage so a returning visitor skips the door within the session.
function bindShopRoomDoor(room) {
    const enter = room.querySelector('.s3-enter');
    const door = room.querySelector('.s3-door');
    let entered = false;
    try { entered = sessionStorage.getItem('shop-entered') === '1'; } catch (e) { /* private mode */ }
    room.classList.toggle('open', entered);
    const open = () => {
        room.classList.add('open');
        try { sessionStorage.setItem('shop-entered', '1'); } catch (e) { /* ignore */ }
    };
    // onclick (not addEventListener) so re-entering the route doesn't stack handlers.
    if (enter) enter.onclick = (e) => { e.preventDefault(); open(); };
    if (door) door.onclick = () => open();
}

// --- Shop "coming soon" door popup ---
// The shop room is shelved for now: every SHOP entry point pops this small
// dialog instead — the same brass doorway motif as the room, with a line about
// the workshop still running. Kept as a modal so it can float over any page.
function openShopPopup() {
    const pop = document.getElementById('shop-pop');
    if (!pop) return;
    pop.hidden = false;
    // Next frame so the transition plays from the hidden state.
    requestAnimationFrame(() => pop.classList.add('is-open'));
    document.body.style.overflow = 'hidden';
    const closer = pop.querySelector('.shop-pop-close');
    if (closer) closer.focus();
}

function closeShopPopup() {
    const pop = document.getElementById('shop-pop');
    if (!pop) return;
    pop.classList.remove('is-open');
    document.body.style.overflow = '';
    // Wait out the fade before hiding so it animates away.
    const hide = () => { pop.hidden = true; };
    pop.addEventListener('transitionend', hide, { once: true });
    setTimeout(hide, 400);
}

// One capture-phase listener catches every SHOP link — topbar, sidebar, and the
// homepage lattice "SH" cell all point at #/own — and pops the door instead of
// navigating. Capturing + stopPropagation keeps the Continuous Plate's own
// click handler from also firing.
function bindShopPopup() {
    document.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href="#/own"], a[href="#/shop"]');
        if (!a) return;
        e.preventDefault();
        e.stopPropagation();
        openShopPopup();
    }, true);

    const pop = document.getElementById('shop-pop');
    if (!pop) return;
    pop.querySelectorAll('[data-shop-close]').forEach(el => {
        el.addEventListener('click', closeShopPopup);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !pop.hidden) closeShopPopup();
    });
}

// S3 "The Room": the shop is a warm, dim space you step into — a threshold you
// cross, then objects on lit plinths. The page chrome (topbar + sidebar) stays
// light like every other page; the room itself is the dark stage.
function renderShop() {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('own'); // shop is conceptually under "own"
    setSidebarMode('shop', null);
    setTopbar('own');        // carry the page bar like Work / Archive
    setArchiveNotice(null);
    updateViewToggle('index', null, false);
    setSectionHeader(null);

    projectList.hidden = true;
    projectSection.hidden = true;
    feedEl.hidden = true;
    shopGridEl.hidden = true;   // the room replaces the paper grid

    const room = indexSection.querySelector('.shop-room');
    const floor = room && room.querySelector('.s3-floor');
    if (!room || !floor) { pageJumpTop(); return; }
    room.hidden = false;

    const items = shopProjects();

    // Door note + header count bind to the real catalogue, not a fixed mock.
    const note = room.querySelector('.s3-door-note');
    if (note) {
        const n = String(items.length).padStart(2, '0');
        note.textContent = `${n} object${items.length === 1 ? '' : 's'} & editions inside`;
    }

    floor.innerHTML = '';
    if (!items.length) {
        floor.innerHTML = `<p class="shop-empty">The room is bare for now. The workshop is not.</p>`;
    } else {
        const frag = document.createDocumentFragment();
        items.forEach((raw) => {
            const p = normalizeProject(raw);
            const cat = MODULE_CAT[p.module] || (p.module || '').slice(0, 3).toUpperCase() || '—';
            const fs = p.forSale;
            const priceText = fs && fs.price ? fs.price : cat;

            // Click an object → its entry in the archive feed. The BUY link is
            // a sibling of that link, not nested inside it: an <a> inside an
            // <a> is invalid markup and the browser would split them apart.
            const item = document.createElement('div');
            item.className = 's3-item';
            item.dataset.id = p.id;
            item.innerHTML = `<a class="s3-open" href="#/p/${encodeURIComponent(p.id)}">`
                + `<div class="s3-plinth">${shopRoomPlate(p)}</div>`
                + `<div class="s3-cap">`
                + `<span class="s3-id">${escapeHtml(p.id)}</span>`
                + `<span class="s3-name">${escapeHtml(p.title)}</span>`
                + `<span class="s3-price">${escapeHtml(priceText)}</span></div></a>`
                + buyButtonHTML(fs, { className: 's3-buy', withNote: false });
            frag.appendChild(item);
        });
        floor.appendChild(frag);
    }

    bindShopRoomDoor(room);

    pageJumpTop();
}

function renderUnlock() {
    stopAllAudio();
    hideAllStages();
    unlockSection.hidden = false;
    setActiveSection('unlock');
    setSidebarMode('landing', null);
    pageJumpTop();
    const input = unlockSection.querySelector('.unlock-input');
    if (input) { input.value = ''; input.focus(); }
    const status = unlockSection.querySelector('.unlock-status');
    if (status) status.hidden = true;
}

// --- Router ---

function parseRoute(hash) {
    const h = (hash || '').replace(/^#/, '');
    if (!h || h === '/' || h === '') return { type: 'home' };

    if (h === '/unlock' || h === '/unlock/') return { type: 'unlock' };
    // Shop is retired for now — old shop URLs fold back to the homepage.
    if (h === '/shop' || h === '/shop/') return { type: 'redirect', to: '#/' };

    if (h === '/work' || h === '/work/') return { type: 'work', slug: 'all' };
    if (h === '/own' || h === '/own/') return { type: 'redirect', to: '#/' };

    let m;
    m = h.match(/^\/work\/(engineering|product)\/?$/);
    if (m) return { type: 'work', slug: m[1] };
    m = h.match(/^\/own\/(furniture|editions)\/?$/);
    if (m) return { type: 'redirect', to: '#/' };

    // Archive routes — a single grid view with the full feed below it. The old
    // separate list/index view was removed; any lingering /list URL folds back
    // into the grid so old links keep working.
    if (h === '/archive' || h === '/archive/') return { type: 'archive', view: 'grid', filter: 'all' };
    m = h.match(/^\/archive\/(?:grid|list)\/m\/([\w-]+)\/?$/);
    if (m) return { type: 'archive', view: 'grid', filter: m[1] };
    if (/^\/archive\/(?:grid|list)\/?$/.test(h)) return { type: 'archive', view: 'grid', filter: 'all' };
    m = h.match(/^\/archive\/m\/([\w-]+)\/?$/);
    if (m) return { type: 'archive', view: 'grid', filter: m[1] };

    // Deep-scroll to a project within the archive feed. Both #/archive/p/{id}
    // and last iteration's #/archive/feed/p/{id} land here; the feed lives on
    // the archive page itself, so this just renders the grid and scrolls down.
    m = h.match(/^\/archive\/(?:feed\/)?p\/(.+?)\/?$/);
    if (m) return { type: 'archive', view: 'grid', filter: 'all', scrollTo: decodeURIComponent(m[1]) };
    if (h === '/archive/feed' || h === '/archive/feed/') return { type: 'redirect', to: '#/archive' };

    // Legacy redirects: old archive URLs without the /archive prefix
    m = h.match(/^\/grid\/m\/([\w-]+)$/);
    if (m) return { type: 'redirect', to: `#/archive/grid/m/${m[1]}` };
    if (h === '/grid' || h === '/grid/') return { type: 'redirect', to: '#/archive/grid' };
    m = h.match(/^\/m\/([\w-]+)$/);
    if (m) return { type: 'redirect', to: `#/archive/m/${m[1]}` };

    // The dedicated detail page was dropped — old #/p/{id} links now land on
    // the project within the archive feed.
    m = h.match(/^\/p\/(.+)$/);
    if (m) return { type: 'redirect', to: `#/archive/p/${m[1]}` };

    // Unknown route → homepage. Redirect rather than just rendering it, so the
    // address bar matches what's on screen (and the nav can highlight it).
    return { type: 'redirect', to: '#/' };
}

function applyRoute() {
    // A shared link may carry ?k=<code>; read and strip it before routing so
    // the rest of the router only ever sees a clean hash.
    const linkCode = consumeCodeFromHash();
    if (linkCode) tryUnlock(linkCode);

    const route = parseRoute(location.hash);
    if (route.type === 'redirect') {
        location.replace(location.pathname + location.search + route.to);
        return;
    }
    // Clear the archive filter whenever we leave the archive context
    if (route.type !== 'archive') {
        currentFilter = 'all';
    }
    if (route.type === 'shop') {
        // The shop is gated behind a "coming soon" door for now. Fold the route
        // back to home (so the gate isn't sticky on refresh / back) and pop the
        // door dialog over the home page once it has rendered.
        pendingShopPopup = true;
        location.replace(location.pathname + location.search + '#/');
        return;
    }
    if (route.type === 'home') {
        renderHomepage();
        if (pendingShopPopup) { pendingShopPopup = false; openShopPopup(); }
    } else if (route.type === 'work') {
        renderWorkSection(route.slug);
    } else if (route.type === 'archive') {
        currentFilter = route.filter;
        persistView(route.view);
        renderArchive(route.filter, route.view, route.scrollTo);
    } else if (route.type === 'unlock') {
        renderUnlock();
    }
    markActiveSidebarLink(location.hash || '#/', currentFilter);
}

window.addEventListener('hashchange', applyRoute);

// Re-measure the bar when its width (and possibly wrap/height) changes.
let topbarResizeTimer = null;
window.addEventListener('resize', () => {
    if (!document.body.dataset.topnav) return;
    clearTimeout(topbarResizeTimer);
    topbarResizeTimer = setTimeout(measureTopbar, 150);
}, { passive: true });

Promise.all([
    fetch('data/projects.json').then(r => r.json()),
    fetch('data/sections.json').then(r => r.json()).catch(() => ({})),
])
    .then(([projects, sect]) => {
        // Sort by the optional "order" field: numeric values come first
        // (ascending) as manual pins. Everything else falls back to date
        // descending — newest first — so the archive and every list default
        // to newest-after-pinned (matching the work feed). Entries with no
        // date sort to the bottom.
        allProjects = projects.slice().sort((a, b) => {
            const oa = a.order ?? Infinity;
            const ob = b.order ?? Infinity;
            if (oa !== ob) return oa - ob;
            return String(b.date || '').localeCompare(String(a.date || ''));
        });
        sections = sect;
        restoreUnlockedSession();
        bindUnlockForm();
        bindCodePrompt();
        bindOverlayKeys();
        bindCartesianEgg();
        bindShopPopup();
        // Re-opening partial locks needs a fetch per encrypted file, so start
        // it now — it runs alongside the first render rather than after it —
        // but paint the locked state first instead of waiting on it.
        const reopening = restorePrivateSession();
        applyRoute();
        revealApp();
        reopening.then(n => { if (n) applyRoute(); });
    })
    .catch(err => {
        console.error('Error loading data:', err);
        revealApp();   // never leave the page stuck behind the boot veil
    });

// The layout is held invisible until the first render completes (the .booting
// class set inline in <head>) so visitors never see the bare, unstyled sidebar
// menu flash before the grid paints. Reveal on the next frame, after paint.
function revealApp() {
    requestAnimationFrame(() => document.documentElement.classList.remove('booting'));
}
// Safety net: reveal no matter what, in case the data fetch hangs.
setTimeout(() => document.documentElement.classList.remove('booting'), 2500);
