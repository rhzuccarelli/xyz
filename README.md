# xyz

A static archive of design, engineering, furniture, music and photography
projects. The site is **one page**.

A 15 × 9 field of cells sits at the top of the scroller; a feed of project
bands runs directly beneath it. The nav does not navigate — it lights more or
less of the same field:

- **Highlights** — a small blob of cells in the centre. The curated set.
- **Work** — a larger island around it. Client work and collaborations.
- **Archive** — the full 15 × 9 rectangle. Everything.

The field zooms so that whatever is lit fits the screen, which makes the
nesting literal: the further out the territory reaches, the further back the
camera stands. The fit stops at a 116px cell — past that a marker reads as a
poster rather than a tile — and the rest stays margin.

Each marker states its id and title at rest; hovering raises the title to full
ink and brings its year in.

Each scope is geometrically a superset of the one before it, so switching
scope reads as territory growing outward from one centre rather than a page
change. Project markers are placed once against the full field and never move;
the island grows around them.

Scope and sub-filter live in the URL hash, so refresh, deep links and the back
button all work — see [Routes](#routes).

Phones get the same three scopes as the views the site has always used there:
a lattice for Highlights and Archive, image cards for Work, both opening a
peek sheet. The field is a desktop instrument — at phone width its cells would
be 22px across.

Vanilla HTML/CSS/JS — no build step, no framework. The site itself has no
runtime dependencies; `adm-zip` and `sharp` are CLI-only dependencies used by
the media commands.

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
    "audio": "sounds/track.mp3"
  }
}
```

| field | required | notes |
| --- | --- | --- |
| `id` | yes | `NNN-<MOD>`. Module codes: `DSG`, `FUR`, `ENG`, `MUS`, `ART`. NNN is a zero-padded global sequence shared across all modules. |
| `slug` | no | Human-readable URL fragment. Not currently used for routing (bands are addressed by `id`), but kept so links can be made from it later. |
| `title` | yes | Display title. |
| `subtitle` | no | Optional second title / tagline. Rendered as a lead line above the description. |
| `date` | no | ISO string (`YYYY` or `YYYY-MM`) or `null`. |
| `module` | yes | One of: `design`, `furniture`, `engineering`, `music`, `art`. |
| `tags` | no | Free-form array of strings. Stored, not currently rendered. |
| `status` | yes | `"published"` or `"draft"`. Drafts are hidden from the site. |
| `order` | no | Optional integer for manual pinning (lower = earlier). |
| `company` | no | Company / customer the project was made for. Rendered as a trailing line below the description. |
| `description` | no | Plain text. Use `\n` for line breaks. |
| `media.cover` | no | SVG or raster line art. It is the entry's marker on the field and its square in the INDEX — not a panel in the band. |
| `media.gallery` | no | Array of `{ src, alt }`. These photos **are** the entry's band — the carousel is photographs only. `.pdf` items are stored but not shown. An entry with an empty gallery falls back to its cover so the band is never blank. |
| `media.audio` | no | Path to an audio file. Carried in the data and by the CLI (including the lock / hide round trip); the site does not currently play it. |
| `surface` | no | Which **scopes** beyond the Archive the entry belongs to. Allowed values: `"landing"` (Highlights), `"work/engineering"`, `"work/product"`. An entry can carry more than one. Absent / empty → Archive only. |
| `forSale` | no | `{ url, price?, note? }` — see [Selling items](#selling-items). |

`surface` is also what decides where a marker sits on the field: `landing`
entries are placed in the innermost ring, `work/*` entries in the ring around
it, everything else outside both.

## Site copy

`data/sections.json` holds the version string in the bar and the label + blurb
for each scope. Edit it to change site-level copy without touching code; the
renderer loads it alongside `projects.json`.

```json
{
  "version": "v2026.08",
  "scopes": {
    "archive": { "label": "Archive", "blurb": "everything, unfiltered" }
  }
}
```

The sub-filter chips are **not** listed here — they are derived from the
catalogue, so a new module or work discipline appears in the bar as soon as an
entry uses it.

## Routes

One page, hash routes. The hash carries the scope and its sub-filter, so
refresh and link sharing both work.

| route | what it lights |
| --- | --- |
| `#/` | Highlights — the curated set |
| `#/work` | Work — every client entry |
| `#/work/engineering`, `#/work/product` | Work, narrowed to one discipline |
| `#/archive` | Archive — everything |
| `#/archive/m/<module>` | Archive, narrowed to one module |
| `#/archive/p/<id>` | Archive, scrolled to that entry's band |
| `#/unlock` | Passphrase / access-code prompt (unlisted) |

Sub-filters are toggles: the active chip links back to the whole scope.

Legacy URLs from the earlier three-layer site fold into their scope
equivalent — `#/p/<id>` → `#/archive/p/<id>`, `#/m/<mod>` → `#/archive/m/<mod>`,
and `#/grid`, `#/archive/grid`, `#/archive/list` → `#/archive`. The shop was
shelved; `#/own` and `#/shop` land on `#/`, as does anything unrecognised.

**Keyboard.** Over the field, `←` `→` step from marker to marker and `↵` jumps
to that project's band. Inside the feed, `←` `→` step the band's ribbon
sideways. `Esc` clears the focus, or returns to the field if you are in the
feed.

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
description, media) is encrypted into `lock.ciphertext`. The site stops rendering the entry entirely — no marker on the field, no band
in the feed, no square in the INDEX.

**Unlock to view on the site:** visit `#/unlock` (the route is unlisted
— nothing in the sidebar points to it; bookmark the URL or share it
alongside the passphrase). Type the passphrase, hit submit. Every locked
entry whose passphrase matches decrypts and appears in the archive for
the rest of the session. A `PRIVATE` badge shows in the sidebar.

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

On the site the entry keeps its marker on the field and its band in the feed.
Hidden media renders as a hatched plate with a padlock; hidden copy renders as
a redaction bar. Clicking either opens a code prompt in place.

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

A for-sale entry shows a **BUY** button in the sidebar under its description
(and in the peek sheet on a phone), opening the checkout URL in a new tab.
There is no separate shop — the entry is where you buy it.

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
├── index.html                  the page shell — bar, sidebar, field, feed
├── style.css                   desktop styling
├── mobile.css                  the ≤640px layer
├── favicon.svg
├── .htaccess                   cache-control headers (Apache / LiteSpeed)
├── package.json                CLI-only dependencies (adm-zip, sharp)
├── data/
│   ├── projects.json           the archive — single source of truth
│   ├── sections.json           version string + scope labels and blurbs
│   └── _template.json          single-entry reference
├── scripts/
│   ├── render.js               the whole site: masks, placement, field, feed, router
│   ├── lockbox.mjs             WebCrypto helpers (Node side): whole-entry locks + partial-lock envelopes
│   └── projects.mjs            `add` / `import` / `add-image` / `remove-image` / `validate` /
│                               `lock` / `unlock` / `hide` / `grant` / `revoke` / `reveal` / `codes`
├── new-project/
│   └── index.html              browser form → generates a <ID>.zip for import
├── images/                     cover drawings (SVG) + gallery photos
│   └── private/                encrypted media of partially locked entries (.enc)
└── sounds/                     MP3s (see `media.audio` in the schema)
```

### How render.js is laid out

One file, read top to bottom:

| block | what it holds |
| --- | --- |
| Field geometry | the three masks and the containment they have to preserve |
| Scopes | scope definitions; sub-filters derived from the catalogue |
| Locked entries | the client mirror of `lockbox.mjs` — both lock kinds, one prompt |
| Project model | `normalize()`, the one place a record becomes a view model |
| Placement | computed **once** at boot; recomputing it would make markers jump |
| Topbar / field / feed / sidebar | the four render surfaces |
| `paintZoom` | fits the lit territory to the stage; hairlines divide the zoom out |
| Scroll-driven paint | one rAF pass: bloom, sidebar slide, active band |
| Mobile | the phone stage and the peek sheet |
| Router | hash → scope + sub-filter + optional focus |
