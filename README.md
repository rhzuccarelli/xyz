# xyz

A static archive of design, engineering, furniture, music and photography
projects, organised in three layers:

- **Surface** — a homepage with three doors (Work · Own · Archive). Anyone
  lands here and self-selects.
- **Middle** — `#/work` for collaborations (Engineering, Product), `#/own`
  for the shop: a room of lit plinths, one per object you can buy. Curated views.
- **Depth** — `#/archive` is the full unfiltered archive (list/grid,
  modules, detail). All paths eventually lead here.

Vanilla HTML/CSS/JS — no build step, no framework. The site itself has no
runtime dependencies; `adm-zip` is an optional CLI-only dependency used only
by the `import` command.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Any static server works (`npx serve`, `npx http-server`, `caddy file-server`, …).

## Adding a project

Projects live in `data/projects.json`. Three ways to add one:

**Browser form — from any device:**

Open `/new-project` on the live site in any browser (phone, tablet, anywhere).
Fill in the form, attach media files, and click **GENERATE ZIP** — a
`<ID>.zip` downloads to your device containing `entry.json` and all renamed
media files.

Then, on any machine with the repo cloned:

```sh
# one-time setup (only needed for the import command)
npm install

node scripts/projects.mjs import ./MUS-003.zip
```

The import command extracts the zip, copies media into `images/` and
`sounds/`, appends the entry to `data/projects.json`, and validates the
result. Then commit and push as normal.

**Interactive CLI — local machine:**

```sh
node scripts/projects.mjs add
```

Prompts walk you through every field, suggest the next id (e.g. `MUS-003`)
based on the chosen module, and slugify the title.

When you give a `media.cover` or `media.gallery` path, point it at the file
wherever it lives (absolute, `~/…`, or relative to the repo). The file is
**copied into `images/` and renamed after the id** — cover → `images/<id>.<ext>`,
gallery items → `images/<id>-1.<ext>`, `-2`, … — and the stored path is updated
to match. A path that already points inside `images/` is referenced in place
(so existing art can be reused, no duplicate copy). If a target name already
exists the command stops without overwriting it or writing the entry. Audio is
stored as a plain path (drop the file in `sounds/` yourself).

## Managing a project's gallery images

Add or remove images on an existing project without re-importing it. Both
commands are interactive and re-validate `data/projects.json` before saving.

```sh
node scripts/projects.mjs add-image <id>
```

Prompts for a file (anywhere on disk — absolute, `~/…`, or relative to the
repo), **which position** in the gallery to insert it at (defaults to the
end), and optional alt text. Convertible formats (`.jpg`, `.png`, `.webp`,
`.tiff`, `.gif`) are re-encoded to **AVIF**; the file is copied into `images/`
under a non-colliding `<id>-<n>` name. Gallery array order is independent of
file names, so inserting in the middle never renames existing files.

```sh
node scripts/projects.mjs remove-image <id>
```

Lists the gallery, asks which position to remove, confirms, drops the entry,
and deletes the file from disk — unless another entry (a cover or another
gallery item, here or in another project) still references the same path, in
which case the file is kept.

**Manual:** copy `data/_template.json` into `data/projects.json` (the array)
and edit. Then validate:

```sh
node scripts/projects.mjs validate
```

`validate` checks the schema, unique ids/slugs, and that all referenced
media files actually exist on disk. Run it before committing.

## Schema

Each entry in `data/projects.json` looks like:

```json
{
  "id": "MUS-001",
  "slug": "kava-post-tropical",
  "title": "Kava (post tropical)",
  "subtitle": "a second title / tagline",
  "date": "2024-06",
  "module": "music",
  "tags": ["experimental"],
  "status": "published",
  "order": null,
  "company": "CITYSENS/LEITAT",
  "description": "Free text. \\n inserts a newline.",
  "media": {
    "cover": "images/something.svg",
    "gallery": [
      { "src": "images/something-01.avif", "alt": "alt text" }
    ],
    "audio": "sounds/track.mp3",
    "waveIndex": 7
  }
}
```

