// mobile.js — mobile-layer DOM additions (vanilla, no deps)
// 1. Applies persisted tweak choices to <body data-m-*> before first paint.
// 2. Injects the bottom mono bar (used by the data-m-nav="bottom" tweak).
// 3. Injects the footer strip shown at the end of mobile pages.

(function () {
    // ---- tweak state → body data attrs ----
    var defaults = { mNav: 'top', mRows: 'stacked', mType: 'regular' };
    var stored = {};
    try { stored = JSON.parse(localStorage.getItem('xyz-mobile-tweaks') || '{}'); } catch (e) { stored = {}; }
    Object.keys(defaults).forEach(function (k) {
        document.body.dataset[k] = stored[k] || defaults[k];
    });

    window.__setMobileTweak = function (key, value) {
        document.body.dataset[key] = value;
        stored[key] = value;
        try { localStorage.setItem('xyz-mobile-tweaks', JSON.stringify(stored)); } catch (e) { /* no-op */ }
    };

    // ---- bottom mono bar (hidden unless data-m-nav="bottom" at ≤640px) ----
    var bar = document.createElement('nav');
    bar.className = 'm-bbar';
    bar.setAttribute('aria-label', 'primary');
    bar.innerHTML =
        '<a href="#/work" data-sec="work"><span class="tick"></span>WORK</a>' +
        '<a href="#/own" data-sec="own"><span class="tick"></span>SHOP</a>' +
        '<a href="#/archive" data-sec="archive"><span class="tick"></span>ARCHIVE</a>';
    document.body.appendChild(bar);

    // ---- footer strip ----
    var main = document.querySelector('.main-content');
    if (main) {
        var foot = document.createElement('footer');
        foot.className = 'm-footer';
        foot.innerHTML = '<span>&copy; zuccarelli 2026</span><span class="m-footer-mail">rh@zuccarelli.xyz</span>';
        main.appendChild(foot);
    }
})();
