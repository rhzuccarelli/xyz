---
name: access-codes
description: >-
  Hide individual fields of a zuccarelli.xyz entry (cover, photos, client,
  description) behind revocable access codes, and manage who holds them —
  hide / grant / revoke / reveal / codes. Use this whenever the user wants to
  make part of a project private, share a project with a specific client or
  studio, take someone's access away, rotate or reissue a code, ask who can
  see what, or put a hidden entry back to normal — including when they phrase
  it loosely ("keep this one under wraps", "only show this to the client",
  "cut off their access", "make the photos private but leave it listed").
allowed-tools: Bash(node *) Bash(git *) Read Edit mcp__github__create_pull_request
---

# Manage access codes on zuccarelli.xyz

A **partial lock** hides chosen fields of an entry — cover, gallery, company,
description — while the entry keeps appearing in the archive. It can be opened
by several independent access codes, and any one of them can be retired without
disturbing the others.

Everything here drives the existing CLI in `scripts/projects.mjs`. Don't
reimplement the crypto or hand-edit the `private` block in `data/projects.json`;
the block is a set of interlocking ciphertexts and key wraps, and editing it by
hand will either corrupt it or silently produce a lock that doesn't lock.

## Pick the right mechanism first

| The user wants | Use |
| --- | --- |
| The entry visible but parts of it hidden | **partial lock** — this skill |
| The entry to not exist publicly at all | full lock — `node scripts/projects.mjs lock <id>` |
| The whole entry off the web, record kept, no secrecy | **publish-project** skill — `node scripts/projects.mjs unpublish <id>` |
| Not published yet, no secrecy needed | `status: "draft"` — no encryption |

A full lock removes the entry from the site entirely and has one permanent
passphrase with no revocation. If the user wants revocation or per-person
access, they want a partial lock even if they said the word "lock".

## Before touching anything

Two facts to make sure the user has heard, because both are irreversible:

- **`hide` deletes the plaintext images from disk.** They only exist encrypted
  afterwards.
- **Lose every code for an entry and the hidden fields and their photos are
  gone.** Nothing can recover them — not you, not the user.

So: never run `hide` until the user has somewhere to put the code. Ask where
they'll keep it (password manager, notes app) if they haven't said.

One real safety net worth knowing: until you commit, a mistaken `hide` is
undoable, because the plaintext files are still in git.

```sh
git checkout -- data/projects.json images/ && rm -rf images/private
```

That only works if the working tree was clean beforehand — so check
`git status` before you start, and if it's dirty, sort that out first.

## Read the current state

```sh
node scripts/projects.mjs codes          # every entry with hidden fields
node scripts/projects.mjs codes <id>     # just one
```

This lists which fields each entry hides and which labels can open it. It never
shows a code itself — codes are not stored anywhere, only the wrapped keys are.
Start here for any "who has access to what" question.

## Driving the CLI

Every command is interactive. Pipe answers with `printf '%s\n'` — one quoted
argument per prompt, `''` for a blank — so the count of answers is explicit
and can't silently shift.

**The one that bites:** the "confirm access code" prompt only appears when you
typed a code. Leave the code blank to have one generated and there is **no**
confirm line. Get this wrong and every later answer lands on the wrong prompt.

### Fields you can hide

`title`, `subtitle`, `date`, `tags`, `company`, `description`, `media.cover`,
`media.gallery`, `media.audio` — whichever of those the entry actually has.
`id`, `module` and `status` always stay visible; they're what keeps the entry
present in the archive.

Answer the selection prompt with **field names** (`media.cover,description`),
not the printed numbers. The numbering depends on which fields that particular
entry has, so a name is unambiguous and a wrong number would hide the wrong
field and delete the wrong image. `all` is also accepted.

### `hide <id>` — 3 or 4 answers

```sh
# generated code (preferred) — 3 answers, NO confirm line
printf '%s\n' \
  'media.cover,media.gallery' \
  'acme' \
  '' \
  | node scripts/projects.mjs hide 003-ENG
```

```sh
# user-supplied code — 4 answers, WITH confirm line
printf '%s\n' \
  'description,company' \
  'acme' \
  'their-chosen-code' \
  'their-chosen-code' \
  | node scripts/projects.mjs hide 003-ENG
```

Prompts in order: fields → label → code → confirm (only if code non-blank).

The label is how the user will refer to this code later, so make it a person or
organisation (`acme`, `jane`, `mercedes`), not something generic. Revoking is
by label.

### `grant <id[,id...]>` — 4 or 5 answers

Adds a second, independent code. Requires a code that already works — you have
to hold access to hand it out.

