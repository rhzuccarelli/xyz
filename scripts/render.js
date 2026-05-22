// Static archive renderer.
// Three-tier IA:
//   Surface — #/                              homepage with three doors
//   Middle  — #/work, #/work/<slug>            curated portfolio (Engineering, Product)
//             #/own,  #/own/<slug>             curated shop (Furniture, Editions)
//             #/archive                        entry to the full archive
//   Depth   — #/archive, #/archive/m/<mod>,    the existing list / grid / detail flow
//             #/archive/grid, #/archive/grid/m/<mod>, #/p/<id>
//   Aux     — #/shop                           every for-sale item in one list (no sidebar link)
//             #/unlock                         passphrase prompt (unlisted)

const audio = document.getElementById('audio');
const homeSection = document.getElementById('home');
const landingSection = document.getElementById('landing');
const indexSection = document.getElementById('index');
const detailSection = document.getElementById('detail');
const unlockSection = document.getElementById('unlock');
const projectSection = indexSection.querySelector('.project-plane');
const projectList = indexSection.querySelector('.project-list');
const projectRows = indexSection.querySelector('.project-rows');
const previewInner = indexSection.querySelector('.preview-pane-inner');
const sectionHeader = indexSection.querySelector('.section-header');
const viewToggle = indexSection.querySelector('.view-toggle');
const archiveNotice = indexSection.querySelector('.archive-notice');
const mainEl = document.querySelector('.main-content');

const waveObjects = [];
let currentlyPlayingSrc = null;
let allProjects = [];
let sections = null;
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
    landing:        { title: 'OP · HOME',          body: 'Pick a door. WORK for collaborations, OWN for objects, ARCHIVE for everything.' },
    archive:        { title: 'OP · ARCHIVE',       body: 'Showing the full archive. Use XY- or -YZ to narrow by module.' },
    design:         { title: 'OP · DESIGN',        body: 'Concepts and outcomes in product and spatial design.' },
    furniture:      { title: 'OP · FURNITURE',     body: 'Physical objects for domestic and public interaction.' },
    engineering:    { title: 'OP · ENGINEERING',   body: 'Technical development serving function and aesthetics.' },
    visual:         { title: 'OP · VISUAL',        body: 'Image-based, motion and mixed-media experiments.' },
    music:          { title: 'OP · MUSIC',         body: 'Early-stage sonic studies, recorded live, mostly raw.' },
    photo:          { title: 'OP · PHOTOGRAPHY',   body: 'Analog/digital explorations in light, texture and story.' },
    detail:         { title: 'OP · ENTRY',         body: 'Use ←/→ to step through the carousel or adjacent entries; press Esc to return.' },
    shop:           { title: 'OP · SHOP',          body: 'Items currently for sale. Checkout is hosted by Stripe; this site never sees card data.' },
    work:           { title: 'OP · WORK',          body: 'Selected client work. Pick a discipline.' },
    'work/engineering': { title: 'OP · WORK / ENGINEERING', body: 'Hardware and embedded systems — collaborations with product teams.' },
    'work/product':     { title: 'OP · WORK / PRODUCT',     body: 'Industrial and product design — from sketch to shipping.' },
    own:            { title: 'OP · OWN',           body: 'Things you can buy. Pick a category.' },
    'own/furniture':    { title: 'OP · OWN / FURNITURE',    body: 'One-off and small-batch furniture pieces.' },
    'own/editions':     { title: 'OP · OWN / EDITIONS',     body: 'Limited prints, art objects, and small runs.' },
};

const isSVG = src => typeof src === 'string' && /\.svg(\?.*)?$/i.test(src);

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function seededInt(seed, modulo) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = ((h ^ seed.charCodeAt(i)) * 16777619) >>> 0;
    return h % modulo;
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

