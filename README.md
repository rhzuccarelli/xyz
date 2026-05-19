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

In the detail view: `←` / `→` step through the carousel (or prev/next entry
when there's no carousel); `Esc` returns to the list.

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
