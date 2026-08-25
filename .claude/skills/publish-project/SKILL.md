---
name: publish-project
description: >-
  Take a whole zuccarelli.xyz entry off the live site while keeping its full
  record on file, or put a hidden entry back — unpublish / publish. Use whenever
  the user wants to retire, hide, pull, or take a project off the web without
  deleting it ("take 007 off the web", "unpublish this", "hide it from the site
  but keep the record", "stop showing this one"), or to reverse that ("put it
  back", "republish", "make it live again"). For hiding only *parts* of an entry
  (cover, photos, client) behind access codes, use access-codes instead.
allowed-tools: Bash(node *) Bash(git *) Read Edit mcp__github__create_pull_request
---

# Publish / unpublish a zuccarelli.xyz entry

**Unpublishing** flips an entry's `status` to `draft`. The entry stays in
`data/projects.json` in full — the record is kept — but `publishedProjects()` in
`scripts/render.js` drops any `draft` entry, so it disappears from every public
surface: the homepage lattice, the archive grid, the work feed, and the shop.
**Publishing** flips it back to `status: "published"`.

This is the reversible "take it off the web but keep it on file" switch. Unlike a
lock it involves **no encryption and no secrecy** — the record is plainly there
in the repo for the user; it's just not rendered on the site.

## Pick the right mechanism first

| The user wants | Use |
| --- | --- |
| The whole entry gone from the site, record kept, reversible | **unpublish** — this skill |
| The entry visible but *parts* of it hidden behind codes | **access-codes** skill |
| The entry gone from the shipped data entirely, encrypted | full lock — `node scripts/projects.mjs lock <id>` |
| The entry gone for good | `node scripts/projects.mjs delete <id>` |

If the user says "hide" loosely, ask whether they mean the *whole* entry (this
skill) or just some fields (access-codes). "Keep the record but don't show it"
is this skill.

## Before touching anything

Check the working tree is clean (`git status`) so the change ships alone; if it's
dirty, sort that out first. Identify the entry id (e.g. `007-ART`) — if the user
names it loosely ("007", "the Curtain Wall one"), confirm the id against
`data/projects.json` before acting.

## Read the current state

To see what's already off the web, list the drafts:

```sh
node -e "const p=require('./data/projects.json');for(const e of p)if((e.status||'published')==='draft')console.log(e.id, JSON.stringify(e.title||''))"
```

## Flip it

```sh
node scripts/projects.mjs unpublish <id>     # take it off the web (status → draft)
node scripts/projects.mjs publish   <id>     # put it back (status → published)
```

Notes:
- A fully **locked** entry has no plaintext status to flip — the command refuses
  it and tells the user to `unlock <id>` first.
- A **partially locked** entry (hidden fields behind codes) can be unpublished
  normally; only its plaintext `status` changes, the `private` block is untouched.
- Re-running in the same state is a no-op — the command says so and changes
  nothing.

A `draft` entry is also unreachable by direct deep-link (`#/archive/p/<id>`);
`openOverlayById` in `scripts/render.js` refuses to open a non-published entry, so
"off the web" really means off.

## Validate

```sh
node scripts/projects.mjs validate     # must print: ok
```

Run it after every change; fix and re-run until it says `ok`.

## Ship it as a PR

Never push to `main` — Hostinger auto-deploys it. Branch and open a PR the user
can review and merge from the GitHub app.

```sh
git checkout -b unpublish-<id>            # or publish-<id>; lower-case the id
git add data/projects.json
git commit -m "Unpublish <id> — <title>"  # or "Publish <id> — <title>"
git push -u origin unpublish-<id>
```

Sanity-check `git status --short` first — only `data/projects.json` should be
staged. Then open the PR against `main` with `mcp__github__create_pull_request`.
In the body, say which entry moved and in which direction (published ↔ draft), and
that the record is preserved in the data either way.

Then tell the user:
- which entry moved and its new state (off the web / back on the site),
- that the full record is kept in `data/projects.json` regardless,
- the **PR URL**, noting they merge it from the GitHub mobile app,
- that **merging into `main` makes it take effect live** (Hostinger auto-deploys),
- that it's reversible — `publish <id>` puts it back (or `unpublish <id>` again).

Stop after opening the PR. Do **not** merge it yourself — leave that to the user.