function normalizeProject(p) {
    const m = p.media || {};
    const gallery = Array.isArray(m.gallery)
        ? m.gallery.filter(g => g && g.src).map(g => ({ src: g.src, alt: g.alt || p.title || '' }))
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

function hideAllStages() {
    homeSection.hidden = true;
    landingSection.hidden = true;
    indexSection.hidden = true;
    detailSection.hidden = true;
    unlockSection.hidden = true;
}

// --- Tile / row builders ---

function buildTile(rawProject) {
    const project = normalizeProject(rawProject);
    const box = document.createElement('div');
    box.className = 'project-box';
    box.dataset.module = project.module;

    const imageBox = document.createElement('div');
    imageBox.className = 'box';

    if (project.isAudio) {
        const idx = project.waveIndex ?? 0;
        const waveFn = waveForms[idx % waveForms.length];
        const waveObj = createCanvasWave(waveFn);
        waveObjects.push(waveObj);
        imageBox.appendChild(waveObj.canvas);
        waveObj.canvas.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleAudio(project, waveObj);
        });
    } else {
        const cover = project.cover || project.gallery[0]?.src || '';
        if (cover) {
            const img = document.createElement('img');
            img.src = cover;
            img.alt = project.gallery[0]?.alt || project.title;
            img.loading = isSVG(cover) ? 'eager' : 'lazy';
            img.decoding = 'async';
            imageBox.appendChild(img);
        }
    }

    const textBox = document.createElement('div');
    textBox.className = 'box text';
    textBox.innerHTML = `<span class="bold">${escapeHtml(project.id)}</span> ${escapeHtml(project.title)}`;

    box.appendChild(imageBox);
    box.appendChild(textBox);
    box.addEventListener('click', () => { location.hash = `#/p/${project.id}`; });
    return box;
}

function buildRow(rawProject, num, opts = {}) {
    const project = normalizeProject(rawProject);
    const row = document.createElement('a');
    row.className = 'project-row';
    row.href = `#/p/${project.id}`;
    row.dataset.id = project.id;
    if (project.cover) row.dataset.cover = project.cover;
    if (project.gallery[0]) row.dataset.preview = project.gallery[0].src;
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
}

function renderGridView(filter) {
    stopAllAudio();
    waveObjects.length = 0;
    projectSection.innerHTML = '';

    const visible = filteredProjects(filter);
    visible.forEach(rawProject => {
        const project = normalizeProject(rawProject);
        const sa = seededInt(project.id + 'a', 3);
        for (let i = 0; i < sa; i++) {
            const sp = document.createElement('div');
            sp.className = 'box';
            projectSection.appendChild(sp);
        }
        projectSection.appendChild(buildTile(rawProject));
        const sb = seededInt(project.id + 'b', 2);
        for (let i = 0; i < sb; i++) {
            const sp = document.createElement('div');
            sp.className = 'box hide-on-small';
            projectSection.appendChild(sp);
        }
    });

    projectList.hidden = true;
    projectSection.hidden = false;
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
    hideAllStages();
    homeSection.hidden = false;
    setActiveSection('home');
    setSidebarMode('landing', null);
    // Populate name/tagline from sections.json
    const hp = (sections && sections.homepage) || {};
    const nameEl = homeSection.querySelector('.home-name');
    const tagEl = homeSection.querySelector('.home-tagline');
    if (nameEl) nameEl.textContent = hp.name || 'ZUCCARELLI.XYZ';
    if (tagEl) tagEl.textContent = hp.tagline || '';
    mainEl.scrollTo({ top: 0 });
}

function renderLanding(section) {
    stopAllAudio();
    hideAllStages();
    landingSection.hidden = false;
    setActiveSection(section);
    setSidebarMode(section, null);

    const conf = (sections && sections[section]) || {};
    const stage = landingSection.querySelector('.landing-stage');
    const introEl = landingSection.querySelector('.landing-intro');
    const doorsEl = landingSection.querySelector('.landing-doors');
    const contactEl = landingSection.querySelector('.landing-contact');

    stage.dataset.section = section;
    introEl.textContent = conf.intro || '';

    const subs = section === 'work'
        ? [
            { slug: 'engineering', label: 'ENGINEERING', sub: 'client work' },
            { slug: 'product',     label: 'PRODUCT',     sub: 'design work' },
          ]
        : [
            { slug: 'furniture', label: 'FURNITURE', sub: 'objects for sale' },
            { slug: 'editions',  label: 'EDITIONS',  sub: 'art / small runs' },
          ];

    doorsEl.innerHTML = subs.map(s => `
        <a href="#/${section}/${s.slug}" class="landing-door">
            <span class="landing-door-label">${escapeHtml(s.label)}</span>
            <span class="landing-door-sub">${escapeHtml(s.sub)}</span>
        </a>
    `).join('');

    if (section === 'work' && conf.contact) {
        contactEl.innerHTML = `contact: <a href="mailto:${escapeHtml(conf.contact)}">${escapeHtml(conf.contact)}</a>`;
        contactEl.hidden = false;
    } else {
        contactEl.hidden = true;
    }

    mainEl.scrollTo({ top: 0 });
}

