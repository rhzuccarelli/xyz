// Static archive renderer.
// Routes (hash-based, so it works on any plain static host):
//   #/                    index (list) view, all projects
//   #/m/<module>          index view, filtered
//   #/grid                grid view, all projects
//   #/grid/m/<module>     grid view, filtered
//   #/p/<id>              detail view for a single project
//   #/shop                list view of for-sale entries
//   #/unlock              passphrase prompt for locked entries (unlisted)

const audio = document.getElementById('audio');
const indexSection = document.getElementById('index');
const detailSection = document.getElementById('detail');
const unlockSection = document.getElementById('unlock');
const projectSection = indexSection.querySelector('.project-plane');
const projectList = indexSection.querySelector('.project-list');
const projectRows = indexSection.querySelector('.project-rows');
const previewInner = indexSection.querySelector('.preview-pane-inner');
const mainEl = document.querySelector('.main-content');

const waveObjects = [];
let currentlyPlayingSrc = null;
let allProjects = [];
let currentFilter = 'all';
let currentView = 'index';

const OP_NOTES = {
    landing:     { title: 'OPERATIONAL NOTE',                    body: 'Browse the archive. Open XY- or -YZ to filter by plane. Click any tile to open its detail.' },
    all:         { title: 'OPERATIONAL NOTE: ALL MODULES',        body: 'Showing the full archive. Use the sidebar to narrow your view.' },
    design:      { title: 'OPERATIONAL NOTE: DESIGN MODULE',      body: 'Concepts and outcomes in product and spatial design.' },
    furniture:   { title: 'OPERATIONAL NOTE: FURNITURE MODULE',   body: 'Physical objects for domestic and public interaction.' },
    engineering: { title: 'OPERATIONAL NOTE: ENGINEERING MODULE', body: 'Technical development serving function and aesthetics.' },
    visual:      { title: 'OPERATIONAL NOTE: VISUAL MODULE',      body: 'Image-based, motion and mixed-media experiments.' },
    music:       { title: 'OPERATIONAL NOTE: MUSIC MODULE',       body: 'Early-stage sonic studies, recorded live, mostly raw.' },
    photo:       { title: 'OPERATIONAL NOTE: PHOTOGRAPHY MODULE', body: 'Analog/digital explorations in light, texture and story.' },
    detail:      { title: 'OPERATIONAL NOTE: VIEWING ENTRY',      body: 'Use ←/→ to step through the carousel or adjacent entries; press Esc to return to the index.' },
    shop:        { title: 'OPERATIONAL NOTE: SHOP',               body: 'Items currently for sale. Checkout is hosted by Stripe; this site never sees card data.' },
};

const isSVG = src => typeof src === 'string' && /\.svg(\?.*)?$/i.test(src);

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Cheap deterministic hash so spacers don't reshuffle on every filter change.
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
            // wrong key (or corrupt blob) — keep trying others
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
                setTimeout(() => { location.hash = '#/'; }, 800);
            }
        }
    });
}

// --- End locked entries ---

