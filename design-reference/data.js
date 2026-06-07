// Sample archive entries — matches the schema in the repo's README.
// Used by both landing directions so they show the same content.
// `desc` is shown in the detail drawer; `coverHue` tints the placeholder cover.
window.XYZ_PROJECTS = [
  { num: 24, id: "024-ENG", title: "Lockbox passphrase audit",      date: "2026-05", module: "engineering", tags: ["crypto", "review"],         status: "in-progress", coverHue: 215,
    desc: "Re-deriving keys with PBKDF2-SHA-256 at 600k iterations (up from 200k). Adding a short-form passphrase warning for entries that can be brute-forced in under a year on commodity hardware." },
  { num: 23, id: "023-FUR", title: "Stacking stool · ash",          date: "2026-04", module: "furniture",   tags: ["edition of 12"],            status: "shipping",    price: "€340", coverHue: 32,
    desc: "Solid ash, dovetailed top, lap joints. Stacks four high. Twelve numbered pieces; the first six ship through May." },
  { num: 22, id: "022-MUS", title: "Kava (post tropical) — remix",  date: "2026-04", module: "music",       tags: ["experimental"],             status: "shipping",    price: "€12", coverHue: 282,
    desc: "Original on tape, processed through a granular delay and a re-amped Juno-60 patch. Three variants on the digital release; the vinyl pulls the A-side mix." },
  { num: 21, id: "021-DSG", title: "XYZ 2 — landing refresh",       date: "2026-03", module: "design",      tags: ["self"],                     status: "in-progress", coverHue: 215,
    desc: "Folding the archive into the landing so the most recent work is the first thing visible. Faithful to the existing vocabulary; sharper rhythm and a colder accent." },
  { num: 20, id: "020-ENG", title: "Static archive — hash router",  date: "2026-02", module: "engineering", tags: ["js", "shipped"],            status: "shipped", coverHue: 200,
    desc: "Vanilla hash router, six routes, no build step. Locked entries decrypt in-browser with WebCrypto. Ships as 1.4MB of static files." },
  { num: 19, id: "019-ART", title: "Tagus, dusk",                   date: "2026-01", module: "art",         tags: ["lisbon", "35mm"],           status: "shipped", coverHue: 12,
    desc: "Six frames shot on Portra 400 from the Cais do Sodré pier, January. Print run of 25 at 30×40cm; one held back, the rest sold." },
  { num: 18, id: "018-ART", title: "Plotter studies · weave grid",  date: "2025-12", module: "art",         tags: ["axidraw", "pen"],           status: "shipped", coverHue: 195,
    desc: "Forty AxiDraw plots of a parametric weave, varying density and stroke width. Indigo ink on cotton rag, 21×21cm. Twelve selected for the edition." },
  { num: 17, id: "017-FUR", title: "Cantilever shelf · oak",        date: "2025-11", module: "furniture",   tags: ["commission"],               status: "shipped",     price: "€680", coverHue: 40,
    desc: "Single bracket, no visible fixings — the shelf is the structure. Commissioned for a studio in Marvila; one further pair available." },
  { num: 16, id: "016-ENG", title: "Webcrypto unlock flow",         date: "2025-10", module: "engineering", tags: ["aes-gcm"],                  status: "shipped", coverHue: 220,
    desc: "AES-GCM 256 with per-entry salt and IV. Unlock state lives in sessionStorage so a reload keeps the entry visible; a new tab starts locked again." },
  { num: 15, id: "015-MUS", title: "Loop bank · vol. 02",           date: "2025-09", module: "music",       tags: ["sample pack"],              status: "shipped",     price: "€18", coverHue: 295,
    desc: "Forty-eight 16-bar loops at 72–138 BPM. Royalty-free for personal and commercial use; attribution appreciated, not required." },
  { num: 14, id: "014-DSG", title: "Section copy — sections.json",  date: "2025-08", module: "design",      tags: ["copy", "ia"],               status: "shipped", coverHue: 60,
    desc: "Moved every piece of site-level copy (homepage, Work, Own) into a single JSON file. Editing tone now means editing one document; renderer hot-loads it." },
  { num: 13, id: "013-ART", title: "Studio — north window",         date: "2025-07", module: "art",         tags: ["medium format"],            status: "archived", coverHue: 200,
    desc: "Mamiya RB67, Ektar 100, single afternoon. Eight frames of the north window in the new studio, before the desk arrived." },
];

// Manifesto / now-line copy used by both directions.
window.XYZ_COPY = {
  name: "Zuccarelli",
  domain: "zuccarelli.xyz",
  manifesto: "Designs, builds and ships objects, software and sound. Below — the twelve most recent.",
  now: "Currently shaping a stacking stool, auditing the lockbox crypto, and remixing an old track.",
  contact: "rh@zuccarelli.xyz",
  located: "Lisbon · UTC+0",
};
