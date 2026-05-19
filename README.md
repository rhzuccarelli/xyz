# xyz

A static archive of design, music and photography projects.

Vanilla HTML/CSS/JS. No build step. Drop the folder on any static host and it runs.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Add a project

Projects live in `data/projects.json`. See `data/_template.json` for the full schema. (Helper script `scripts/projects.mjs` lands later.)

## Deploy

Zip the repository contents (everything except `.git`) and upload to any static host:

- **Netlify / Vercel / Cloudflare Pages**: drag-and-drop the folder, or connect the repo.
- **GitHub Pages**: enable Pages on the branch via repo settings.
- **Generic SFTP / S3 / nginx**: upload the files; no server-side runtime needed.