function normalizeProject(p) {
    const m = p.media || {};
    const gallery = Array.isArray(m.gallery)
        ? m.gallery
            .filter(g => g && g.src)
            .map(g => ({ src: g.src, alt: g.alt || p.title || '' }))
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

function setOperationalNote(key) {
    const note = document.getElementById('op-note');
    if (!note) return;
    const t = OP_NOTES[key] || OP_NOTES.landing;
    note.innerHTML = `<p class="note">${t.title}</p><p class="note">${t.body}</p>`;
}

function setSidebarMode(mode, project) {
    const home = document.querySelector('.menu-toggle[data-target="home-desc"]');
    if (home) {
        if (!home.dataset.origLabel) home.dataset.origLabel = home.textContent.trim();
        home.textContent = mode === 'detail' ? 'BACK' : home.dataset.origLabel;
    }
    const details = document.querySelector('.sidebar .project-details');
    if (mode === 'detail' && project) {
        details?.classList.remove('hidden');
        details.querySelector('.project-title').textContent = `${project.id} — ${project.title}`;
        details.querySelector('.project-description').textContent = project.description || '';
        setOperationalNote('detail');
    } else {
        details?.classList.add('hidden');
        setOperationalNote(mode === 'all' ? 'all' : (mode in OP_NOTES ? mode : 'landing'));
    }
}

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
    // In shop mode the rightmost column shows the price instead of tags.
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

function renderListView(filter, opts = {}) {
    stopAllAudio();
    waveObjects.length = 0;
    projectRows.innerHTML = '';

    const visible = opts.shop
        ? publishedProjects().filter(p => p.forSale && p.forSale.url)
        : filteredProjects(filter);

    visible.forEach((rawProject, i) => {
        const row = buildRow(rawProject, i + 1, { isShop: !!opts.shop });
        row.addEventListener('mouseenter', () => updatePreview(row));
        row.addEventListener('focus', () => updatePreview(row));
        projectRows.appendChild(row);
    });

    if (opts.shop && !visible.length) {
        const empty = document.createElement('p');
        empty.className = 'shop-empty';
        empty.textContent = 'Nothing for sale right now.';
        projectRows.appendChild(empty);
    }

    // Default preview = first row's media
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

function renderIndex(filter, view) {
    if (view === 'grid') renderGridView(filter);
    else renderListView(filter);

    detailSection.hidden = true;
    unlockSection.hidden = true;
    indexSection.hidden = false;
    mainEl.scrollTo({ top: 0 });
    setSidebarMode(filter === 'all' ? 'all' : filter, null);
    updateViewToggle(view, filter);
}

function renderShop() {
    renderListView(null, { shop: true });

    detailSection.hidden = true;
    unlockSection.hidden = true;
    indexSection.hidden = false;
    mainEl.scrollTo({ top: 0 });
    setSidebarMode('shop', null);
    // No view toggle on shop; clear active state
    indexSection.querySelectorAll('.view-toggle-link').forEach(a => a.classList.remove('is-active'));
}

function updateViewToggle(view, filter) {
    const links = indexSection.querySelectorAll('.view-toggle-link');
    links.forEach(a => {
        const v = a.dataset.view;
        a.classList.toggle('is-active', v === view);
        // Update hrefs so the toggle preserves the current filter
        const sub = filter && filter !== 'all' ? `/m/${filter}` : '';
        a.href = v === 'grid' ? `#/grid${sub}` : `#/${sub.slice(1) || ''}`;
    });
}

// Carousel state for the active detail view, so keydown can drive it.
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
        // The detail isn't part of the current filter (eg. user shared a link).
        // Fall back to the full archive so prev/next still work.
        peers = filteredProjects('all');
        idx = peers.findIndex(p => p.id === id);
    }
    const prev = idx > 0 ? peers[idx - 1] : null;
    const next = idx >= 0 && idx < peers.length - 1 ? peers[idx + 1] : null;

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

            // Basic touch swipe on the media area
            let touchStartX = null;
            mediaWrap.addEventListener('touchstart', (e) => {
                touchStartX = e.touches[0].clientX;
            }, { passive: true });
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

    const meta = document.createElement('div');
    meta.className = 'detail-meta';
    const descHtml = project.description
        ? `<p class="detail-description">${escapeHtml(project.description).replace(/\n/g, '<br>')}</p>`
        : '';
    const privateBadge = project.isPrivate ? '<span class="private-badge">PRIVATE</span>' : '';
    const fs = project.forSale;
    const buyHtml = fs && fs.url ? `
        <p class="detail-buy">
            <a class="buy-button" href="${escapeHtml(fs.url)}" target="_blank" rel="noopener noreferrer">
                BUY${fs.price ? ` &middot; ${escapeHtml(fs.price)}` : ''}
            </a>
            ${fs.note ? `<span class="buy-note">${escapeHtml(fs.note)}</span>` : ''}
        </p>
    ` : '';
    meta.innerHTML = `
        <h2 class="detail-title"><span class="bold">${escapeHtml(project.id)}</span> ${escapeHtml(project.title)}</h2>
        <p class="detail-module">${escapeHtml(project.module)}${privateBadge}</p>
        ${descHtml}
        ${buyHtml}
    `;
    detailSection.appendChild(meta);

    const upHref = `#/${currentFilter === 'all' ? '' : `m/${currentFilter}`}`;
    const navEl = document.createElement('nav');
    navEl.className = 'detail-nav';
    navEl.innerHTML = `
        <span class="detail-nav-prev">${prev ? `<a href="#/p/${prev.id}">← ${escapeHtml(prev.id)} ${escapeHtml(prev.title)}</a>` : ''}</span>
        <a class="detail-nav-up" href="${upHref}">index</a>
        <span class="detail-nav-next">${next ? `<a href="#/p/${next.id}">${escapeHtml(next.id)} ${escapeHtml(next.title)} →</a>` : ''}</span>
    `;
    detailSection.appendChild(navEl);

    indexSection.hidden = true;
    unlockSection.hidden = true;
    detailSection.hidden = false;
    mainEl.scrollTo({ top: 0 });
    setSidebarMode('detail', project);
}

