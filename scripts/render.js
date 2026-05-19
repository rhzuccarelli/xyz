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

// Helpers: add these above renderProjects
const isSVG = src => typeof src === 'string' && /\.svg(\?.*)?$/i.test(src);
const isRaster = src => typeof src === 'string' && !isSVG(src);

// Accepts both new and legacy shapes and returns { icon, photos }
function normalizeMedia(p) {
    let icon = p.icon || null;
    let photos = Array.isArray(p.photos) ? p.photos.filter(isRaster) : [];

    // Legacy: single `image`
    if (!icon && p.image && isSVG(p.image)) icon = p.image;
    if (p.image && isRaster(p.image)) photos.unshift(p.image);

    // Legacy: mixed `images` array
    if (Array.isArray(p.images) && p.images.length) {
        if (!icon && isSVG(p.images[0])) icon = p.images[0];
        const rasters = p.images.filter(isRaster);
        photos = photos.length ? photos.concat(rasters) : rasters;
    }

    // Dedup while preserving order
    if (photos.length) {
        const seen = new Set();
        photos = photos.filter(src => !seen.has(src) && seen.add(src));
    }

    return { icon, photos };
}

function renderProjects(projectList) {
    projectSection.innerHTML = '';
    const viewerContainer = document.getElementById('project-viewers');
    viewerContainer.innerHTML = '';
    waveObjects.length = 0;

    projectList.forEach(project => {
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

        if (project.type === "audio") {
            const waveFn = waveForms[project.waveIndex % waveForms.length];
            const waveObj = createCanvasWave(waveFn);
            waveObjects.push(waveObj);
            imageBox.appendChild(waveObj.canvas);
            waveObj.canvas.addEventListener("click", () => toggleAudio(project, waveObj));
        } else if (project.type === "image") {
            const { icon, photos } = normalizeMedia(project);

            // Grid cover: prefer SVG icon, else first raster, else legacy fields
            const cover = icon || photos?.[0] || project.image || (project.images?.[0] ?? '');
            if (cover) {
                const img = document.createElement('img');
                img.src = cover;
                img.alt = project.altText || project.title;
                img.loading = isSVG(cover) ? 'eager' : 'lazy';
                imageBox.appendChild(img);
            }

            // Only create a viewer if there are raster photos
            if (Array.isArray(photos) && photos.length) {
                projectBox.addEventListener("click", () => {
                    const target = document.getElementById(`viewer-${project.id}`);
                    if (target) target.scrollIntoView({ behavior: 'smooth' });
                });

                const viewer = document.createElement('section');
                viewer.className = 'project-viewer';
                viewer.id = `viewer-${project.id}`;
                const initial = photos[0]; // start at first raster photo
                viewer.innerHTML = `
                    <div class="carousel">
                        <button class="carousel-arrow left">&larr;</button>
                        <img class="carousel-image" src="${initial}" alt="${project.title}" />
                        <button class="carousel-arrow right">&rarr;</button>
                    </div>
                `;
                viewerContainer.appendChild(viewer);

                if (photos.length > 1) {
                    const viewerElement = viewer;
                    const imageEl = viewerElement.querySelector('.carousel-image');
                    const leftBtn = viewerElement.querySelector('.carousel-arrow.left');
                    const rightBtn = viewerElement.querySelector('.carousel-arrow.right');

                    let currentIndex = 0;
                    const updateImage = () => {
                        imageEl.src = photos[currentIndex];
                    };

                    leftBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        currentIndex = (currentIndex - 1 + photos.length) % photos.length;
                        updateImage();
                    });

                    rightBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        currentIndex = (currentIndex + 1) % photos.length;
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

        if (project.type === "audio") {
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
    const isSame = currentlyPlayingSrc === project.src;
    if (!audio.paused && isSame) {
        audio.pause();
        waveObj.deactivate();
        currentlyPlayingSrc = null;
        return;
    }
    waveObjects.forEach(w => w.deactivate());
    waveObj.activate();
    currentWave = waveObj;
    audio.src = project.src;
    currentlyPlayingSrc = project.src;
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
