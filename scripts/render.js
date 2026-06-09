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
let homeKbHandler   = null;
let homeResizeHandler = null;
let currentFilter = 'all';
let currentView = (() => {
    try { return sessionStorage.getItem('xyz.view') || 'index'; }
    catch { return 'index'; }
})();

function persistView(v) {
    currentView = v;
    try { sessionStorage.setItem('xyz.view', v); } catch {}
}

const OP_NOTES = {
    landing:        { title: 'OP · HOME',          body: 'Pick a door. WORK for collaborations, SHOP for objects, ARCHIVE for everything.' },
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

async function tryUnlock(passphrase) {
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
        sessionStorage.setItem('unlockedEntries', JSON.stringify(stored));
        applyRoute();
    }
    return count;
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

function normalizeProject(p) {
    const m = p.media || {};
    const gallery = Array.isArray(m.gallery)
        ? m.gallery.filter(g => g && g.src).map(g => ({ src: g.src, alt: g.alt || p.title || '', type: mediaType(g.src) }))
        : [];
    return {
        id: p.id,
        title: p.title || '',
        module: p.module,
        description: p.description || '',
        status: p.status || 'published',
        cover: m.cover || null,
        gallery,
        isAudio: !!m.audio,
        audio: m.audio || null,
        waveIndex: m.waveIndex ?? null,
        isPrivate: !!p._private,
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
// own/* surface, or simply an object module (furniture / editions).
const SHOP_MODULES = new Set(['furniture', 'editions']);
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
        const privateBadge = project.isPrivate ? ' · PRIVATE' : '';
        moduleEl.textContent = `${project.module}${privateBadge}`;
        details.querySelector('.project-description').textContent = project.description || '';
        const buyEl = details.querySelector('.project-buy');
        const fs = project.forSale;
        if (fs && fs.url) {
            buyEl.innerHTML = `
                <a class="buy-button" href="${escapeHtml(fs.url)}" target="_blank" rel="noopener noreferrer">
                    BUY${fs.price ? ` &middot; ${escapeHtml(fs.price)}` : ''}
                </a>
                ${fs.note ? `<span class="buy-note">${escapeHtml(fs.note)}</span>` : ''}
            `;
            buyEl.hidden = false;
        } else {
            buyEl.innerHTML = '';
            buyEl.hidden = true;
        }
        setOperationalNote('detail');
    } else {
        details?.classList.add('hidden');
        setOperationalNote(mode in OP_NOTES ? mode : 'landing');
    }
}

function setActiveSection(name) {
    // Drives sidebar group visibility via CSS (body[data-section="..."])
    document.body.dataset.section = name;
    // Highlight the active top-level group
    document.querySelectorAll('.sb-section').forEach(li => {
        li.classList.toggle('is-active', li.dataset.section === name);
    });
}

function markActiveSidebarLink(hash, moduleFilter) {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;
    sidebar.querySelectorAll('a[aria-current="page"]').forEach(a => a.removeAttribute('aria-current'));
    sidebar.querySelectorAll('.module-filter.is-active').forEach(a => a.classList.remove('is-active'));
    if (hash) {
        const normalized = hash.replace(/\/$/, '');
        const link = sidebar.querySelector(`a[href="${normalized}"]`) || sidebar.querySelector(`a[href="${normalized}/"]`);
        if (link) link.setAttribute('aria-current', 'page');
    }
    if (moduleFilter && moduleFilter !== 'all') {
        const mf = sidebar.querySelector(`.module-filter[data-module="${moduleFilter}"]`);
        if (mf) mf.classList.add('is-active');
    }
}

// --- Homepage helpers (archive grid / asymmetric lattice) ---
// Ported from the "Archive Grid" design handoff: a square lattice where each
// project = an icon cell + a label cell directly below it, scattered across the
// grid with deliberate empty squares. Clicking an icon opens a modal preview.

const NAV_LINKS = [
    { kind: 'link', word: 'Work',    tag: 'WK', href: '#/work' },
    { kind: 'link', word: 'Shop',    tag: 'SH', href: '#/own' },
    { kind: 'link', word: 'Archive', tag: 'AR', href: '#/archive' },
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

function toGridProject(raw) {
    const mod = raw.module || '';
    return {
        id: raw.id,
        title: raw.title || '',
        cat: MODULE_CAT[mod] || mod.slice(0, 3).toUpperCase() || '—',
        glyph: MODULE_GLYPH[mod] || 'wave',
        cover: raw.media?.cover || null,
        year: raw.date ? String(raw.date).slice(0, 4) : '—',
        module: mod,
        description: raw.description || '',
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
    if (w < 560) return Math.max(3, Math.round(lg * 0.42)); // ~5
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
        cell.addEventListener('click', () => {
            if (latticeMode === 'archive') location.hash = `#/archive/feed/p/${encodeURIComponent(p.id)}`;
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

function renderLattice() {
    const grid = latticeGridEl;
    if (!grid) return;
    const cols = homeColsForWidth();
    homeCols = cols;
    const seed = HOME_SEED + cols;
    const airiness = latticeAiriness != null
        ? latticeAiriness
        : 1 + Math.round((12 - cols) / 4);
    homeLayout = homeBuildLayout(cols, homeProjects, seed, airiness);
    homeOrder = [...homeLayout.placed]
        .filter(x => x.it.kind !== 'link')
        .sort((a, b) => a.r - b.r || a.c - b.c)
        .map(x => x.it);

    grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    grid.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let r = 0; r < homeLayout.rows; r++) {
        for (let c = 0; c < cols; c++) {
            const data = homeLayout.map[r + ',' + c] || null;
            const el = buildHomeCell(data);
            el.style.gridColumn = String(c + 1);
            el.style.gridRow    = String(r + 1);
            frag.appendChild(el);
        }
    }
    grid.appendChild(frag);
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
            if (homeColsForWidth() !== homeCols) renderLattice();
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
    const desc = p.description ? `<p class="ovl-desc">${escapeHtml(p.description)}</p>` : '';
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
                    <a class="ovl-open" href="#/p/${encodeURIComponent(p.id)}">open full entry →</a>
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

    shell.innerHTML = buildOverlayHTML(project);
    shell.hidden = false;

    shell.querySelector('.ovl').addEventListener('click', closeHomeOverlay);
    shell.querySelector('.ovl-card').addEventListener('click', (e) => e.stopPropagation());
    shell.querySelectorAll('[data-nav]').forEach(btn => {
        btn.addEventListener('click', () => {
            const v = btn.dataset.nav;
            if (v === 'close') closeHomeOverlay();
            else navHomeOverlay(parseInt(v, 10));
        });
    });
    applyHomeHot();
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

function makeHomeKeyHandler() {
    return function onHomeKey(e) {
        // Active whenever a lattice is mounted (homepage or archive grid view).
        if (!latticeGridEl) return;

        if (homeOpenId) {
            if (e.key === 'Escape') closeHomeOverlay();
            else if (e.key === 'ArrowRight') navHomeOverlay(1);
            else if (e.key === 'ArrowLeft') navHomeOverlay(-1);
            return;
        }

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
                if (latticeMode === 'archive') location.hash = `#/archive/feed/p/${encodeURIComponent(p.id)}`;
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
    latticeGridEl = null;
}

// --- End homepage helpers ---

function hideAllStages() {
    cleanupHome();
    unbindWorkScroll();
    delete document.body.dataset.feed;          // clear archive-feed full-bleed flag
    homeSection.hidden = true;
    landingSection.hidden = true;
    indexSection.hidden = true;
    detailSection.hidden = true;
    unlockSection.hidden = true;
}

// --- Row builder ---

function buildRow(rawProject, num, opts = {}) {
    const project = normalizeProject(rawProject);
    const row = document.createElement('a');
    row.className = 'project-row';
    row.href = opts.isShop
        ? `#/p/${project.id}`
        : `#/archive/feed/p/${encodeURIComponent(project.id)}`;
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
        previewInner.innerHTML = `<img src="${cover}" alt="" loading="lazy" decoding="async" />`;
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
    if (opts.shop) {
        visible = publishedProjects().filter(p => p.forSale && p.forSale.url);
    } else if (opts.surface) {
        visible = surfaceFilteredProjects(opts.surface);
    } else {
        visible = filteredProjects(opts.filter || 'all');
    }

    visible.forEach((rawProject, i) => {
        const row = buildRow(rawProject, i + 1, { isShop: !!opts.isShopRow || !!opts.shop });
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
    if (!hideDesc && p.description) slides.push({ type: 'desc', text: p.description, id: p.id });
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
            slide.innerHTML = mediaItemHTML(s.item);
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
            slide.innerHTML = `<div class="feed-desc"><span class="feed-desc-label">${escapeHtml(s.id)} · NOTES</span><p>${escapeHtml(s.text)}</p></div>`;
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

        // CSS scroll-behavior governs the animation (and the global reduced-motion
        // rule disables it), so scrollBy is called without an explicit behavior.
        const step = () => Math.max(track.clientWidth * 0.8, 240);
        prev.addEventListener('click', (e) => { e.stopPropagation(); track.scrollBy({ left: -step() }); });
        next.addEventListener('click', (e) => { e.stopPropagation(); track.scrollBy({ left: step() }); });

        // Dim an arrow once the ribbon can't scroll any further that way.
        const syncArrows = () => {
            const max = track.scrollWidth - track.clientWidth - 1;
            prev.classList.toggle('is-disabled', track.scrollLeft <= 0);
            next.classList.toggle('is-disabled', track.scrollLeft >= max);
        };
        track.addEventListener('scroll', syncArrows, { passive: true });

        fig.append(prev, next);
        requestAnimationFrame(syncArrows);                          // measure once mounted
    }
    return fig;
}

// Render the whole feed column for a list of (raw) project records.
function renderFeedView(list, opts = {}) {
    feedEl.innerHTML = '';
    feedEl.classList.toggle('feed--work', !!opts.workFeed);
    projectList.hidden = true;
    projectSection.hidden = true;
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
        meta.innerHTML = `
            <div class="feed-tags">
                <span class="feed-id">${escapeHtml(p.id)}</span>
                <span class="feed-cat">${escapeHtml(cat)} · ${escapeHtml(year)}</span>
                ${price}
            </div>
            <h2 class="feed-title">${escapeHtml(p.title)}</h2>`;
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
    const mid = mainEl.scrollTop + mainEl.clientHeight / 2;
    let best = null, bestDist = Infinity;
    feedEl.querySelectorAll('.feed-entry').forEach(el => {
        const c = el.offsetTop + el.offsetHeight / 2;
        const d = Math.abs(c - mid);
        if (d < bestDist) { bestDist = d; best = el; }
    });
    if (!best) return;
    feedEl.querySelectorAll('.feed-entry.is-active').forEach(e => e.classList.remove('is-active'));
    best.classList.add('is-active');
    const id = best.dataset.id;
    if (id !== workActiveId) {
        workActiveId = id;
        paintWorkCaption(allProjects.find(p => p.id === id));
    }

    // Update sidebar counter
    const wcIndex = document.querySelector('.wc-index');
    if (wcIndex) {
        const entries = feedEl.querySelectorAll('.feed-entry');
        const idx = Array.from(entries).indexOf(best);
        if (idx >= 0) {
            wcIndex.textContent = `${idx + 1} / ${entries.length}`;
        }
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
        <p class="wc-desc">${escapeHtml(rawProject.description || '')}</p>`;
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
    mainEl.addEventListener('scroll', onWorkScroll, { passive: true });
    workScrollBound = true;
}

function unbindWorkScroll() {
    if (!workScrollBound) return;
    mainEl.removeEventListener('scroll', onWorkScroll);
    workScrollBound = false;
    workActiveId = null;
    const cap = document.querySelector('.work-caption');
    if (cap) cap.classList.remove('is-visible');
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
    if (!header) {
        sectionHeader.hidden = true;
        return;
    }
    const blurb = sectionHeader.querySelector('.section-blurb');
    const contact = sectionHeader.querySelector('.section-contact');
    blurb.innerHTML = escapeHtml(header.blurb || '').replace(/\n/g, '<br>');
    if (header.contact) {
        contact.innerHTML = `contact: <a href="mailto:${escapeHtml(header.contact)}">${escapeHtml(header.contact)}</a>`;
        contact.hidden = false;
    } else {
        contact.hidden = true;
    }
    sectionHeader.hidden = false;
}

function updateViewToggle(view, filter, visible) {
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
        a.href = v === 'grid' ? `#/archive/grid${sub}` : `#/archive${sub}`;
    });
}

// --- Page renderers ---

function renderHomepage() {
    stopAllAudio();
    hideAllStages(); // also calls cleanupHome
    homeSection.hidden = false;
    setActiveSection('home');
    setSidebarMode('landing', null);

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

    mainEl.scrollTo({ top: 0 });
}

function renderWorkSection(slug) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('work');
    setSidebarMode(slug === 'all' ? 'work' : `work/${slug}`, null);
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
    renderFeedView(projects, {
        workFeed: true,
        hideCover: true,
        hideDesc: true,
        emptyText: slug === 'all'
            ? 'No work entries yet.'
            : 'No entries yet — add `surface: ["work/' + slug + '"]` to projects.json to feature them here.',
    });

    const workSub = document.getElementById('work-sub');
    const workToggle = document.querySelector('[data-target="work-sub"]');
    if (workSub && !workSub.classList.contains('open')) {
        workSub.classList.add('open');
        workToggle?.setAttribute('aria-expanded', 'true');
    }

    mainEl.scrollTo({ top: 0 });

    // Show the sidebar live-caption and track the active entry on scroll.
    const cap = document.querySelector('.work-caption');
    if (projects.length) {
        if (cap) cap.classList.add('is-visible');

        // Set sidebar counter immediately (before first scroll event)
        const wcIndex = document.querySelector('.wc-index');
        if (wcIndex) wcIndex.textContent = `1 / ${projects.length}`;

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
}

// Archive feed: the whole archive shown as a single Work-styled vertical feed.
// Reached by clicking a project in the archive grid or list; the optional
// targetId scrolls the feed straight to that entry.
function renderArchiveFeed(targetId) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('archive');
    setSidebarMode('archive', null);
    setSectionHeader(null);
    setArchiveNotice('all');
    document.body.dataset.feed = 'full';        // opt into full-bleed layout

    const projects = filteredProjects('all');
    updateViewToggle('index', null, false);
    renderFeedView(projects, {
        workFeed: true,
        hideCover: true,
        hideDesc: true,
        emptyText: 'No archive entries yet.',
    });

    const cap = document.querySelector('.work-caption');
    if (projects.length) {
        if (cap) cap.classList.add('is-visible');

        const wcIndex = document.querySelector('.wc-index');
        if (wcIndex) wcIndex.textContent = `1 / ${projects.length}`;

        const hint = document.createElement('p');
        hint.className = 'work-scroll-hint';
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = '↓ scroll';
        const firstEntry = feedEl.querySelector('.feed-entry');
        if (firstEntry) firstEntry.appendChild(hint);

        bindWorkScroll();

        // Jump to the clicked entry once layout has settled. updateWorkActive
        // reads el.offsetTop against mainEl.scrollTop, so scrolling mainEl to
        // the entry's offsetTop lands it at the top of the viewport.
        const scrollToTarget = () => {
            let top = 0;
            if (targetId) {
                const sel = (window.CSS && CSS.escape) ? CSS.escape(targetId) : targetId;
                const el = feedEl.querySelector(`.feed-entry[data-id="${sel}"]`);
                if (el) top = el.offsetTop;
            }
            mainEl.scrollTo({ top, behavior: 'auto' });
            updateWorkActive();
        };
        requestAnimationFrame(() => requestAnimationFrame(scrollToTarget));
        setTimeout(scrollToTarget, 150);        // re-run after carousel/images settle
    } else {
        mainEl.scrollTo({ top: 0 });
        if (cap) cap.classList.remove('is-visible');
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

function renderArchive(filter, view) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('archive');
    setSidebarMode(filter === 'all' ? 'archive' : filter, null);
    setSectionHeader(null);
    setArchiveNotice(filter);

    if (view === 'grid') renderGridView(filter);
    else renderListView({ filter });

    updateViewToggle(view, filter, true);
    mainEl.scrollTo({ top: 0 });
}

// The shop's product picture: the cover, else the first gallery photo. Unlike
// the archive grid, the shop never falls back to a procedural glyph — a store
// shows the thing itself, so a coverless entry gets a quiet ID placeholder.
function shopCardFigure(p) {
    const src = p.cover || (p.gallery.find(g => g.type === 'image') || {}).src;
    return src
        ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" />`
        : `<div class="shop-card-placeholder">${escapeHtml(p.id)}</div>`;
}

// One feed: every shop object rendered as a product card in a single grid.
function renderShop() {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('own'); // shop is conceptually under "own"
    setSidebarMode('shop', null);
    setArchiveNotice(null);
    updateViewToggle('index', null, false);

    const blurb = sections?.own?.intro || '';
    setSectionHeader(blurb ? { blurb } : null);

    projectList.hidden = true;
    projectSection.hidden = true;
    feedEl.hidden = true;
    shopGridEl.hidden = false;
    shopGridEl.innerHTML = '';

    const items = shopProjects();
    if (!items.length) {
        shopGridEl.innerHTML = `<p class="shop-empty">Nothing for sale right now.</p>`;
        mainEl.scrollTo({ top: 0 });
        return;
    }

    const frag = document.createDocumentFragment();
    items.forEach((raw) => {
        const p = normalizeProject(raw);
        const cat = MODULE_CAT[p.module] || (p.module || '').slice(0, 3).toUpperCase() || '—';
        const year = raw.date ? String(raw.date).slice(0, 4) : '—';
        const fs = p.forSale;

        const card = document.createElement('a');
        card.className = 'shop-card';
        card.href = `#/p/${encodeURIComponent(p.id)}`;
        card.dataset.id = p.id;

        let foot = '';
        if (fs && fs.url) {
            foot = `<span class="shop-buy" data-buy="${escapeHtml(fs.url)}">BUY${fs.price ? ` &middot; ${escapeHtml(fs.price)}` : ''}</span>`;
        } else if (fs && fs.price) {
            foot = `<span class="shop-price">${escapeHtml(fs.price)}</span>`;
        }

        card.innerHTML = `
            <div class="shop-card-figure">${shopCardFigure(p)}</div>
            <div class="shop-card-body">
                <div class="shop-card-tags">
                    <span class="shop-card-id">${escapeHtml(p.id)}</span>
                    <span class="shop-card-cat">${escapeHtml(cat)} &middot; ${escapeHtml(year)}</span>
                </div>
                <h2 class="shop-card-title">${escapeHtml(p.title)}</h2>
                <div class="shop-card-foot">${foot}</div>
            </div>`;

        // BUY opens the hosted checkout without following the card's detail link.
        const buyEl = card.querySelector('[data-buy]');
        if (buyEl) {
            buyEl.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.open(buyEl.dataset.buy, '_blank', 'noopener');
            });
        }
        frag.appendChild(card);
    });
    shopGridEl.appendChild(frag);

    mainEl.scrollTo({ top: 0 });
}

let activeCarousel = null;

function renderDetail(id) {
    const rawProject = allProjects.find(p => p.id === id);
    if (!rawProject) { location.hash = '#/'; return; }
    const status = rawProject.status || 'published';
    if (status === 'draft' || status === 'locked') { location.hash = '#/'; return; }

    stopAllAudio();
    waveObjects.length = 0;
    activeCarousel = null;
    detailSection.innerHTML = '';

    const project = normalizeProject(rawProject);
    let peers = filteredProjects(currentFilter);
    let idx = peers.findIndex(p => p.id === id);
    if (idx === -1) {
        peers = filteredProjects('all');
        idx = peers.findIndex(p => p.id === id);
    }
    const prev = idx > 0 ? peers[idx - 1] : null;
    const next = idx >= 0 && idx < peers.length - 1 ? peers[idx + 1] : null;

    const crumbs = document.createElement('nav');
    crumbs.className = 'detail-crumbs';
    crumbs.setAttribute('aria-label', 'breadcrumb');
    const archiveHref = `#/archive${currentFilter === 'all' ? '' : `/m/${currentFilter}`}`;
    const moduleCrumb = project.module
        ? `<a href="#/archive/m/${escapeHtml(project.module)}">${escapeHtml(project.module)}</a> / `
        : '';
    crumbs.innerHTML = `<a href="${archiveHref}">archive</a> / ${moduleCrumb}<span class="detail-crumbs-id">${escapeHtml(project.id)}</span>`;
    detailSection.appendChild(crumbs);

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'detail-media';

    if (project.isAudio) {
        const wi = project.waveIndex ?? 0;
        const waveFn = waveForms[wi % waveForms.length];
        const waveObj = createCanvasWave(waveFn);
        waveObjects.push(waveObj);
        waveObj.canvas.classList.add('detail-wave');
        mediaWrap.appendChild(waveObj.canvas);
        waveObj.canvas.addEventListener('click', () => toggleAudio(project, waveObj));
        const hint = document.createElement('p');
        hint.className = 'detail-hint';
        hint.textContent = 'Click the waveform to play / pause.';
        mediaWrap.appendChild(hint);
    } else if (project.gallery.length) {
        // Holder is re-rendered per slide so the carousel can swap between an
        // image, a video, and a PDF (not just change an <img> src).
        const holder = document.createElement('div');
        holder.className = 'detail-media-holder';
        const renderItem = (item) => { holder.innerHTML = mediaItemHTML(item, { eager: true }); };
        renderItem(project.gallery[0]);
        mediaWrap.appendChild(holder);

        if (project.gallery.length > 1) {
            const nav = document.createElement('div');
            nav.className = 'detail-carousel-nav';
            const left = document.createElement('button');
            left.className = 'carousel-arrow';
            left.setAttribute('aria-label', 'previous image');
            left.textContent = '←';
            const counter = document.createElement('span');
            counter.className = 'detail-carousel-counter';
            const right = document.createElement('button');
            right.className = 'carousel-arrow';
            right.setAttribute('aria-label', 'next image');
            right.textContent = '→';
            nav.append(left, counter, right);
            mediaWrap.appendChild(nav);

            const state = { i: 0 };
            const update = () => {
                renderItem(project.gallery[state.i]);
                counter.textContent = `${state.i + 1} / ${project.gallery.length}`;
            };
            const move = (delta) => {
                state.i = (state.i + delta + project.gallery.length) % project.gallery.length;
                update();
            };
            left.addEventListener('click', () => move(-1));
            right.addEventListener('click', () => move(1));
            update();
            activeCarousel = { move };

            let touchStartX = null;
            mediaWrap.addEventListener('touchstart', (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
            mediaWrap.addEventListener('touchend', (e) => {
                if (touchStartX == null) return;
                const dx = e.changedTouches[0].clientX - touchStartX;
                touchStartX = null;
                if (Math.abs(dx) < 40) return;
                move(dx < 0 ? 1 : -1);
            }, { passive: true });
        }
    } else if (project.cover) {
        const img = document.createElement('img');
        img.src = project.cover;
        img.alt = project.title;
        img.className = 'detail-image';
        mediaWrap.appendChild(img);
    }

    detailSection.appendChild(mediaWrap);

    const navEl = document.createElement('nav');
    navEl.className = 'detail-nav';
    navEl.innerHTML = `
        <span class="detail-nav-prev">${prev ? `<a href="#/p/${prev.id}">← ${escapeHtml(prev.id)} ${escapeHtml(prev.title)}</a>` : ''}</span>
        <span class="detail-nav-next">${next ? `<a href="#/p/${next.id}">${escapeHtml(next.id)} ${escapeHtml(next.title)} →</a>` : ''}</span>
    `;
    detailSection.appendChild(navEl);

    hideAllStages();
    detailSection.hidden = false;
    setActiveSection('detail');
    mainEl.scrollTo({ top: 0 });
    setSidebarMode('detail', project);
}

function renderUnlock() {
    stopAllAudio();
    hideAllStages();
    unlockSection.hidden = false;
    setActiveSection('unlock');
    setSidebarMode('landing', null);
    mainEl.scrollTo({ top: 0 });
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
    if (h === '/shop' || h === '/shop/') return { type: 'shop' };

    if (h === '/work' || h === '/work/') return { type: 'work', slug: 'all' };
    if (h === '/own' || h === '/own/') return { type: 'shop' };

    let m;
    m = h.match(/^\/work\/(engineering|product)\/?$/);
    if (m) return { type: 'work', slug: m[1] };
    // The shop is now one feed — old category links fold back into it.
    m = h.match(/^\/own\/(furniture|editions)\/?$/);
    if (m) return { type: 'redirect', to: '#/own' };

    // Archive routes
    if (h === '/archive' || h === '/archive/') return { type: 'archive', view: 'index', filter: 'all' };
    m = h.match(/^\/archive\/grid\/m\/([\w-]+)\/?$/);
    if (m) return { type: 'archive', view: 'grid', filter: m[1] };
    if (h === '/archive/grid' || h === '/archive/grid/') return { type: 'archive', view: 'grid', filter: 'all' };
    m = h.match(/^\/archive\/m\/([\w-]+)\/?$/);
    if (m) return { type: 'archive', view: 'index', filter: m[1] };

    // Archive feed: a Work-styled vertical feed of all projects, optionally
    // scrolled to a specific entry (specific /p/ pattern first).
    m = h.match(/^\/archive\/feed\/p\/(.+?)\/?$/);
    if (m) return { type: 'archive-feed', id: decodeURIComponent(m[1]) };
    if (h === '/archive/feed' || h === '/archive/feed/') return { type: 'archive-feed', id: null };

    // Legacy redirects: old archive URLs without the /archive prefix
    m = h.match(/^\/grid\/m\/([\w-]+)$/);
    if (m) return { type: 'redirect', to: `#/archive/grid/m/${m[1]}` };
    if (h === '/grid' || h === '/grid/') return { type: 'redirect', to: '#/archive/grid' };
    m = h.match(/^\/m\/([\w-]+)$/);
    if (m) return { type: 'redirect', to: `#/archive/m/${m[1]}` };

    m = h.match(/^\/p\/(.+)$/);
    if (m) return { type: 'detail', id: decodeURIComponent(m[1]) };

    // Unknown route → homepage
    return { type: 'home' };
}

function applyRoute() {
    const route = parseRoute(location.hash);
    if (route.type === 'redirect') {
        location.replace(location.pathname + location.search + route.to);
        return;
    }
    // Honor the persisted view (index/grid) when entering archive without an
    // explicit /grid segment in the URL.
    if (route.type === 'archive' && route.view === 'index' && currentView === 'grid'
        && /^#?\/archive(\/m\/[\w-]+)?\/?$/.test(location.hash)) {
        const mod = route.filter && route.filter !== 'all' ? `/m/${route.filter}` : '';
        location.replace(location.pathname + location.search + `#/archive/grid${mod}`);
        return;
    }
    // Clear the archive filter whenever we leave archive/detail context
    if (route.type !== 'archive' && route.type !== 'detail' && route.type !== 'archive-feed') {
        currentFilter = 'all';
    }
    if (route.type === 'home') {
        renderHomepage();
    } else if (route.type === 'work') {
        renderWorkSection(route.slug);
    } else if (route.type === 'archive') {
        currentFilter = route.filter;
        persistView(route.view);
        renderArchive(route.filter, route.view);
    } else if (route.type === 'archive-feed') {
        renderArchiveFeed(route.id);
    } else if (route.type === 'unlock') {
        renderUnlock();
    } else if (route.type === 'shop') {
        renderShop();
    } else if (route.type === 'detail') {
        renderDetail(route.id);
    }
    markActiveSidebarLink(location.hash || '#/', currentFilter);
}

window.addEventListener('hashchange', applyRoute);

window.addEventListener('keydown', (e) => {
    const route = parseRoute(location.hash);
    if (route.type !== 'detail') return;
    if (e.key === 'Escape') {
        location.hash = `#/archive${currentFilter === 'all' ? '' : `/m/${currentFilter}`}`;
        return;
    }
    if (e.key === 'ArrowLeft') {
        if (activeCarousel) activeCarousel.move(-1);
        else {
            const link = detailSection.querySelector('.detail-nav-prev a');
            if (link) location.hash = link.getAttribute('href');
        }
    } else if (e.key === 'ArrowRight') {
        if (activeCarousel) activeCarousel.move(1);
        else {
            const link = detailSection.querySelector('.detail-nav-next a');
            if (link) location.hash = link.getAttribute('href');
        }
    }
});

Promise.all([
    fetch('data/projects.json').then(r => r.json()),
    fetch('data/sections.json').then(r => r.json()).catch(() => ({})),
])
    .then(([projects, sect]) => {
        allProjects = projects;
        sections = sect;
        restoreUnlockedSession();
        bindUnlockForm();
        applyRoute();
    })
    .catch(err => {
        console.error('Error loading data:', err);
    });