function renderWorkSection(slug) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('work');
    setSidebarMode(`work/${slug}`, null);
    setArchiveNotice(null);

    const conf = (sections && sections.work && sections.work[slug]) || {};
    const contact = sections?.work?.contact || null;
    setSectionHeader({ blurb: conf.blurb || '', contact });
    updateViewToggle('index', null, false);
    renderListView({ surface: `work/${slug}`, emptyText: 'No entries yet — add `surface: ["work/' + slug + '"]` to projects.json to feature them here.' });

    mainEl.scrollTo({ top: 0 });
}

function renderOwnSection(slug) {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('own');
    setSidebarMode(`own/${slug}`, null);
    setArchiveNotice(null);

    const conf = (sections && sections.own && sections.own[slug]) || {};
    setSectionHeader({ blurb: conf.blurb || '' });
    updateViewToggle('index', null, false);
    renderListView({ surface: `own/${slug}`, isShopRow: true, emptyText: 'Nothing in this category yet.' });

    mainEl.scrollTo({ top: 0 });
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

function renderShop() {
    stopAllAudio();
    hideAllStages();
    indexSection.hidden = false;
    setActiveSection('own'); // shop is conceptually under "own"
    setSidebarMode('shop', null);
    setSectionHeader(null);
    setArchiveNotice(null);
    updateViewToggle('index', null, false);
    renderListView({ shop: true, emptyText: 'Nothing for sale right now.' });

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
        const img = document.createElement('img');
        img.className = 'detail-image';
        img.src = project.gallery[0].src;
        img.alt = project.gallery[0].alt;
        img.loading = 'eager';
        img.decoding = 'async';
        mediaWrap.appendChild(img);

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
                img.src = project.gallery[state.i].src;
                img.alt = project.gallery[state.i].alt;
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

    if (h === '/work' || h === '/work/') return { type: 'landing', section: 'work' };
    if (h === '/own' || h === '/own/') return { type: 'landing', section: 'own' };

    let m;
    m = h.match(/^\/work\/(engineering|product)\/?$/);
    if (m) return { type: 'work', slug: m[1] };
    m = h.match(/^\/own\/(furniture|editions)\/?$/);
    if (m) return { type: 'own', slug: m[1] };

    // Archive routes
    if (h === '/archive' || h === '/archive/') return { type: 'archive', view: 'index', filter: 'all' };
    m = h.match(/^\/archive\/grid\/m\/([\w-]+)\/?$/);
    if (m) return { type: 'archive', view: 'grid', filter: m[1] };
    if (h === '/archive/grid' || h === '/archive/grid/') return { type: 'archive', view: 'grid', filter: 'all' };
    m = h.match(/^\/archive\/m\/([\w-]+)\/?$/);
    if (m) return { type: 'archive', view: 'index', filter: m[1] };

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
    if (route.type !== 'archive' && route.type !== 'detail') {
        currentFilter = 'all';
    }
    if (route.type === 'home') {
        renderHomepage();
    } else if (route.type === 'landing') {
        renderLanding(route.section);
    } else if (route.type === 'work') {
        renderWorkSection(route.slug);
    } else if (route.type === 'own') {
        renderOwnSection(route.slug);
    } else if (route.type === 'archive') {
        currentFilter = route.filter;
        persistView(route.view);
        renderArchive(route.filter, route.view);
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
