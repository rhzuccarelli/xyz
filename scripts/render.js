const projectSection = document.querySelector('#projects .project-plane');
const audio = document.getElementById('audio');
const waveObjects = [];

let currentWave = null;
let currentlyPlayingSrc = null;
let allProjects = [];

// Load projects from JSON
fetch('data/projects.json')
    .then(response => response.json())
    .then(data => {
        allProjects = data;
        renderProjects(allProjects);
    })
    .catch(error => {
        console.error("Error loading projects:", error);
    });

// Helpers
const isSVG = src => typeof src === 'string' && /\.svg(\?.*)?$/i.test(src);
const isRaster = src => typeof src === 'string' && !isSVG(src);

// Normalize a project into a single internal shape regardless of source schema.
// New shape: { media: { cover, gallery: [{src, alt}], audio, waveIndex } }
// Legacy shapes (still tolerated this commit): { image }, { images: [...] }, { icon, photos: [...] }, { src, waveIndex, type: "audio" }
function normalizeProject(p) {
    const m = p.media || {};

    // Cover (single SVG-ish thumbnail)
    let cover = m.cover || p.icon || null;
    if (!cover && p.image && isSVG(p.image)) cover = p.image;
    if (!cover && Array.isArray(p.images) && p.images.length && isSVG(p.images[0])) cover = p.images[0];

    // Gallery (raster photos for the viewer)
    let gallery = [];
    if (Array.isArray(m.gallery)) {
        gallery = m.gallery
            .filter(g => g && g.src)
            .map(g => ({ src: g.src, alt: g.alt || p.title || '' }));
    }
    if (!gallery.length) {
        const legacyRasters = [];
        if (Array.isArray(p.photos)) legacyRasters.push(...p.photos.filter(isRaster));
        if (p.image && isRaster(p.image)) legacyRasters.push(p.image);
        if (Array.isArray(p.images)) legacyRasters.push(...p.images.filter(isRaster));
        const seen = new Set();
        gallery = legacyRasters
            .filter(src => !seen.has(src) && seen.add(src))
            .map(src => ({ src, alt: p.altText || p.title || '' }));
    }

    // Audio + waveform
    const audio = m.audio || (p.type === 'audio' ? p.src : null);
    const waveIndex = m.waveIndex ?? p.waveIndex ?? null;
    const isAudio = !!audio;

    return {
        id: p.id,
        title: p.title || '',
        module: p.module,
        description: p.description || '',
        status: p.status || 'published',
        cover,
        gallery,
        isAudio,
        audio,
        waveIndex,
    };
}