```sh
printf '%s\n' \
  'existing-working-code' \
  'jane' \
  '' \
  | node scripts/projects.mjs grant 003-ENG,005-ENG
```

Prompts: existing code → new label → new code → confirm (only if non-blank).

Passing several ids gives one code the whole set — that's how a "code that
opens the client's three projects" is built. It also keeps unlocking fast,
since a label shares one salt across entries.

### `revoke <id[,id...]> <label>`

```sh
# drop the code, leave the content key alone — 2 answers
printf '%s\n' 'yes' 'n' | node scripts/projects.mjs revoke 003-ENG acme
```

Prompts: `yes` to confirm → rotate y/n.

Answering `n` stops future visitors but **anyone who already downloaded the
site can still decrypt their copy with the old code.** Rotating re-encrypts
everything so those copies die — but it also means every *remaining* code has
to be reissued, so it asks for a new code per surviving label:

```sh
# rotate: yes → y → a still-working code → one code per surviving label
printf '%s\n' 'yes' 'y' 'still-working-code' '' \
  | node scripts/projects.mjs revoke 003-ENG acme
```

Help the user choose rather than picking for them. Rotate when the split was
unfriendly or the code may have leaked; don't rotate for routine tidying where
reissuing everyone else's code is the bigger cost. Whichever happens, the
command prints which it did — relay that, and relay any newly generated codes.

The CLI refuses to revoke the last remaining code, since that would lock the
user out of their own entry permanently.

### `reveal <id>` — 1 answer

The inverse of `hide`: restores the plaintext fields and decrypts the images
back to where they came from.

```sh
printf '%s\n' 'a-working-code' | node scripts/projects.mjs reveal 003-ENG
```

Use this when the user wants to edit a hidden entry — reveal, edit
`data/projects.json` normally, then `hide` again. A `hide` → `reveal` round
trip is byte-identical, so this is safe to do freely.

## Handling the codes themselves

A code is the only thing protecting the encrypted bytes, which ship to every
visitor. Treat it like a password:

- **Prefer generated codes** — leave the code prompt blank. The CLI produces 16
  base32 characters (80 bits). A code the user invents on the spot is usually
  weaker, and having them type it into chat puts it somewhere it doesn't need
  to be. If they insist on their own, the CLI enforces a 10-character minimum.
- **Surface a generated code to the user once, clearly**, and say where it came
  from and that it isn't stored anywhere. They cannot get it back later.
- **Never write a code into the repo** — not in a commit message, branch name,
  PR title or body, README, or any file. The whole scheme collapses if the code
  lands in git next to the ciphertext it opens.

To share access, the user can send the code out of band, or send a link that
carries it: `https://zuccarelli.xyz/#/archive/p/003-ENG?k=<code>`. The code is
stripped from the address bar on arrival, but it still sits in whatever they
sent the link through — mention that if they ask for a link.

## Validate

```sh
node scripts/projects.mjs validate
```

Run after every change. It catches the failure that matters most: a field
listed as hidden but still sitting in plaintext, which would look locked on the
site while shipping the value to everyone. Also catches an empty key ring, a
missing `.enc` file, and malformed key slots. Fix and re-run until it says `ok`.

Then confirm the plaintext is really gone — a quick sanity check the validator
can't do for you, since it doesn't know what the text used to say:

```sh
grep -c "<a distinctive phrase from the hidden text>" data/projects.json   # expect 0
```

## Ship it as a PR

Never push to `main` — Hostinger auto-deploys it. Branch and open a PR the user
can review from the GitHub app.

```sh
git checkout -b lock-<id>                       # e.g. lock-003-eng
git add -A data/projects.json images/
git commit -m "Hide <fields> on <id> behind an access code"
git push -u origin lock-<id>
```

`hide` both deletes plaintext images and adds `.enc` files, so check the commit
carries all three kinds of change before pushing — deletions (`D`), additions
(`A`), and the edit to `data/projects.json`:

```sh
git status --short
```

If the deletions aren't staged, the originals would ship alongside the
encrypted copies and the lock would be decorative.

Open the PR with `mcp__github__create_pull_request` against `main`. In the body,
describe which fields are hidden and which labels can open them — **never the
codes**.

Then tell the user: what's hidden, which labels hold access, the PR URL, and
that merging publishes it live.

## Deeper detail

`README.md` has the full picture under "Hiding parts of an entry" — the
envelope scheme, why revocation is forward-only without rotation, and the
honest security model. Read it if the user asks how any of this actually works,
or pushes back on a limitation.
