---
name: upload-project
description: >-
  Add a new project to the zuccarelli.xyz archive from a chat description —
  gather the fields, place media, validate, then open a pull request the user
  can review and merge from the GitHub app. Use when the user wants to add,
  upload, or publish a project/entry to the site.
allowed-tools: Bash(node *) Bash(npm *) Bash(git *) Bash(potrace *) Bash(magick *) Bash(convert *) Bash(command *) Bash(sudo apt-get *) Read Edit Write SendUserFile mcp__github__create_pull_request
---

# Upload a project to zuccarelli.xyz

Add a new entry to `data/projects.json` from a conversational description,
reusing the existing CLI in `scripts/projects.mjs`. The skill places media,
validates, then **commits to a new branch, pushes, and opens a pull request**
so the user can review and merge from the GitHub app. Merging into `main`
publishes the change (Hostinger auto-deploys on push to `main`).

This skill is for *adding* a project. Editing and deleting stay as the existing
CLI subcommands (`node scripts/projects.mjs unlock|delete <id>`) — point the
user at those if asked; don't reimplement them here.

If the user wants any of the new entry kept private — hidden photos, a client
name behind an access code, a link they can share with one studio — that's the
**access-codes** skill, not this one. Add the entry here first, then hand off.

## 1. Gather the fields

Ask the user only for what's missing. Don't over-prompt — infer sensible
defaults and confirm.

**Required**

- `module` — one of `design`, `furniture`, `engineering`, `music`, `art`.
- `title` — display title. **One or two words, in CAPITAL LETTERS**
  (`SABLE`, `SANTAL`, `PHARE`) — a name, not a description; the subtitle does
  the explaining. **Hard cap: ≤ 15 characters.**

**Optional**

- `subtitle` — short tagline shown above the description; this is where the
  product's function or idea gets clarified, since the title is just a name.
  **Hard cap: ≤ 30 characters.**
- `date` — `YYYY` or `YYYY-MM` (blank = none).
- `tags` — list of free-form strings.
- `status` — `published` (default) or `draft`. Drafts are hidden from the site.
- `company` — client/customer credit line (blank = none).
- `description` — plain text; `\n` inserts a line break. **Hard cap: ≤ 400
  characters** (count the final text; a `\n` line break counts as one character).