function renderProjects(projectList) {
    projectSection.innerHTML = '';
    const viewerContainer = document.getElementById('project-viewers');
    viewerContainer.innerHTML = '';
    waveObjects.length = 0;

    projectList.forEach(rawProject => {
        const project = normalizeProject(rawProject);
        if (project.status === 'draft') return;

        const spacerCountA = Math.floor(Math.random() * 3);
        for (let i = 0; i < spacerCountA; i++) {
            const spacer = document.createElement('div');
            spacer.className = 'box';
            projectSection.appendChild(spacer);
        }

        const projectBox = document.createElement('div');
        projectBox.className = 'project-box';
        projectBox.dataset.module = project.module;

        const imageBox = document.createElement('div');
        imageBox.className = 'box';

        if (project.isAudio) {
            const idx = project.waveIndex ?? 0;
            const waveFn = waveForms[idx % waveForms.length];
            const waveObj = createCanvasWave(waveFn);
            waveObjects.push(waveObj);
            imageBox.appendChild(waveObj.canvas);
            waveObj.canvas.addEventListener("click", () => toggleAudio(project, waveObj));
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

            if (project.gallery.length) {
                projectBox.addEventListener("click", () => {
                    const target = document.getElementById(`viewer-${project.id}`);
                    if (target) target.scrollIntoView({ behavior: 'smooth' });
                });

                const viewer = document.createElement('section');
                viewer.className = 'project-viewer';
                viewer.id = `viewer-${project.id}`;
                const initial = project.gallery[0];
                viewer.innerHTML = `
                    <div class="carousel">
                        <button class="carousel-arrow left">&larr;</button>
                        <img class="carousel-image" src="${initial.src}" alt="${initial.alt}" />
                        <button class="carousel-arrow right">&rarr;</button>
                    </div>
                `;
                viewerContainer.appendChild(viewer);

                if (project.gallery.length > 1) {
                    const imageEl = viewer.querySelector('.carousel-image');
                    const leftBtn = viewer.querySelector('.carousel-arrow.left');
                    const rightBtn = viewer.querySelector('.carousel-arrow.right');

                    let currentIndex = 0;
                    const updateImage = () => {
                        const g = project.gallery[currentIndex];
                        imageEl.src = g.src;
                        imageEl.alt = g.alt;
                    };

                    leftBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        currentIndex = (currentIndex - 1 + project.gallery.length) % project.gallery.length;
                        updateImage();
                    });

                    rightBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        currentIndex = (currentIndex + 1) % project.gallery.length;
                        updateImage();
                    });
                } else {
                    viewer.querySelectorAll('.carousel-arrow').forEach(b => b.style.display = 'none');
                }
            }
        }

        const textBox = document.createElement('div');
        textBox.className = 'box text';
        textBox.innerHTML = `<span class="bold">${project.id}</span> ${project.title}`;

        if (project.isAudio) {
            textBox.addEventListener("click", () => toggleAudio(project, waveObjects.at(-1)));
        }

        projectBox.appendChild(imageBox);
        projectBox.appendChild(textBox);
        projectSection.appendChild(projectBox);

        const spacerCountB = Math.floor(Math.random() * 2);
        for (let i = 0; i < spacerCountB; i++) {
            const spacer = document.createElement('div');
            spacer.className = 'box hide-on-small';
            projectSection.appendChild(spacer);
        }
    });

    // Your original bottom section remains intact:

    const backBtn = document.querySelector('.sidebar .back-button');
    if (backBtn) {
        backBtn.addEventListener('click', () => {
            document.querySelector('.main-content').scrollTo({ top: 0, behavior: 'smooth' });
            document.querySelector('.sidebar .project-details')?.classList.add('hidden');
            document.querySelectorAll('.sidebar .note-block').forEach(el => el.classList.remove('hidden'));
            document.querySelectorAll('.sidebar .submenu').forEach(el => el.classList.remove('hidden'));
            document.querySelectorAll('.sidebar .menu-section').forEach(el => el.classList.remove('hidden'));
        });
    }

    const observerOptions = {
        root: document.querySelector('.main-content'),
        rootMargin: '0px',
        threshold: 0.5
    };

    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            const isTopPlane = entry.target.classList.contains('project-plane');
            if (entry.isIntersecting && isTopPlane) {
                setHomeLabel(true);
                const details = document.querySelector('.sidebar .project-details');
                if (details) {
                    details.classList.add('hidden');
                    details.querySelector('.back-button')?.classList.add('hidden');
                }
                document.querySelectorAll('.sidebar .note-block').forEach(el => el.classList.remove('hidden'));
                document.querySelectorAll('.sidebar .submenu').forEach(el => el.classList.remove('hidden'));
                document.querySelectorAll('.sidebar .menu-section').forEach(el => el.classList.remove('hidden'));
            }

            if (entry.isIntersecting && entry.target.classList.contains('project-viewer')) {
                setHomeLabel(false);
                const viewerId = entry.target.id.replace('viewer-', '');
                const project = allProjects.find(p => p.id === viewerId);
                if (project) {
                    const details = document.querySelector('.sidebar .project-details');
                    if (details) {
                        details.classList.remove('hidden');
                        details.querySelector('.project-title').textContent = project.title;
                        details.querySelector('.project-description').textContent = project.description || '';
                        details.querySelector('.back-button')?.classList.remove('hidden');
                    }

                    document.querySelectorAll('.sidebar .note-block').forEach(el => el.classList.add('hidden'));
                    document.querySelectorAll('.sidebar .submenu').forEach(el => el.classList.add('hidden'));
                    document.querySelectorAll('.sidebar .menu-section').forEach(el => el.classList.add('hidden'));
                }
            }
        });
    }, observerOptions);

    document.querySelectorAll('.project-viewer').forEach(viewer => observer.observe(viewer));
    observer.observe(document.querySelector('.project-plane'));
}


function toggleAudio(project, waveObj) {
    const src = project.audio || project.src;
    const isSame = currentlyPlayingSrc === src;
    if (!audio.paused && isSame) {
        audio.pause();
        waveObj.deactivate();
        currentlyPlayingSrc = null;
        return;
    }
    waveObjects.forEach(w => w.deactivate());
    waveObj.activate();
    currentWave = waveObj;
    audio.src = src;
    currentlyPlayingSrc = src;
    audio.play();
}

window.filterProjectsByModule = function (module) {
    projectSection.classList.remove('hidden');
    if (module === "all") {
        renderProjects(allProjects);
    } else {
        const filtered = allProjects.filter(p => p.module === module);
        renderProjects(filtered);
    }
    document.querySelector('.main-content').scrollTo({ top: 0, behavior: 'smooth' });
};
