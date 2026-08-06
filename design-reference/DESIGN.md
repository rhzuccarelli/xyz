# XYZ 2 — Landing redesign

Reference package for porting the new homepage into the **`rhzuccarelli/xyz`** repo. The prototype here is React/JSX for iteration speed; the target repo is vanilla HTML/CSS/JS — so this is a translation, not a drop-in.

> Open `prototype.html` in a browser to see the working design. Source lives in `landing-proto.jsx`, `styles.css`, `data.js`.

## What changed

The homepage at `#/` no longer shows three doors (Work · Own · Archive). Instead, **the most recent 12 entries from the archive are the landing surface**, presented as an editorial table-of-contents. The doors collapse into the sidebar nav that already exists; "doing things" reads first.

See `screenshots/01-landing.png`, `02-drawer.png`, `03-filter.png`.

## Design intent

- **Faithful refinement** of the existing site — same hairlines, same right-aligned mono sidebar, same warm-neutral paper, same numbered-row index vocabulary. Sharpened, not replaced.
- **Editorial publication** voice: masthead at top with name, manifesto, dated/located meta. List below reads like a journal index.
- **Two-voice typography**: a Univers-adjacent grotesque (Hanken Grotesk) for display + body, JetBrains Mono retained for IDs / timestamps / metadata / shortcuts.
- **New accent**: signal cobalt `#2256d1` replaces amber. Same chroma ballpark, hue flipped cold.

## Design tokens (CSS variables)

```css
:root {
  --color-primary:   #1a1a1a;
  --color-text-mute: #666;
  --color-text-faint:#999;
  --color-line:      #cbcbcb;
  --color-line-soft: #e4e2dd;
  --color-paper:     #f3f1ec;   /* slightly warmer than the old #f3f3f3 */
  --color-paper-tint:#ecebe5;
  --color-hover:     rgba(0,0,0,0.04);
  --color-accent:    #2256d1;   /* signal cobalt — was #e9b872 amber */

  --hairline:        0.5px solid var(--color-line);
  --hairline-strong: 0.5px solid var(--color-primary);
  --rule-thick:      1px solid var(--color-primary);

  --font-display: "Hanken Grotesk", system-ui, sans-serif;
  --font-mono:    "JetBrains Mono", ui-monospace, monospace;
}
```

Font import (head of `index.html`):

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Hanken+Grotesk:wght@300;400;500;600;700&display=swap" />
```

## Layout

A three-column grid for the homepage route only:

```
┌────────┬──────────────────────────────┬──────────────┐
│sidebar │ main column                  │ preview pane │
│ 180px  │ masthead                     │ sticky       │
│        │ NOW line                     │ cover        │
│        │ filter row                   │ +meta        │
│        │ numbered index (12 rows)     │ +desc        │
│        │ footer (full archive link)   │              │
└────────┴──────────────────────────────┴──────────────┘
```

- **Sidebar** — existing markup mostly works. Add HOME as current, add a `Shortcuts` block listing `/`, `↑↓`, `↵`, `esc`.
- **Masthead** — large name (`.a-name`, 44px Hanken weight 500, -0.02em), one-line manifesto, meta pairs on the right (issue date / located / contact). Bottom rule = `--rule-thick` (1px). Live issue date updates from `new Date()`.
- **NOW line** — accent dot (pulsing ring), small `NOW` tag (boxed in accent), one-line summary of currently-shaping work.
- **Filter row** — `/` prompt in accent, transparent input, count on right, clear button when filter is non-empty. Mono font.
- **Index table** — 6-column grid: `№ · ID · Title · Date · Module · Tags`. First non-filtered row is "lead" (larger title, accent num). Rows in-progress get an inline `NOW` chip; for-sale rows get a dark price chip. Hairline divider per row.
- **Preview pane** — sticky 320px on the right. Shows striped placeholder cover + ID (accent) + title + sub (date · module) + clamped description + price/hint footer.
- **Drawer** — slide-in from right, ~70vw wide, two-column inside (media + text). Backdrop scrim with light blur. `Esc`, scrim click, or close button dismisses.

## Interactions

| Trigger | Action |
|---|---|
| Hover row | Preview pane updates to that entry |
| `↑` / `↓` (or `j` / `k`) | Move focus through filtered rows; preview tracks; row gets a 2px accent rail |
| `Enter` on focused row | Open drawer |
| Click row | Open drawer |
| `/` | Focus filter input |
| Type in filter | Filter list by title / id / module / tag (case-insensitive substring) |
| `Esc` in filter | Clear + blur |
| `Esc` elsewhere | Close drawer (if open) else clear focus |
| Click scrim or close button | Close drawer |

Cover image: striped diagonal SVG pattern, hue per entry via `coverHue` field in `projects.json` (0–360). Mono caption below: `<id> // cover placeholder · <module>`. Replace with real `media.cover` when present.