- Media file paths (must exist on disk, anywhere — absolute, `~/…`, or
  repo-relative):
  - `cover` — thumbnail image. **If the user has no cover**, offer to generate
    one — see [Generate a cover when none is at hand](#generate-a-cover-when-none-is-at-hand).
  - `gallery[]` — additional images shown as a carousel.
  - `audio` — an audio file; its presence flips the entry to audio rendering.

> **SVG covers/gallery images from mobile:** the mobile app's chat attach
> won't accept `.svg`, so have the user rename the file to `.txt` before
> attaching it (e.g. `cover.svg` → `cover.txt`) — the content is unchanged,
> only the extension. When you receive one:
> 1. `Read` the `.txt` file.
> 2. Sanity-check the content starts with `<?xml` or `<svg` (after optional
>    leading whitespace/BOM). If it doesn't look like SVG, don't guess —
>    ask the user to double-check the file.
> 3. `Write` that same content to a new file with a `.svg` extension (e.g.
>    swap the extension in the scratchpad dir) and use *that* path as
>    `media.cover` / `media.gallery` in step 3 below — not the `.txt` path.
>
> No changes needed downstream: `add` copies `.svg` straight into `images/`
> without AVIF conversion (it's not in `CONVERTIBLE_EXTS`), so a real `.svg`
> path behaves exactly like any other cover.

> **Strip opaque backgrounds from SVG covers.** House covers are transparent so
> they sit on the site's paper tint (`--paper-tint: #ecebe5`); a supplied SVG
> that bakes in an opaque full-canvas background renders as an ugly white (or
> colored) box in the thumbnail. Whenever you take an SVG as a cover — from a
> zip, a `.txt` rename, or a direct path — check for and remove that background
> **before** using it as `media.cover`:
> 1. Look for a full-canvas fill: a `<rect>` covering the whole `viewBox`
>    (e.g. `x="0" y="0" width="W" height="H"` matching the SVG's dimensions),
>    or a leading element/group with a solid opaque fill (`#ffffff`,
>    `fill="white"`, `fill-opacity="1"`) that paints the entire frame.
>    `grep -nE '<rect|#ffffff|fill="white"'` over the file is a quick first pass.
> 2. Delete that element — or the `<g>` that only wraps it — with `Edit`. Leave
>    every other fill alone; those belong to the line work, not the background.
> 3. Confirm no full-canvas opaque fill remains and the file is still
>    well-formed XML (`python3 -c "import xml.dom.minidom; xml.dom.minidom.parse('…')"`).
>
> A known-good cover (e.g. `images/001-DSG.svg`, `images/007-ART.svg`) has **no**
> background `<rect>` at all — compare against one if unsure. Preview the stripped
> SVG on the paper tint (`#ecebe5`) and show the user before committing, since the
> cover is the most visible field.

> **Cover size is equalized automatically.** Covers come from many tools with
> different amounts of empty padding baked around the drawing, so at equal grid
> size some read smaller than others. `add` fixes this on import: for a freshly
> copied `.svg` cover it runs `scripts/normalize-cover.mjs`, which reframes the
> `viewBox` to a square centred on the tight bounding box of the *visible* ink so
> the longest content side fills ~92% of the box (matching the rest of the grid).
> Only the `viewBox` attribute changes — the artwork and its aspect ratio are
> untouched — and it's idempotent (an already-framed cover is left as-is).
>
> You normally don't call it yourself; `add` does. Two cases where you might:
> 1. **Preview parity** — if you `SendUserFile` a cover for approval *before*
>    running `add`, normalize the candidate first so the preview matches the size
>    it will land at: `node scripts/normalize-cover.mjs <path-to.svg>` (writes in
>    place; work on a scratchpad copy).
> 2. **Re-framing existing covers** — the same command works on anything under
>    `images/`. It needs `sharp` (`npm install` once if missing) since it measures
>    ink by rasterising, not by parsing paths.

**Ask this explicitly — placement (`surface[]`)**

Don't leave this to a default. Every entry lands in the full archive (`#/archive`);
the question is whether it *also* surfaces on a curated landing page. Ask the user
directly, in plain terms:

> Should this show **only in the archive**, or **also on a landing page**? If a
> landing page, which one — Work (Engineering / Product) or the Shop
> (Furniture / Editions)?

Map their answer to `surface[]` values (an entry can be on more than one):

| User intent | `surface` value |
| --- | --- |
| Archive only (default) | *omit / empty* |
| Work → Engineering (`#/work/engineering`) | `work/engineering` |
| Work → Product (`#/work/product`) | `work/product` |
| Shop → Furniture (`#/own`) | `own/furniture` |
| Shop → Editions (`#/own`) | `own/editions` |

Confirm the choice before moving on. It's applied after `add` in step 4 (the CLI
doesn't prompt for it), but the *decision* belongs here so the user is never left
guessing where their project will appear.

- Other advanced fields the CLI's `add` does **not** prompt for (handle in step 4):
  - `forSale` — `{ url, price?, note? }`. `url` must be an `https://` Stripe
    Payment Link (or other hosted checkout). Implies the Shop; pair it with an
    `own/*` surface if the user wants it on a landing page too.
  - `order` — integer for manual pinning (lower = earlier). Unpinned entries
    need no `order`: the site lists them newest-first by `date`, after any
    pinned ones.

The full schema and field rules live in `README.md` (the schema table, around
lines 104–122). Read it if you need to confirm a rule.

The `id` and `slug` are auto-generated by the CLI (next id like `003-MUS` for
the chosen module; slug derived from the title). Let it suggest them unless the
user wants specific values.

## 2. Shape the title, subtitle, and description

Before locking in the wording, help the user sharpen it — don't just take
dictation. Skim 2–3 existing entries in `data/projects.json` first to
calibrate the house voice:

- **Titles** are one or two words, in **CAPITAL LETTERS** (`SABLE`, `SANTAL`,
  `PHARE`) — a distinctive name for the thing, not a description and not a
  marketing tagline. Two-word names must still fit the 15-character cap.
- **Subtitles** are 2–5 word taglines that clarify the product's function or
  idea (`Cast-resin lighthouse`, `One-hand cast clock`) — this is where the
  reader learns what the thing *does*, since the title only names it. Not a
  restatement of the title.
- **Descriptions** are 2–4 tight, present-tense sentences naming specific
  mechanisms and materials rather than adjectives — how it works, not how
  impressive it is. A trailing `company` credit stays a separate field, not
  baked into the text.

**Length limits are hard — enforce them, don't just aim for them:**

| Field | Max length |
| --- | --- |
| `title` | 15 characters |
| `subtitle` | 30 characters |
| `description` | 400 characters |

Count the characters of the final text before locking it in (for the
description, count what actually gets stored — a `\n` line break is one
character). If the user's supplied wording is over the cap, don't quietly
truncate it: tighten the phrasing so it still reads well within the limit, and
confirm the trimmed version with them. These caps are why titles and subtitles
stay terse; treat anything longer as a draft to sharpen, not a value to accept.

For whatever the user gives you — even a rough draft or just a one-line idea
— offer 2–3 alternative phrasings in that voice, each with a one-line
rationale, for the title, subtitle, and description. This is advisory: let
the user pick one, mix pieces, edit further, or keep their original wording —
but every option you offer, and the final text they confirm, must be within
the length caps above. Don't move on until they've confirmed final text for
all three.

## Generate a cover when none is at hand

Only when the user has **no** cover image. This produces a real `.svg` file in the
scratchpad whose path you pass as `media.cover` in step 3 — SVGs skip AVIF
conversion and copy straight into `images/`, so a generated cover behaves exactly
like a hand-made one. Skip this section entirely if a cover was supplied.

**House style — match it, don't invent a new look.** Existing covers (see
`images/*.svg`) are minimal, monochrome **line-art** on a square canvas:

- `viewBox="0 0 512 512"` (square; the renderer scales it to the thumbnail).
- Ink strokes in `#26241f` (near-black), thin and even (`stroke-width` ~1.5–3),
  `fill:none` for line work, `stroke-linecap:round`, `stroke-linejoin:round`.
- Transparent background (no `<rect>` fill) so it sits on the site's paper tint.
- Restrained accent only if it earns its place: the site accent is `#2256d1`.
- No embedded raster, no external fonts (convert any text to paths or keep it to
  a single system-font `<text>` element), no scripts.

There are three ways to make one — you can **mix them**, and previews are always
part of the flow:

### A. Description-driven (the default, always available)

Author the SVG yourself from the title + description + module, as an abstract,
geometric, or line-art motif evoking what the thing *is* (a lens for a camera, a
joint for furniture, a waveform for music). This needs no dependencies and is the
reliable path — reach for it first.

### B. Photo-guided (optional, if the user has a photo)

If the user has a photo but wants a vector cover, use it two ways:

1. **As inspiration (preferred, no tools):** look at the photo, then hand-draw an
   SVG in the house style that captures its subject, composition, and 1–2 signature
   colors. This is a *stylized interpretation*, not a reproduction — say so.
2. **Actual tracing (heavier, results vary):** only if the user explicitly wants
   the photo vectorized. Trace it with `potrace` (silhouette / high-contrast
   subjects trace cleanly; busy photos don't):

   ```sh
   # install on demand; if it's unavailable, fall back to (1) and say why
   command -v potrace >/dev/null || sudo apt-get install -y potrace
   # potrace needs a bitmap; convert + threshold first (ImageMagick)
   magick photo.jpg -resize 512x512 -colorspace Gray -threshold 55% pbm:- \
     | potrace -s -o /tmp/claude-.../cover-trace.svg
   ```

   Then re-color the traced paths to `#26241f`, drop any background rect, and set
   the `viewBox` to `0 0 512 512`. Treat the trace as a starting layer you clean
   up by hand — raw potrace output rarely matches the house style on its own.

### C. Previews — always show options before committing

However you generate it, render **2–3 distinct candidates**, show them to the
user, and let them pick (or ask for a tweak) before anything lands in the entry:

1. Write each candidate to the scratchpad, e.g. `cover-a.svg`, `cover-b.svg`,
   `cover-c.svg`, then run `node scripts/normalize-cover.mjs <candidate>` on each
   so the preview is framed at the same size it will land at in the grid (see the
   size-equalization note above).
2. Send them with `SendUserFile` (`display: "render"`) so the user sees them
   inline, with a one-line note on what each explores (motif, tracing, accent).
3. On their pick, use that file's path as `media.cover` in step 3. If they want
   changes, iterate on that candidate and re-show before proceeding.

Never silently choose one and move on — the cover is the most visible field, so a
pick is required, exactly as with the wording in step 2.

## 3. Place media via the existing CLI

Drive `node scripts/projects.mjs add` by piping answers to its prompts. The
prompter accepts piped stdin, so feed one answer per line in this **exact
order** (a blank line accepts the shown default):

1. `module`
2. `id` — blank to accept the suggested next id
3. `title`
4. `subtitle` — blank for none
5. `slug` — blank to accept the slugified title
6. `date` — blank for none
7. `tags` — comma-separated, blank for none
8. `status` — blank = `published`
9. `company` — blank for none
10. `description` — single line; use `\n` for breaks
11. `media.cover` — path to copy into `images/`, or blank
12. `media.audio` — path, or blank
13. `media.waveIndex` — **only present if `media.audio` is non-blank** (0–9)
14. `media.gallery` — comma-separated paths to copy into `images/`, or blank

> Critical: include the `waveIndex` line **only** when audio is set. If there is
> no audio, prompt 12's blank answer is followed directly by the gallery line.

Feed the answers with `printf '%s\n' …` rather than a here-doc — one quoted
argument per prompt, `''` for a blank. This makes the field count explicit, so
trailing blanks can't be miscounted (an off-by-one shifts every later answer).

Example — music entry with subtitle, company, cover, audio, no gallery (14
answers, includes `waveIndex`):

```sh
printf '%s\n' \
  'music' \
  '' \
  'Kava Dub' \
  'Post-tropical dub' \
  '' \
  '2024-06' \
  'experimental' \
  '' \
  'Independent release' \
  'Free text. \n inserts a newline.' \
  '~/art/kava-cover.png' \
  'sounds/005-MUS.mp3' \
  '7' \
  '' \
  | node scripts/projects.mjs add
```

Example — no subtitle/company/media (11 answers, **no** `waveIndex` line):

```sh
printf '%s\n' \
  'design' '' 'Some Title' '' '' '2025' 'tag-a,tag-b' '' '' \
  'A description.' '' '' '' \
  | node scripts/projects.mjs add
```

`%s` prints each argument literally, so a `\n` inside the description stays a
backslash-n for the script to convert — it is not expanded by `printf`.

What `add` does for you: suggests the next id, slugifies the title, **copies and
AVIF-converts** cover/gallery raster images into `images/` (renamed after the
id — `images/<id>.avif`, `images/<id>-1.avif`, …), **equalizes the size of an
SVG cover** so it matches the rest of the grid (see the size-equalization note in
step 1), and appends the entry to `data/projects.json`.

**Audio is special:** `add` only records the audio *path* — it does **not** copy
the file. You also need the id up front to name the audio file. The simplest
reliable flow when there's audio:

1. Determine the id — either ask the user, or compute the next one (the suggested
   id shown by `add` is `NNN-<MOD>`, a zero-padded global sequence; the module
   suffixes are `DSG`/`FUR`/`ENG`/`MUS`/`ART`).
2. Copy the audio file to `sounds/<id>.<ext>`.
3. Run `add` and pass the **explicit id** (prompt 2, not blank), the
   `sounds/<id>.<ext>` path as `media.audio`, and a `waveIndex` (0–9).

Validation checks that the referenced audio file exists on disk, so the copy
must happen before `validate`.

If a media operation reports a missing module (`sharp` for image conversion,
`adm-zip` for the zip importer), tell the user to run `npm install` once, then
retry.

## 4. Apply fields `add` doesn't support

If the user gave `surface`, `forSale`, or `order`, edit them in after `add`:

1. `Read` `data/projects.json`.
2. Find the just-appended entry (last in the array; confirm by `id`).
3. `Edit` it to add the keys, honoring the validator:
   - `forSale.url` must start with `https://`; `price`/`note` are strings.
   - every `surface` value must be in the allowed set above.
   - **Never** add `forSale` or `surface` to a `locked` entry (newly added
     entries are `draft`/`published`, so this is only a guardrail).

## 5. Validate

```sh
node scripts/projects.mjs validate
```

This checks the schema, unique ids/slugs, and that every referenced media file
exists on disk. If it reports issues, fix them and re-run until it prints `ok`.

`validate` does **not** check the length caps — those are the skill's
responsibility. Before committing, re-confirm the new entry's `title`
(≤ 15 chars), `subtitle` (≤ 30 chars), and `description` (≤ 400 chars) are
within the limits from step 2; trim and re-validate if any is over.

## 6. Commit to a branch, push, and open a PR

Once `validate` prints `ok`, ship the change as a pull request the user can
review and merge from the GitHub app. **Never push straight to `main`** — always
go through a branch + PR.

1. Create a fresh branch named after the entry, e.g.:

   ```sh
   git checkout -b add-<id>      # e.g. add-005-mus (lower-case the id)
   ```

2. Stage only this upload's files and commit:

   ```sh
   git add data/projects.json images/ sounds/
   git commit -m "Add <id> — <title>"
   ```

   Sanity-check `git status` first; if unrelated files are dirty, stage paths
   explicitly instead of whole directories.

3. Push the branch:

   ```sh
   git push -u origin add-<id>
   ```

4. Open a pull request against the repository's default branch (`main`) with the
   GitHub tools (`mcp__github__create_pull_request`). Title: `Add <id> — <title>`.
   In the body, summarize the entry (module, status, for-sale/surface if set) and
   list the media files added.

5. Report to the user:
   - the new entry's `id` and title, and which files landed under
     `images/` / `sounds/`,
   - the **PR URL**, noting they can review the diff and merge it from the GitHub
     mobile app,
   - that **merging into `main` publishes it live** (Hostinger auto-deploys) —
     there is no separate staging preview on Hostinger; to eyeball it first,
     review the diff in the PR or run the site locally
     (`python3 -m http.server 8000`).

Stop after opening the PR. Do **not** merge it yourself — leave that to the user.
