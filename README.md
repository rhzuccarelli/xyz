# xyz

A static archive of design, music and photography projects.

Vanilla HTML/CSS/JS — no build step, no framework, no runtime dependencies.
Drop the folder on any static host and it runs.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Any static server works (`npx serve`, `npx http-server`, `caddy file-server`, …).

## Adding a project

Projects live in `data/projects.json`. Two ways to add one:

**Interactive (recommended):**

```sh
node scripts/projects.mjs add
```

Prompts walk you through every field, suggest the next id (e.g. `MUS-003`)
based on the chosen module, and slugify the title.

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
  "date": "2024-06",
  "module": "music",
  "tags": ["experimental"],
  "status": "published",
  "order": null,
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
| `id` | yes | `<PREFIX>-NNN`. Prefixes: `DSG`, `FUR`, `ENG`, `VIS`, `MUS`, `PHO`. |
| `slug` | no | URL fragment for the detail view; falls back to `id`. |
| `title` | yes | Display title. |
| `date` | no | ISO string (`YYYY` or `YYYY-MM`) or `null`. |
| `module` | yes | One of: `design`, `furniture`, `engineering`, `visual`, `music`, `photo`. |
| `tags` | no | Free-form array of strings. Shown in the list view. |
| `status` | yes | `"published"` or `"draft"`. Drafts are hidden from the site. |
| `order` | no | Optional integer for manual pinning (lower = earlier). |
| `description` | no | Plain text. Use `\n` for line breaks. |
| `media.cover` | no | SVG or raster; used as the thumbnail in the list & grid. |
| `media.gallery` | no | Array of `{ src, alt }`; opens as a carousel in the detail view. |
| `media.audio` | no | Path to an audio file. Presence flips the entry to "audio" rendering. |
| `media.waveIndex` | when audio present | Index (0–9) into `scripts/waveform.js` waveform set. |

Type (image vs audio) is derived from `media.audio` — you don't set it explicitly.

## Routes

The site is a single page with hash routes; refresh and link sharing both work.

| route | view |
| --- | --- |
| `#/` | list view, full archive (default) |
| `#/m/<module>` | list view, filtered |
| `#/grid` | grid view, full archive |
| `#/grid/m/<module>` | grid view, filtered |
| `#/p/<id>` | detail view for a single entry |
| `#/unlock` | passphrase prompt for locked entries (unlisted — no UI links here) |

In the detail view: `←` / `→` step through the carousel (or prev/next entry
when there's no carousel); `Esc` returns to the list.

## Locking entries

Some entries (NDA work, private commissions) can be encrypted so they
don't appear publicly. Each locked entry has its own passphrase.

**Lock an existing entry:**

```sh
node scripts/projects.mjs lock <id>
```

Prompts for the passphrase twice. After running, the entry in
`data/projects.json` shrinks to `{ id, module, status: "locked", lock }`
— every other field (title, slug, date, tags, description, media) is
encrypted into `lock.ciphertext`. The site stops rendering the entry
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

## Deploy

The site is a folder of static files. Pick any host:

- **Netlify / Vercel / Cloudflare Pages** — drag the folder into the
  dashboard, or connect the repo for auto-deploy on push.
- **GitHub Pages** — repo settings → Pages → deploy from branch.
- **Generic SFTP / S3 / nginx** — upload the files; no server-side
  runtime required.

Before uploading, run `node scripts/projects.mjs validate` and load the
site locally once to confirm nothing is broken.

## File map

```
.
├── index.html                  page shell
├── style.css                   all styling
├── favicon.svg
├── data/
│   ├── projects.json           the archive — single source of truth
│   └── _template.json          single-entry reference
├── scripts/
│   ├── render.js               router, list view, detail view
│   ├── waveform.js             10 procedural waveforms for audio entries
│   └── projects.mjs            `add` / `validate` helper (Node, no deps)
├── images/                     SVG icons + raster gallery photos
└── sounds/                     MP3s
```