## Sample data shape

The existing schema (see repo README) already covers most of this. New optional field:

```json
{ "coverHue": 215 }
```

For the manifesto / NOW / contact lines, extend `data/sections.json` with a `home` block:

```json
"home": {
  "name": "Riccardo Zuccarelli",
  "manifesto": "Designs, builds and ships objects, software and sound. Below — the twelve most recent.",
  "now": "Currently shaping a stacking stool, auditing the lockbox crypto, and remixing an old track.",
  "located": "Lisbon · UTC+0",
  "contact": "rh@zuccarelli.xyz"
}
```

## Files to touch in the repo

| Repo file | Change |
|---|---|
| `index.html` | Replace `<section id="home">…</section>` markup. Add the Hanken Grotesk link to `<head>`. Keep the rest. |
| `style.css` | Add tokens above, plus all `.a-*`, `.preview-*`, `.drawer-*`, `.cover-*` rules from `styles.css` (the PROTOTYPE block). Update `--color-accent` to `#2256d1`. Update `--color-muted` to `#f3f1ec`. |
| `scripts/render.js` | Rewrite `renderHome()` (or whatever the `#/` route renderer is) to populate the new markup from `projects.json`: sort by date desc, take 12, render rows, wire hover/click. Add keyboard handler scoped to the `#home` view. |
| `data/sections.json` | Add the `home` block above. |
| `data/projects.json` | Optional: add `coverHue` per entry. |

## Mapping JSX → vanilla DOM

The prototype's React state maps cleanly to plain DOM + event listeners:

- `hoverId` / `focusId` → store on a closure variable, call a `renderPreview(project)` function that swaps inner HTML of `.preview`.
- `openId` → call `openDrawer(project)` / `closeDrawer()` that toggles a class on `.drawer-shell` and rerenders its inner content.
- `filter` → on `input` event, recompute filtered list, rerender `.a-rows` (small enough — 12 rows — to be a full innerHTML swap).
- Keyboard handler → single `window.addEventListener("keydown", …)`, mounted/unmounted with the route.

Don't introduce React. Don't introduce a build step.

## Prompt to give Claude Code

> Read all the files in `design-reference/`. The repo is at `/`. Port the new homepage design described in `design-reference/DESIGN.md` into the vanilla JS / CSS / HTML codebase. Specifically:
>
> 1. Update `style.css` tokens (accent → `#2256d1`, paper → `#f3f1ec`) and add all new rules from `design-reference/styles.css` (the section under "PROTOTYPE — direction A wired up" plus the supporting prototype rules). Add the Hanken Grotesk Google Fonts import.
> 2. Replace the `<section id="home">` markup in `index.html` with the structure described in `DESIGN.md` (sidebar already exists; add masthead, filter row, index, preview pane, drawer dialog).
> 3. Rewrite the homepage renderer in `scripts/render.js`. Pull recent 12 from `projects.json`, render the index, and bind all the interactions listed in `DESIGN.md` (hover, click, keyboard `/` `↑↓` `Enter` `Esc`).
> 4. Add `home` block to `data/sections.json` matching the shape in `DESIGN.md`.
> 5. Keep zero build step, no framework, no dependencies. Plain functions, plain DOM.
>
> The screenshots in `design-reference/screenshots/` show the target visual. `landing-proto.jsx` is the React reference — translate, don't copy verbatim. `styles.css` rules can be used directly. `data.js` shows the sample shape.
>
> Validate `node scripts/projects.mjs validate` still passes when done.

## Notes & caveats

- The prototype's `Tweaks` panel (accent + type pairing) is iteration scaffolding — don't port it. Pick a final accent + type pairing and bake it in.
- The drawer copies the visual approach of your existing `#/p/<id>` detail route but as a slide-in. If you'd rather keep the existing full-page detail behavior, swap the click handler to `location.hash = '#/p/' + project.id` and skip the drawer entirely.
- The pulsing NOW dot uses CSS `@keyframes`; already protected by your `prefers-reduced-motion` block.
- All borders are `0.5px` to match existing convention. On non-retina displays Firefox renders them at 1px — that's fine.