| field | required | notes |
| --- | --- | --- |
| `id` | yes | `NNN-<MOD>`. Module codes: `DSG`, `FUR`, `ENG`, `MUS`, `ART`. NNN is a zero-padded global sequence shared across all modules. |
| `slug` | no | URL fragment for the detail view; falls back to `id`. |
| `title` | yes | Display title. |
| `subtitle` | no | Optional second title / tagline. Rendered as a lead line above the description. |
| `date` | no | ISO string (`YYYY` or `YYYY-MM`) or `null`. |
| `module` | yes | One of: `design`, `furniture`, `engineering`, `music`, `art`. |
| `tags` | no | Free-form array of strings. Shown in the list view. |
| `status` | yes | `"published"`, `"draft"`, or `"locked"`. A `draft` is kept in full in the data but hidden from every public surface — see [Taking an entry off the web](#taking-an-entry-off-the-web). `locked` is set by the lock tooling, not by hand. |
| `order` | no | Optional integer for manual pinning (lower = earlier). |
| `company` | no | Company / customer the project was made for. Rendered as a trailing line below the description. |
| `description` | no | Plain text. Use `\n` for line breaks. |
| `media.cover` | no | SVG or raster; used as the thumbnail in the list & grid. |
| `media.gallery` | no | Array of `{ src, alt }`; opens as a carousel in the detail view. |
| `media.audio` | no | Path to an audio file. Presence flips the entry to "audio" rendering. |
| `media.waveIndex` | when audio present | Index (0–9) into `scripts/waveform.js` waveform set. |
| `surface` | no | Array of middle-page slugs the entry should appear on. Allowed values: `"work/engineering"`, `"work/product"`, `"own/furniture"`, `"own/editions"`. An entry can appear on multiple. Absent / empty → archive-only. |
| `forSale` | no | `{ url, price?, note? }` — see [Selling items](#selling-items). |

Type (image vs audio) is derived from `media.audio` — you don't set it explicitly.

## Section copy

The homepage name/tagline and the intro/blurb/contact for each middle-layer
page live in `data/sections.json`. Edit it to change site-level copy
without touching code. Renderer hot-loads it alongside `projects.json`.

## Routes

The site is a single page with hash routes; refresh and link sharing both work.

| layer | route | view |
| --- | --- | --- |
| Surface | `#/` | Homepage — three doors |
| Middle  | `#/work` | Work landing (Engineering / Product) |
|         | `#/work/engineering` | Curated list filtered by `surface ⊇ ["work/engineering"]` |
|         | `#/work/product` | Curated list filtered by `"work/product"` |
|         | `#/own` (alias `#/shop`) | Pops the shop "coming soon" door dialog over the home page |
| Depth   | `#/archive` | Full archive — the grid, plus the feed below it |
|         | `#/archive/grid` | Same as `#/archive` |
|         | `#/archive/m/<module>` | Archive filtered by module |
|         | `#/archive/grid/m/<module>` | Filtered grid view |
|         | `#/archive/p/<id>` | Archive, scrolled to that entry in the feed |
| Aux     | `#/unlock` | Passphrase / access-code prompt for locked entries (unlisted) |

The archive is a single grid view with the full feed below it; the old separate
index (list) view was removed. Any lingering `#/archive/list…` URL folds back
into the grid.

The shop room is shelved for now: every SHOP link (topbar, sidebar, and the
homepage lattice cell) pops a small "coming soon" door dialog instead of opening
the room, and a direct `#/own` / `#/shop` URL folds back to `#/` and pops the
same dialog.

There is no separate detail page: every entry is rendered in full in the feed
that sits below the grid, and clicking a grid cell or a locator cell scrolls
down to it. Legacy URLs redirect to their current equivalents — `#/p/<id>` →
`#/archive/p/<id>`, `#/m/<module>`, `#/grid`, `#/grid/m/<module>` → their
`#/archive/...` forms, and the old shop sub-pages (`#/own/furniture`,
`#/own/editions`) → `#/own`. Anything unrecognised redirects to `#/`.

In an entry's ribbon: `←` / `→` (or the arrow buttons, trackpad, touch) step
through cover, notes and photos. On the homepage lattice `↑` `↓` `←` `→`
traverse the grid, `↵` opens the preview, and `Esc` closes it.

## Taking an entry off the web

To retire a project from the live site while keeping its full record on file —
no secrecy, no encryption — flip its `status` to `draft`:

```sh
node scripts/projects.mjs unpublish <id>   # take it off the web (status → draft)
node scripts/projects.mjs publish   <id>   # put it back        (status → published)
```

A `draft` entry stays in `data/projects.json` untouched, but `publishedProjects()`
in `scripts/render.js` drops it, so it vanishes from the homepage lattice, the
archive grid, the work feed, and the shop — and a direct deep-link
(`#/archive/p/<id>`) won't open it either. Run `node scripts/projects.mjs validate`
after, then ship the change as a PR (merging into `main` deploys it). A fully
locked entry has no plaintext status to flip — `unlock` it first.

This is the whole-entry, reversible switch. To hide only *parts* of an entry
(cover, photos, client) behind access codes, see
[Hiding parts of an entry](#hiding-parts-of-an-entry). To remove an entry from
the shipped data entirely, see Locking below.

## Locking entries

Some entries (NDA work, private commissions) can be encrypted so they
don't appear publicly. Each locked entry has its own passphrase.

**Lock an existing entry:**

```sh
node scripts/projects.mjs lock <id>
```

Prompts for the passphrase twice. After running, the entry in
`data/projects.json` shrinks to `{ id, module, status: "locked", lock }`
— every other field (title, subtitle, slug, date, tags, company,
description, media) is encrypted into `lock.ciphertext`. The site stops rendering the entry
entirely (it's not in the list, not in the grid, and `#/p/<id>`
silently redirects to the index).

**Unlock to view on the site:** visit `#/unlock` (the route is unlisted
— nothing in the sidebar points to it; bookmark the URL or share it
alongside the passphrase). Type the passphrase, hit submit. Every locked
entry whose passphrase matches decrypts and appears in the archive for
the rest of the session. A small `PRIVATE` badge shows on the detail
view.

The unlock is stored in `sessionStorage` — a reload keeps it open, a
new tab or window starts locked again.

**Edit a locked entry:** `node scripts/projects.mjs unlock <id>` (one
prompt for the passphrase) restores the plaintext fields. Edit
`data/projects.json` directly, then `lock <id>` again.

### Honest security model

The locked blob ships to every visitor — security comes from the
passphrase, not from hiding the bytes.

- AES-GCM 256 with PBKDF2-SHA-256 (200,000 iterations) + per-entry salt
  and IV. Wrong passphrase fails fast via the GCM auth tag.
- The only attack is offline brute-force of the passphrase. A short
  word falls in minutes; a 12+ char mixed string or a 6-word diceware
  passphrase is infeasible. **Use a strong passphrase or this isn't
  protection.**
- Sharing the passphrase = permanent disclosure. There's no revocation.
  (Partial locks, below, do have revocation — use those if you need it.)
- `crypto.subtle` (the browser side) requires HTTPS. Every static host
  in the deploy list above serves TLS by default.
- **Forget the passphrase = the data is gone.** `lock` destroys the
  plaintext. Keep a copy somewhere safe (1Password, a notebook,
  whatever you trust).

## Hiding parts of an entry

A full lock is all-or-nothing and permanent. A **partial lock** hides
individual fields — the cover, the photos, the client name, the
description — while the entry keeps appearing in the archive, and it can
be opened by several independent access codes that you can retire one at
a time.

Use it when the fact that a project exists is fine to show, but its
contents aren't: an NDA build you can name but not picture, a commission
whose client wants no attribution, work you show only to the people you
send a code to.

**Hide some fields:**

```sh
node scripts/projects.mjs hide <id>
```

Lists the fields that entry has and asks which to hide — answer with
numbers, or with field names (`media.cover,description`), or `all` —
then asks for a label and a first access code (leave the code blank and
it generates a strong one). Afterwards the entry keeps its `id`, `module`, `status` and
anything you didn't hide; everything else moves into a `private` block,
and each hidden image is encrypted into `images/private/<random>.enc`
with **the plaintext original deleted from disk**.

On the site the entry still shows up in the list, grid and shop. Hidden
media renders as a hatched plate with a padlock; hidden copy renders as a
redaction bar. Clicking either opens a code prompt in place.

**Managing codes:**

```sh
node scripts/projects.mjs codes [<id>]         # who has access to what
node scripts/projects.mjs grant <id[,id...]>   # add a code
node scripts/projects.mjs revoke <ids> <label> # retire one code
node scripts/projects.mjs reveal <id>          # undo the whole thing
```

`grant` asks for a code that already works before it mints another — you
have to hold access to hand it out. Give several entries the same label
and code (`grant 003-ENG,005-ENG`) and one code opens the set.

`revoke` drops a code without touching the others or re-encrypting
anything. It refuses to remove the last code, since that would lock you
out permanently.

**Three ways to open one:** click a locked plate on the entry itself;
visit `#/unlock` (which takes access codes as well as full-lock
passphrases); or share a link with the code in it —
`#/archive/p/003-ENG?k=<code>`. The code is stripped from the address bar
as soon as it's read, but it still exists in whatever you sent the link
through and in that browser's history — prefer sending the code
separately if that matters.

**Editing a hidden entry:** `reveal <id>` restores the plaintext fields
and decrypts the images back to where they came from, so you can edit
`data/projects.json` normally and then `hide` again. A `hide` → `reveal`
round trip is byte-for-byte identical, field order included.

### How revocation actually works

Each entry has one random content key. The hidden fields and media are
encrypted once under it, and that key is wrapped separately for every
access code. So adding or removing a code rewraps one small blob instead
of re-encrypting anything — which is what makes independent, revocable
codes possible at all.

Two consequences worth knowing:

- **Revoking is forward-only by default.** Dropping a code stops future
  visitors, but anyone who already downloaded `projects.json` and the
  `.enc` files can still decrypt their copy with the old code. `revoke`
  offers to rotate the content key, which re-encrypts everything and
  makes those copies useless. Rotating means every *remaining* code has
  to be re-issued too, so it isn't the default — the command asks, and
  tells you which it did.
- **Anyone who saw the content keeps what they saw.** Screenshots exist.
  Revocation controls access going forward, not memory.

### Honest security model (partial locks)

Same shape as full locks: the encrypted bytes ship to every visitor, so
the code is the only thing protecting them.

- AES-GCM 256 throughout. Codes are stretched with PBKDF2-SHA-256
  (200,000 iterations) and one salt per code label, which is also what
  keeps unlocking fast when a code opens several entries.
- The only attack is offline brute-force of the code. `hide` refuses
  anything under 10 characters; a generated code is 16 base32 characters,
  exactly 80 bits. **Use a strong code or this isn't protection.**
- `crypto.subtle` requires HTTPS — partial locks won't open over plain
  `http://` except on `localhost`.
- **Lose every code for an entry and the hidden fields and their photos
  are gone.** `hide` deletes the plaintext originals.
- Large video is a poor fit: an encrypted file has to download and
  decrypt in full before it plays, with no range-request streaming.

Unlike a full lock, a partially locked entry *may* keep `forSale` and
`surface` — its existence is meant to be visible.

## Selling items

Any entry can declare itself for-sale by adding a `forSale` block:

```json
"forSale": {
  "url": "https://buy.stripe.com/abc123xyz",
  "price": "€12",
  "note": "limited vinyl, 50 copies"
}
```

- `url` — required. A [Stripe Payment Link](https://stripe.com/docs/payment-links) (or any
  hosted checkout URL — must be `https://`). Created in the Stripe dashboard:
  Products → add product → Payment links → copy the URL.
- `price` — optional display string (e.g. `"€12"`, `"$80"`, `"from €40"`). The
  renderer never parses it; the real price comes from Stripe at checkout.
- `note` — optional small text under the buy button.

For-sale entries surface in two places:

- **The shop (`#/own`, alias `#/shop`)** — a dim room you step into, with each
  object on its own lit plinth (its first photo, falling back to the cover).
  An entry lands here if it has `forSale`, an `own/*` surface tag, or the
  `furniture` module. Plinths with a `forSale.url` get a **BUY** button; the
  rest just link through to the entry.
- **The entry itself** — any entry with `forSale` shows a **BUY** button under
  its title in the feed, opening the checkout URL in a new tab.

Locked entries cannot have `forSale` or `surface` — that would leak the
existence of a gated item. The validator enforces this.

### Honest security model (selling)

- The site never sees, stores, or logs card data. Stripe hosts the checkout
  page and handles all PCI-sensitive material. Your repo, JSON, and browser
  memory contain zero payment data.
- The displayed `price` is for show — the buyer pays whatever Stripe charges.
  Editing the JSON to display a different number doesn't change the checkout
  total.
- Order data (buyer email, shipping address, payment status) lives in the
  Stripe dashboard. Log in to fulfill.
- Tax compliance (EU VAT, US sales tax) is your responsibility. Stripe Tax
  can handle it automatically for a fee.
- Physical fulfillment is on you — Stripe collects the address; you ship.

## Reports

`/reports/` is an **unlisted** area for booklet-style product reports — the
kind of concept / functionality / technical-details dossier you'd hand a client
or a call. Nothing on the site links to it and the page is `noindex`
(`robots.txt` disallows it too); you reach it by knowing the URL:

| URL | view |
| --- | --- |
| `/reports/` | the list of published reports (title, client/purpose, date) |
| `/reports/#/<slug>` | one report — flip through spreads, **Download PDF**, **Print booklet** |

Reports are self-contained (`reports/index.html` + `report.css` + `app.js`),
sharing none of the main SPA's code, and reuse the site's fonts.

### Data model

Reports live in **`data/reports.json`** (a top-level array), separate from
`data/projects.json`. Each report is an ordered list of **spreads**. The
geometry mirrors a printed booklet: a **180 × 202.5 mm** leaf, two facing leaves
forming a **360 × 202.5 mm** spread.

```json
{
  "slug": "sable-la-capell-2025",
  "title": "Sable",
  "subtitle": "A minimalist clock",
  "client": "ELISAVA — La Capell Call 2025",
  "date": "2025",
  "status": "published",
  "project": null,
  "footer": "2025© Ricardo Zuccarelli / rbasurto@elisava.net",
  "pdf": "reports/sable-la-capell-2025.pdf",
  "spreads": [ /* … */ ]
}
```

- `status` — `published` or `draft` (a draft stays in the file but drops from the
  index and can't be linked).
- `spreads[].kind` — `single` (one 180 leaf, e.g. cover/back), `split` (two
  180 halves: `left` + `right`), or `full` (one block bleeding across the 360
  spread).
- Each block has a `type`: `cover`, `concept`, `functionality`, `shots`,
  `tech-details`, `engineered`, `about`, `photo`, `drawing`, or `custom`. Text
  blocks take a `heading` + `body[]` (inline `**bold**` honored); see
  `data/_report-template.json` for every field and the `sable-la-capell-2025`
  entry for a full worked example.

Report media lives under **`images/reports/<slug>/`** (photos as AVIF, technical
drawings as `.svg`/`.pdf`).

### CLI — `scripts/reports.mjs`

```sh
node scripts/reports.mjs validate                 # schema + media exist → prints: ok
node scripts/reports.mjs add                       # interactive skeleton
node scripts/reports.mjs add-media <slug> <file>   # copy/AVIF-convert media into images/reports/<slug>/
node scripts/reports.mjs render <slug> [--booklet] # render the real PDF(s) with headless Chromium
```

`render` drives the `/reports/` template through the pre-installed headless
Chromium and writes `reports/<slug>.pdf` — the **spreads** PDF the site offers as
Download PDF (single 180 covers + 360 spreads, matching the on-screen view).
`--booklet` additionally writes `reports/<slug>-booklet.pdf`, every page a single
180 × 202.5 mm leaf for folding/binding; the viewer's **Print booklet** button
produces the same on demand, so committing the booklet file is optional.

The **create-report** skill (`.claude/skills/create-report/`) drives all of this
conversationally: it pulls what it can from `data/projects.json`, asks for the
drawings/photos/specs and the client, authors the spreads, renders the PDF, and
opens a PR. Run `node scripts/reports.mjs validate` before committing.

## Deploy

The site is a folder of static files. Pick any host:

- **Hostinger (current)** — connect the repo in the Hostinger dashboard;
  it auto-deploys on every push to `main`. The `.htaccess` file is picked
  up automatically by Hostinger's LiteSpeed server and sets the correct
  cache headers (see below).
- **Netlify / Vercel / Cloudflare Pages** — drag the folder into the
  dashboard, or connect the repo for auto-deploy on push.
- **GitHub Pages** — repo settings → Pages → deploy from branch.
- **Generic Apache / nginx / S3** — upload the files; no server-side
  runtime required.

Before pushing, run `node scripts/projects.mjs validate` and load the
site locally once to confirm nothing is broken.

### Cache headers

`.htaccess` (Apache / LiteSpeed hosts) sets:

| File type | `Cache-Control` | Why |
|---|---|---|
| `.html`, `.css`, `.js`, `.json` | `no-cache, must-revalidate` | Browser revalidates on every visit — changes on `main` appear immediately without clearing browser history |
| `.svg`, `.avif`, `.jpg`, `.png`, `.webp`, `.mp3` | `max-age=31536000, immutable` | Media files are named after their project ID and never overwritten, so a 1-year cache is safe |

`no-cache` does not mean "never cache" — it means the browser sends a
conditional GET (ETag). If the file is unchanged the server returns
`304 Not Modified` (no re-download); if it changed you get the fresh
version. Net effect: always up-to-date, near-zero extra bandwidth.

## File map

```
.
├── index.html                  page shell (sidebar, sections, scripts)
├── style.css                   all styling
├── favicon.svg
├── .htaccess                   cache-control headers (Apache / LiteSpeed)
├── package.json                adm-zip dependency (import command only)
├── data/
│   ├── projects.json           the archive — single source of truth
│   ├── sections.json           homepage / Work / Own copy + contact email
│   ├── reports.json            the unlisted /reports/ booklets (spreads model)
│   ├── _report-template.json   single-report reference
│   └── _template.json          single-entry reference
├── scripts/
│   ├── render.js               router, all page renderers, view logic
│   ├── waveform.js             10 procedural waveforms for audio entries
│   ├── lockbox.mjs             WebCrypto helpers (Node side): whole-entry locks + partial-lock envelopes
│   ├── reports.mjs             `validate` / `add` / `add-media` / `render` for /reports/
│   └── projects.mjs            `add` / `import` / `add-image` / `remove-image` / `validate` /
│                               `unpublish` / `publish` / `lock` / `unlock` / `hide` / `grant` / `revoke` / `reveal` / `codes`
├── new-project/
│   └── index.html              browser form → generates a <ID>.zip for import
├── reports/                    unlisted booklets: viewer + template + rendered <slug>.pdf
│   ├── index.html              self-contained report viewer (index + spreads)
│   ├── report.css              booklet template (screen + @page print)
│   └── app.js                  viewer / print / export renderer
├── robots.txt                  keeps /reports/ and /new-project/ out of search
├── images/                     SVG icons + raster gallery photos
│   ├── reports/<slug>/         per-report photos (AVIF) + drawings (SVG/PDF)
│   └── private/                encrypted media of partially locked entries (.enc)
└── sounds/                     MP3s
```
