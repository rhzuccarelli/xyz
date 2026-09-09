---
name: create-report
description: >-
  Build a printable product report / presentation booklet for zuccarelli.xyz —
  a Sable-style dossier of concept, functionality, technical details, drawings
  and photos — hosted unlisted at /reports/ and downloadable as a real PDF.
  Pulls what it can from the existing archive, asks for the rest (technical
  drawings, extra photos, specs, the client or purpose), renders the PDF, then
  opens a pull request the user can review and merge. Use when the user wants
  to make, build, generate or export a report, presentation, booklet, dossier
  or spec sheet for a product, or a "PDF like the Sable one" for a client —
  including loose phrasings ("put together a booklet for this clock", "make a
  report for the studio", "a printable presentation of this project"). To add
  the product itself to the archive first, use upload-project; to hide a report
  or share it with one client by code, use access-codes.
allowed-tools: Bash(node *) Bash(npm *) Bash(git *) Read Edit Write SendUserFile mcp__github__create_pull_request
---

# Build a product report for zuccarelli.xyz

Assemble a booklet-style report in `data/reports.json` and render it to a real
PDF with `scripts/reports.mjs`, then **commit to a new branch, push, and open a
pull request** so the user can review and merge from the GitHub app. Merging
into `main` publishes it (Hostinger auto-deploys on push to `main`).

Reports live in the **unlisted** `/reports/` area — nothing on the site links to
it, and the page is `noindex`. A report is reached by knowing the URL
(`/reports/` for the list, `/reports/#/<slug>` for one report). Keep it that
way: never add a nav link.

The document geometry mirrors the reference booklet: a **180 × 202.5 mm** leaf,
two facing leaves forming a **360 × 202.5 mm** spread. A report is an ordered
list of **spreads**; see `data/_report-template.json` for the full skeleton and
`data/reports.json` (the `sable-la-capell-2025` entry) for a complete worked
example — read both before authoring.

This skill *creates* a report. It does not add the underlying product to the
archive — if the product isn't in `data/projects.json` yet and the user wants it
there, that's **upload-project**. If they want the report itself hidden behind a
client access code, that's **access-codes** (add the report here first).

## House conventions

Standing preferences the author has confirmed on past reports. Apply them by
default; only deviate if the user asks.

- **Footer email** — `rhzuccarelli@gmail.com` (the old `rbasurto@elisava.net` is
  retired). The footer reads `<year>© Ricardo Zuccarelli / rhzuccarelli@gmail.com`.
  It renders centered near the bottom edge on a soft translucent-white plate
  (`.spread-footer` in `reports/report.css`) so it stays legible over photos yet
  disappears on white pages — leave that treatment as is.
- **Drawings carry no title block** — never add a `titleblock` to a `drawing`
  block. Place the drawing clean; its own sheet (or none) is the house look.
- **A `.pdf` drawing is always vectorised to SVG** — an `<img>` can't display a
  PDF, so never point a `drawing` `src` at a `.pdf`. `add-media` does this for
  you: give it the `.pdf` and it writes a true-vector `.svg` (via pdf.js' SVG
  back-end) into `images/reports/<slug>/` and prints that `.svg` path — use it as
  the `src`. It needs `pdfjs-dist` + `jsdom` (already in `package.json`; run
  `npm install`). Same for any CAD sheet delivered as PDF.
- **Multi-product reports open with an index — pages 2–3 as one opening.** When
  a report bundles more than one product, follow the cover with a single `split`
  spread whose **left is `blank` and right is `contents`**:
  `{ "kind":"split", "left":{ "type":"blank" }, "right":{ "type":"contents", … } }`.
  So the cover is page 1 (a `single`), and the index opening is pages 2–3 shown
  as one wide spread — the blank left is the cover's verso, the index the recto,
  so in the printed booklet the index lands on page 3, not the back of the cover.
  A single-product report needs neither.
- **The index is an island of squares, like the landing lattice** — the
  `contents` block does not render a text list or a card grid; it scatters the
  products as equal **square** tiles on a grid (cover icon + code + name) with
  empty squares around them as the "sea", echoing the site's landing island.
  Squares stay square. Author each item self-contained so the PDF export needs
  no lookups: `items: [{ code, title, cover }]` — `cover` is the archive cover
  path (`images/<id>.svg`), in booklet order. Headings follow the report's
  language (e.g. `índex` in Catalan). The layout is seeded from the codes so it's
  stable across renders — leave the `contents` styling/layout in
  `reports/report.css` / `reports/app.js` as is.
- **Both PDFs are downloadable — never rely on the print dialog.** `render`
  always writes two files: the spreads PDF (`report.pdf`) and an imposed booklet
  PDF (`report.pdfBooklet`, `<slug>-booklet.pdf`). The viewer offers **Download
  PDF** and **Download booklet** links; there is no "Print booklet" button
  (browser print is inconsistent across machines). Commit both PDFs.
- **About is one paragraph** — the professional-summary paragraph only. Do **not**
  append the second INTRIDE/European-project paragraph. Canonical text:

  > Ricardo Zuccarelli is an Industrial Design Engineer and Associate Lecturer,
  > specializing in additive manufacturing and industrial innovation at the Leitat
  > Technology Center. He holds a Master's in Industrial Design Engineering from
  > Elisava, complementing his BSc in Industrial Engineering from UPC. His
  > expertise lies at the intersection of engineering, design, and emerging
  > manufacturing technologies, with a particular focus on minimalist aesthetics
  > and the exploration of new ways to interact with objects in everyday life.

  Translate it to the report's language when the report isn't in English (e.g.
  the Catalan rendering used in `disseny-market-barcelona-2026`).

## 1. Pick the product and gather the report's identity

Ask only for what's missing; infer and confirm.

- **Which product** the report is about. If it maps to an archive entry, `Read`
  `data/projects.json` and reuse its `description`, `company` and
  `media.gallery` photos as a starting point — don't re-ask for what's already
  on file. Set the report's `project` field to that entry's `id` (else `null`).
- **`title`** — the product name (the report headline).
- **`subtitle`** — optional one-line tagline.
- **`client`** — the client **or** the purpose this report is for (e.g. a call,
  a studio, a pitch). Reports usually have one; ask for it.
- **`date`** — a year is fine.
- **`footer`** — defaults to `<year>© Ricardo Zuccarelli / rhzuccarelli@gmail.com`
  (use `rhzuccarelli@gmail.com`, **not** the old `rbasurto@elisava.net`); confirm
  or change. See **House conventions** below for footer placement and the rest.

Create the skeleton with `node scripts/reports.mjs add` (prompts for
title/subtitle/client/date/slug and writes a one-spread cover), **or** just
`Write`/`Edit` `data/reports.json` directly — it's plain JSON, so hand-authoring
the whole entry is fine and usually clearer.

## 2. Plan the spreads and gather assets

Walk the standard section vocabulary and decide which the user wants. For each,
collect the copy and the media. The block types (see the template):

| Section | block `type` | needs |
| --- | --- | --- |
| Cover | `cover` | author name + a client/occasion line |
| Blank | `blank` | empty leaf — the cover's verso, so the index lands on page 3 (see **House conventions**) |
| Index | `contents` | heading + `items` (`{code, title, cover}`); a single leaf drawn as a landing-style **island of square tiles** — **include it (preceded by a `blank`) whenever the report covers more than one product** (see **House conventions**) |
| Concept | `concept` | heading + body, an optional product-code `swatch`, usually paired with a bleed `photo` |
| Full photo | `photo` (`kind:"full"`) | one image across the whole spread |
| Functionality | `functionality` + `shots` | body text + a stack of captioned photos (e.g. timestamps) |
| Technical details | `tech-details` + `drawing` | labelled spec `sections` + a CAD drawing |
| Engineered | `engineered` + `drawing` | body text + an exploded drawing |
| About | `about` | portrait + a **single** bio paragraph (see **House conventions**) |
| Anything else | `custom` | heading + body (+ optional media) |

**Ask specifically for the technical drawings** — they're the part that isn't on
the web. **`.svg`** and **`.pdf`** are both ideal (vector); `.png` is accepted.
Feed whatever you get to `add-media`: a `.pdf` is auto-vectorised to `.svg` (see
**House conventions** — never leave a drawing `src` pointing at a `.pdf`, it
renders blank). Drop the drawing in clean — **do not add a `titleblock`**.

> **SVG/drawing from the mobile app:** chat attach won't accept `.svg`. Have the
> user rename it to `.txt` first; `Read` it, sanity-check it starts with `<?xml`
> or `<svg`, then `Write` it back out with a `.svg` extension and use that path.

Also collect: extra **photos**, **functionality** timestamps/captions, the
**spec** fields (description, dimensions, materials, process, price), the
**product-code** swatch (code + label + a small icon), and the **about**
portrait + bio.

## 3. Shape the copy

Match the booklet voice — concise, present-tense, concrete. Section headings are
short and lowercase (`concept`, `functionality`, `technical details`,
`engineered`, `about`). Inline **bold** (`**Label** – …`) marks the small run-in
labels. Offer 2–3 phrasings for anything rough, but keep the user's substance;
this is advisory, not dictation.

## 4. Place media and author the spreads

1. **Ingest each media file** into `images/reports/<slug>/`:

   ```sh
   node scripts/reports.mjs add-media <slug> <path-to-file> [name]
   ```

   Rasters (`.jpg/.png/.webp/…`) are AVIF-converted; `.svg` is copied as-is; a
   `.pdf` is **vectorised to `.svg`** (see **House conventions**). The command
   prints the repo-relative path it stored — use that exact string in the spread.

2. **Author `spreads[]`** by `Edit`ing `data/reports.json`. Each spread is
   `{ "kind": "single" | "split" | "full", … }`:
   - `single` → `{ "kind":"single", "block": {…} }` — one leaf (cover, back/about).
   - `split`  → `{ "kind":"split", "left": {…}, "right": {…} }` — two halves.
   - `full`   → `{ "kind":"full", "block": { "type":"photo", … } }` — bleeds across.

   Text hugs the **outer** edge of its half automatically; put photos/drawings on
   the inner or opposite half as the layout needs. Follow the Sable entry as the
   pattern.

## 5. Validate, render, and preview

```sh
node scripts/reports.mjs validate      # must print: ok
node scripts/reports.mjs render <slug> # writes reports/<slug>.pdf + <slug>-booklet.pdf
```

`validate` checks slugs, kinds, block types, and that every referenced media
file exists — fix and re-run until it prints `ok`. `render` drives the
`/reports/` template through headless Chromium and always writes **two** files:
the spreads PDF (`reports/<slug>.pdf`, served as **Download PDF**) and the
imposed booklet PDF (`reports/<slug>-booklet.pdf`, served as **Download
booklet**). It records both paths (`pdf`, `pdfBooklet`) with a cache-busting
`?v=` stamp. Commit both.

`SendUserFile` the generated `reports/<slug>.pdf` (`display:"render"`) so the
user can check it, and iterate on the JSON + re-render until they're happy.

## 6. Commit to a branch, push, and open a PR

Once `validate` prints `ok` and the PDF looks right, ship it as a PR. **Never
push straight to `main`.**

1. Branch, named after the report:

   ```sh
   git checkout -b report-<slug>
   ```

2. Stage only this report's files and commit:

   ```sh
   git add data/reports.json "images/reports/<slug>/" "reports/<slug>.pdf" "reports/<slug>-booklet.pdf"
   git commit -m "Add report <slug> — <title>"
   ```

   Also stage `reports/index.html reports/report.css reports/app.js` and
   `scripts/reports.mjs` **only** if this is the first report and those files are
   new/changed. Sanity-check `git status --short` first; stage paths explicitly.

3. Push:

   ```sh
   git push -u origin report-<slug>
   ```

4. Open a pull request against `main` with `mcp__github__create_pull_request`.
   Title: `Add report — <title>`. In the body, summarize the report (product,
   client/purpose, which spreads, that a PDF is included) and the
   `/reports/#/<slug>` URL. Do **not** put any access code in the PR.

5. Report to the user: the `slug`, the files added under `images/reports/<slug>/`
   and `reports/`, the **PR URL** (reviewable/mergeable from the GitHub app), the
   `/reports/#/<slug>` link, and that **merging into `main` publishes it**
   (Hostinger auto-deploys; to eyeball first, review the PR diff or run the site
   locally with `python3 -m http.server 8000` and open `/reports/`).

Stop after opening the PR. Do **not** merge it yourself.
