/* zuccarelli.xyz — reports viewer + print/export renderer.
   Two entry modes:
     • live site  — fetches ../data/reports.json, hash-routes #/ (index) and
       #/<slug> (viewer), scales spreads to fit, keyboard nav, print booklet.
     • export     — reports.mjs injects window.__REPORT__ (+ window.__MODE__)
       and this script renders that one report as a plain paged .rp-doc that
       headless Chromium prints to PDF. No fetch, no chrome.
   This page lives at /reports/, one level below the doc root, so every
   repo-relative media path is resolved through asset() with a "../" prefix. */
(function () {
  "use strict";

  var MM = 96 / 25.4; // CSS px per millimetre

  // ---- helpers -------------------------------------------------------------
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  // minimal inline formatting: **bold**
  function mdInline(s) {
    return esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  }
  // Report media (avif/svg/pdf) is cached `immutable` for a year by .htaccess,
  // so when a report is re-rendered its media must be requested under a fresh
  // URL or browsers keep serving stale bytes. On the live site we append the
  // report's render stamp (?v=rev). In PDF export MEDIA_REV stays empty so the
  // local file:// paths still resolve (a query string breaks file lookups).
  var MEDIA_REV = "";
  function asset(p) {
    if (!p) return "";
    if (/^(https?:)?\/\//.test(p) || p.charAt(0) === "/") return p;
    var u = "../" + p;
    return MEDIA_REV ? u + (u.indexOf("?") < 0 ? "?" : "&") + "v=" + MEDIA_REV : u;
  }
  function el(html) {
    var t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstChild;
  }

  // ---- block renderers -----------------------------------------------------
  function renderTextBlock(b) {
    var heading = b.heading ? '<h2 class="block-heading">' + esc(b.heading) + "</h2>" : "";
    if (b.type === "tech-details" && Array.isArray(b.sections)) {
      var secs = b.sections.map(function (s) {
        var lines = (s.lines || []).map(function (l) { return "<p>" + mdInline(l) + "</p>"; }).join("");
        return '<div class="spec-section">' +
          (s.label ? '<div class="spec-label">' + esc(s.label) + "</div>" : "") +
          lines + "</div>";
      }).join("");
      return '<div class="textcol">' + heading + secs + "</div>";
    }
    var body = (b.body || []).map(function (p) { return "<p>" + mdInline(p) + "</p>"; }).join("");
    var swatch = "";
    if (b.swatch) {
      var s = b.swatch;
      var icell =
        '<div class="cell icon">' +
        (s.code ? '<span class="idx">' + esc(s.code) + "</span>" : "") +
        '<div class="icon-inner">' + (s.icon ? '<img src="' + esc(asset(s.icon)) + '" alt="">' : "") + "</div></div>";
      swatch =
        '<div class="swatch"><div class="swatch-grid">' + icell +
        '<div class="cell empty"></div><div class="cell empty"></div><div class="cell empty"></div></div>' +
        '<div class="swatch-label"><span class="l-id">' + esc(s.code || "") + "</span> " +
        '<span class="l-title">' + esc(s.label || "") + "</span></div></div>";
    }
    return '<div class="textcol">' + heading + '<div class="block-body">' + body + "</div>" + swatch + "</div>";
  }

  function renderShots(b) {
    var items = (b.items || []).map(function (it) {
      return '<div class="shot"><img src="' + esc(asset(it.src)) + '" alt="' + esc(it.alt || "") + '">' +
        '<div class="label">' + esc(it.label || "") + "</div></div>";
    }).join("");
    return '<div class="shots">' + items + "</div>";
  }

  function renderDrawing(b) {
    var tb = "";
    if (b.titleblock) {
      var t = b.titleblock;
      tb = '<div class="titleblock">' +
        '<div class="tb-title">' + esc(t.title || "") + "</div>" +
        '<div>' + esc(t.sheet || "") + "</div>" +
        '<div>' + esc(t.code || "") + "</div>" +
        '<div>' + esc(t.scale || "") + "</div></div>";
    }
    return '<div class="drawing"><img src="' + esc(asset(b.src)) + '" alt="' + esc(b.alt || "") + '">' + tb + "</div>";
  }

  function renderPhoto(b) {
    return '<div class="photo-fill"><img src="' + esc(asset(b.src)) + '" alt="' + esc(b.alt || "") + '"></div>';
  }

  function renderCover(b) {
    return '<div class="cover"><div class="cover-name">' + esc(b.name || "") + "</div>" +
      (b.line ? '<div class="cover-line">' + esc(b.line) + "</div>" : "") + "</div>";
  }

  // Contents / index leaf: the products the report covers, laid out like the
  // site's landing lattice — an island of equal SQUARE cells scattered on a
  // grid, each project a square tile (cover icon + code + name). Positions are
  // seeded from the item codes so the layout is stable across renders. Items
  // are self-contained (cover path embedded) so the PDF export needs no lookups.
  function renderContents(b) {
    var heading = b.heading ? '<h2 class="block-heading">' + esc(b.heading) + "</h2>" : "";
    var items = b.items || [];
    var n = items.length;
    if (!n) return '<div class="textcol contents">' + heading + "</div>";

    var side = Math.max(5, Math.ceil(Math.sqrt(n)) + 2); // room for a "sea" margin

    // deterministic RNG (FNV seed + mulberry32) keyed on the project codes
    var key = items.map(function (it) { return it.code || it.title || ""; }).join("|");
    var s = 2166136261 >>> 0;
    for (var i = 0; i < key.length; i++) { s ^= key.charCodeAt(i); s = Math.imul(s, 16777619) >>> 0; }
    function rnd() { s = (s + 0x6D2B79F5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }

    // scatter the project cells, keeping them a couple of cells apart
    var placed = [];
    function spaced(r, c) { for (var k = 0; k < placed.length; k++) { if (Math.max(Math.abs(placed[k][0] - r), Math.abs(placed[k][1] - c)) < 2) return false; } return true; }
    for (var g = 0; g < 800 && placed.length < n; g++) {
      var r = Math.floor(rnd() * side), c = Math.floor(rnd() * side);
      if (spaced(r, c)) placed.push([r, c]);
    }
    for (var q = placed.length; q < n; q++) placed.push([q % side, (q * 2) % side]); // safety fill

    // land = the project cells dilated by their on-grid neighbours → a stepped island
    var proj = {}, land = {};
    placed.forEach(function (p, pi) {
      proj[p[0] + "," + p[1]] = pi;
      [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var nr = p[0] + d[0], nc = p[1] + d[1];
        if (nr >= 0 && nr < side && nc >= 0 && nc < side) land[nr + "," + nc] = true;
      });
    });

    var cells = Object.keys(land).map(function (k) {
      var rc = k.split(","), r = +rc[0], c = +rc[1], pi = proj[k];
      var inner = "";
      if (pi != null) {
        var it = items[pi];
        inner = (it.cover ? '<div class="ix-fig"><img src="' + esc(asset(it.cover)) + '" alt=""></div>' : "") +
          (it.code ? '<span class="ix-code">' + esc(it.code) + "</span>" : "") +
          (it.title ? '<span class="ix-name">' + esc(it.title) + "</span>" : "");
      }
      return '<div class="ix-cell' + (pi != null ? " icon" : "") + '" style="grid-row:' + (r + 1) + ';grid-column:' + (c + 1) + '">' + inner + "</div>";
    }).join("");

    return '<div class="textcol contents">' + heading +
      '<div class="ix-island" style="grid-template-columns:repeat(' + side + ',26mm);grid-template-rows:repeat(' + side + ',26mm)">' +
      cells + "</div></div>";
  }

  function renderAbout(b) {
    var heading = b.heading ? '<h2 class="block-heading">' + esc(b.heading) + "</h2>" : "";
    var body = (b.body || []).map(function (p) { return "<p>" + mdInline(p) + "</p>"; }).join("");
    return '<div class="about"><div class="portrait"><img src="' + esc(asset(b.portrait)) + '" alt=""></div>' +
      '<div class="about-text">' + heading + body + "</div></div>";
  }

  // block -> inner html (no half/leaf wrapper)
  function renderBlock(b) {
    switch (b.type) {
      case "cover": return renderCover(b);
      case "blank": return '<div class="blank-leaf"></div>';
      case "contents": return renderContents(b);
      case "photo": return renderPhoto(b);
      case "shots": return renderShots(b);
      case "drawing": return renderDrawing(b);
      case "about": return renderAbout(b);
      default: return renderTextBlock(b); // concept | functionality | tech-details | engineered | custom
    }
  }

  function footerHTML(report) {
    return report.footer ? '<div class="spread-footer">' + esc(report.footer) + "</div>" : "";
  }

  // ---- spread rendering (view + spreads print) -----------------------------
  function renderSpread(report, spread) {
    if (spread.kind === "single") {
      return el('<div class="spread is-single" data-w="180">' + renderBlock(spread.block) + "</div>");
    }
    if (spread.kind === "full") {
      return el('<div class="spread is-double" data-w="360">' + renderBlock(spread.block) + footerHTML(report) + "</div>");
    }
    // split
    return el('<div class="spread is-double" data-w="360">' +
      '<div class="half left">' + renderBlock(spread.left) + "</div>" +
      '<div class="half right">' + renderBlock(spread.right) + "</div>" +
      footerHTML(report) + "</div>");
  }

  function buildSpreadsDoc(report, cls) {
    var doc = el('<div class="rp-doc ' + (cls || "") + '"></div>');
    report.spreads.forEach(function (sp) { doc.appendChild(renderSpread(report, sp)); });
    return doc;
  }

  // ---- booklet rendering (every 180 leaf its own page) ---------------------
  function leaf(inner, side, withFooter, report) {
    return '<div class="leaf ' + (side || "") + '"><div class="half ' + (side || "") + '">' +
      inner + "</div>" + (withFooter ? footerHTML(report) : "") + "</div>";
  }
  function buildBookletDoc(report) {
    var html = "";
    report.spreads.forEach(function (sp) {
      if (sp.kind === "single") {
        html += leaf(renderBlock(sp.block), "", false, report);
      } else if (sp.kind === "full") {
        var url = esc(asset(sp.block.src));
        html += '<div class="leaf slice-left"><div class="photo-slice" style="background-image:url(' + url + ')"></div>' + footerHTML(report) + "</div>";
        html += '<div class="leaf slice-right"><div class="photo-slice" style="background-image:url(' + url + ')"></div>' + footerHTML(report) + "</div>";
      } else {
        html += leaf(renderBlock(sp.left), "left", true, report);
        html += leaf(renderBlock(sp.right), "right", true, report);
      }
    });
    return el('<div class="rp-doc booklet">' + html + "</div>");
  }

  // ==========================================================================
  // EXPORT MODE (driven by reports.mjs)
  // ==========================================================================
  function runExport(report, mode) {
    MEDIA_REV = ""; // export embeds from local files — never version those URLs
    document.title = report.title || "report";
    document.body.className = "export export-" + (mode || "spreads");
    var a = document.getElementById("app");
    if (a && a.parentNode) a.parentNode.removeChild(a);
    var doc = mode === "booklet" ? buildBookletDoc(report) : buildSpreadsDoc(report);
    document.body.appendChild(doc);
  }

  // ==========================================================================
  // LIVE SITE (index + viewer)
  // ==========================================================================
  var REPORTS = [];

  function published(list) {
    return list.filter(function (r) { return r.status !== "draft"; });
  }
  function findBySlug(slug) {
    for (var i = 0; i < REPORTS.length; i++) if (REPORTS[i].slug === slug) return REPORTS[i];
    return null;
  }

  function renderIndex() {
    document.title = "Reports — zuccarelli.xyz";
    document.body.className = "mode-index";
    var app = document.getElementById("app");
    var pub = published(REPORTS);
    var rows = pub.map(function (r) {
      var meta = [r.client, r.date].filter(Boolean).join(" · ");
      var pdf = r.pdf
        ? '<a href="' + esc(asset(r.pdf)) + '" download="' + esc(r.slug) + '.pdf">PDF</a>'
        : '<span class="muted">PDF —</span>';
      return '<div class="rp-row"><div class="rp-main">' +
        '<div class="rp-title"><a href="#/' + esc(r.slug) + '" style="border:none">' + esc(r.title) +
        (r.subtitle ? ' <span class="rp-sub">' + esc(r.subtitle) + "</span>" : "") + "</a></div>" +
        (meta ? '<div class="rp-meta">' + esc(meta) + "</div>" : "") +
        '</div><div class="rp-actions"><a href="#/' + esc(r.slug) + '">View</a>' + pdf + "</div></div>";
    }).join("");
    app.innerHTML =
      '<div class="rp-index"><div class="rp-index-head"><h1>REPORTS</h1>' +
      '<div class="sub">Private product dossiers · unlisted</div></div>' +
      (rows || '<div class="rp-empty">No published reports.</div>') + "</div>";
  }

  var viewer = null;
  function renderViewer(report) {
    MEDIA_REV = report.rev ? String(report.rev) : ""; // bust the immutable media cache
    document.title = report.title + " — report";
    document.body.className = "mode-view";
    var app = document.getElementById("app");
    var total = report.spreads.length;
    var idx = 0;

    app.innerHTML =
      '<div class="rp-viewer">' +
      '<div class="rp-bar">' +
        '<div class="rp-bar-title">' + esc(report.title) +
          (report.client ? " <span>· " + esc(report.client) + "</span>" : "") + "</div>" +
        '<div class="rp-count"></div><div class="spacer"></div>' +
        (report.pdf ? '<a href="' + esc(asset(report.pdf)) + '" download="' + esc(report.slug) + '.pdf">Download PDF</a>' : "") +
        '<button class="rp-print">Print booklet</button>' +
        '<a href="#/" class="rp-close" title="Close">&times;</a>' +
      "</div>" +
      '<div class="rp-stage">' +
        '<div class="rp-nav prev">&#8249;</div>' +
        '<div class="rp-scaler"></div>' +
        '<div class="rp-nav next">&#8250;</div>' +
      "</div></div>";

    var stage = app.querySelector(".rp-stage");
    var scaler = app.querySelector(".rp-scaler");
    var count = app.querySelector(".rp-count");
    var prev = app.querySelector(".rp-nav.prev");
    var next = app.querySelector(".rp-nav.next");

    function fit() {
      var sp = scaler.firstChild;
      if (!sp) return;
      var wmm = sp.getAttribute("data-w") === "360" ? 360 : 180;
      var natW = wmm * MM, natH = 202.5 * MM;
      scaler.style.width = natW + "px";
      scaler.style.height = natH + "px";
      var k = Math.min((stage.clientWidth * 0.9) / natW, (stage.clientHeight * 0.9) / natH);
      scaler.style.transform = "translate(-50%,-50%) scale(" + k + ")";
    }
    function show() {
      scaler.innerHTML = "";
      scaler.appendChild(renderSpread(report, report.spreads[idx]));
      count.textContent = (idx + 1) + " / " + total;
      prev.classList.toggle("disabled", idx === 0);
      next.classList.toggle("disabled", idx === total - 1);
      fit();
    }
    function go(d) {
      var n = idx + d;
      if (n < 0 || n >= total) return;
      idx = n; show();
    }
    prev.onclick = function () { go(-1); };
    next.onclick = function () { go(1); };
    app.querySelector(".rp-print").onclick = function () { printBooklet(report); };

    viewer = { fit: fit, go: go };
    window.addEventListener("resize", fit);
    show();
  }

  function printBooklet(report) {
    var doc = buildBookletDoc(report);
    document.body.appendChild(doc);
    var after = function () {
      if (doc.parentNode) doc.parentNode.removeChild(doc);
      window.removeEventListener("afterprint", after);
    };
    window.addEventListener("afterprint", after);
    window.print();
    // afterprint is unreliable in some browsers; clean up defensively
    setTimeout(after, 1500);
  }

  function route() {
    viewer = null;
    var h = location.hash.replace(/^#/, "");
    var m = h.match(/^\/(.+)$/);
    if (m) {
      var r = findBySlug(decodeURIComponent(m[1]));
      if (r) { renderViewer(r); return; }
    }
    renderIndex();
  }

  function keyNav(e) {
    if (document.body.className.indexOf("mode-view") < 0) return;
    if (e.key === "ArrowRight") { viewer && viewer.go(1); }
    else if (e.key === "ArrowLeft") { viewer && viewer.go(-1); }
    else if (e.key === "Escape") { location.hash = "#/"; }
  }

  function bootLive() {
    fetch("../data/reports.json")
      .then(function (r) { return r.json(); })
      .then(function (list) {
        REPORTS = Array.isArray(list) ? list : [];
        window.addEventListener("hashchange", route);
        document.addEventListener("keydown", keyNav);
        route();
      })
      .catch(function (err) {
        document.getElementById("app").innerHTML =
          '<div class="rp-index"><div class="rp-empty">Could not load reports.</div></div>';
        console.error(err);
      });
  }

  // ---- entry ---------------------------------------------------------------
  if (window.__REPORT__) {
    runExport(window.__REPORT__, window.__MODE__ || "spreads");
  } else {
    bootLive();
  }
})();
