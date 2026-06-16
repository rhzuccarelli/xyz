# xyz

A static archive of design, engineering, furniture, music and photography
projects, organised in three layers:

- **Surface** — a homepage with three doors (Work · Own · Archive). Anyone
  lands here and self-selects.
- **Middle** — `#/work` for collaborations (Engineering, Product), `#/own`
  for the shop: one picture grid of every object you can buy. Curated views.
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
| `status` | yes | `"published"` or `"draft"`. Drafts are hidden from the site. |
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
|         | `#/own` (alias `#/shop`) | The shop — one picture grid of every object |
| Depth   | `#/archive` | Full archive list view |
|         | `#/archive/m/<module>` | Archive filtered by module |
|         | `#/archive/grid` | Grid view of the archive |
|         | `#/archive/grid/m/<module>` | Filtered grid view |
|         | `#/p/<id>` | Detail view (shared across all sections) |
| Aux     | `#/unlock` | Passphrase prompt for locked entries (unlisted) |

Legacy URLs from before the IA change (`#/m/<module>`, `#/grid`,
`#/grid/m/<module>`) silently redirect to their `#/archive/...` equivalents.
The old shop sub-pages (`#/own/furniture`, `#/own/editions`) redirect to the
single `#/own` shop.

In the detail view: `←` / `→` step through the carousel (or prev/next entry
when there's no carousel); `Esc` returns to the archive.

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
- `crypto.subtle` (the browser side) requires HTTPS. Every static host
  in the deploy list above serves TLS by default.
- **Forget the passphrase = the data is gone.** `lock` destroys the
  plaintext. Keep a copy somewhere safe (1Password, a notebook,
  whatever you trust).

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

- **The shop (`#/own`, alias `#/shop`)** — one picture grid of every shop
  object. An entry lands here if it has `forSale`, an `own/*` surface tag,
  or an object module (`furniture` / `editions`). Cards with a `forSale.url`
  get a **BUY** button; the rest link through to their detail view.
- **Detail view** — any entry with `forSale` shows a **BUY** button below
  the description that opens the Stripe URL in a new tab.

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
│   └── _template.json          single-entry reference
├── scripts/
│   ├── render.js               router, all page renderers, view logic
│   ├── waveform.js             10 procedural waveforms for audio entries
│   ├── lockbox.mjs             WebCrypto helper (Node side) for lock/unlock
│   └── projects.mjs            `add` / `import` / `add-image` / `remove-image` / `validate` / `lock` / `unlock`
├── new-project/
│   └── index.html              browser form → generates a <ID>.zip for import
├── images/                     SVG icons + raster gallery photos
└── sounds/                     MP3s
```