function renderUnlock() {
    stopAllAudio();
    indexSection.hidden = true;
    detailSection.hidden = true;
    unlockSection.hidden = false;
    mainEl.scrollTo({ top: 0 });
    setSidebarMode('unlock', null);
    const input = unlockSection.querySelector('.unlock-input');
    if (input) { input.value = ''; input.focus(); }
    const status = unlockSection.querySelector('.unlock-status');
    if (status) status.hidden = true;
}

function parseRoute(hash) {
    const h = (hash || '').replace(/^#/, '');
    if (!h || h === '/' || h === '') return { type: 'index', view: 'index', filter: 'all' };
    if (h === '/unlock' || h === '/unlock/') return { type: 'unlock' };
    if (h === '/shop' || h === '/shop/') return { type: 'shop' };
    let m = h.match(/^\/grid\/m\/([\w-]+)$/);
    if (m) return { type: 'index', view: 'grid', filter: m[1] };
    if (h === '/grid' || h === '/grid/') return { type: 'index', view: 'grid', filter: 'all' };
    m = h.match(/^\/m\/([\w-]+)$/);
    if (m) return { type: 'index', view: 'index', filter: m[1] };
    m = h.match(/^\/p\/(.+)$/);
    if (m) return { type: 'detail', id: decodeURIComponent(m[1]) };
    return { type: 'index', view: 'index', filter: 'all' };
}

function applyRoute() {
    const route = parseRoute(location.hash);
    if (route.type === 'index') {
        currentFilter = route.filter;
        currentView = route.view;
        renderIndex(route.filter, route.view);
    } else if (route.type === 'unlock') {
        renderUnlock();
    } else if (route.type === 'shop') {
        renderShop();
    } else {
        renderDetail(route.id);
    }
}

window.addEventListener('hashchange', applyRoute);

window.addEventListener('keydown', (e) => {
    const route = parseRoute(location.hash);
    if (route.type !== 'detail') return;
    if (e.key === 'Escape') {
        location.hash = `#/${currentFilter === 'all' ? '' : `m/${currentFilter}`}`;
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

function toggleShopLink() {
    const link = document.querySelector('.shop-section');
    if (!link) return;
    link.hidden = !allProjects.some(p => p.forSale && p.forSale.url);
}

fetch('data/projects.json')
    .then(r => r.json())
    .then(data => {
        allProjects = data;
        restoreUnlockedSession();
        bindUnlockForm();
        toggleShopLink();
        applyRoute();
    })
    .catch(err => {
        console.error('Error loading projects:', err);
    });
