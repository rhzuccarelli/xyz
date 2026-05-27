// Direction A — working prototype
// Full-page editorial landing with:
//   - Hover / keyboard preview pane
//   - Click → detail drawer (slides in from the right)
//   - `/` to focus quick filter, ↑/↓ or j/k to traverse, Enter to open, Esc to close
//   - Live "issue" date in masthead, pulsing NOW dot

const { useState, useEffect, useRef, useMemo } = React;

function formatIssue(d = new Date()) {
  const y = String(d.getFullYear()).slice(2);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

// Striped SVG cover placeholder — hue per project, mono caption underneath.
function CoverPlaceholder({ project, large }) {
  const hue = project?.coverHue ?? 215;
  const bg = `oklch(0.94 0.012 ${hue})`;
  const stripe = `oklch(0.78 0.05 ${hue})`;
  const pid = `pat-${project?.id ?? "x"}`;
  return (
    <figure className={"cover" + (large ? " cover-lg" : "")}>
      <svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <pattern id={pid} width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="18" height="18" fill={bg} />
            <line x1="0" y1="0" x2="0" y2="18" stroke={stripe} strokeWidth="6" />
          </pattern>
        </defs>
        <rect width="200" height="200" fill={`url(#${pid})`} />
      </svg>
      <figcaption className="cover-cap">
        <span className="cover-cap-id">{project?.id}</span>
        <span className="cover-cap-mod">// cover placeholder · {project?.module}</span>
      </figcaption>
    </figure>
  );
}

function PreviewPane({ project }) {
  if (!project) {
    return (
      <aside className="preview">
        <div className="preview-empty">no selection</div>
      </aside>
    );
  }
  return (
    <aside className="preview">
      <div className="preview-cover-wrap">
        <CoverPlaceholder project={project} large />
      </div>
      <div className="preview-meta">
        <div className="preview-id">{project.id}</div>
        <div className="preview-title">{project.title}</div>
        <div className="preview-sub">
          <span>{project.date}</span>
          <span className="preview-sep">·</span>
          <span>{project.module}</span>
        </div>
        <p className="preview-desc">{project.desc}</p>
        {project.price && (
          <div className="preview-buy">
            <span className="preview-price">{project.price}</span>
            <span className="preview-buy-hint">↵ to open</span>
          </div>
        )}
      </div>
    </aside>
  );
}

function DetailDrawer({ project, onClose }) {
  // Lock scroll while drawer is open
  useEffect(() => {
    if (!project) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [project]);

  return (
    <div className={"drawer-shell" + (project ? " is-open" : "")} aria-hidden={!project}>
      <button className="drawer-scrim" onClick={onClose} aria-label="Close" tabIndex={-1} />
      <div className="drawer" role="dialog" aria-modal="true">
        {project && (
          <>
            <header className="drawer-head">
              <div className="drawer-crumbs">
                <a href="#" onClick={(e) => { e.preventDefault(); onClose(); }}>home</a>
                <span> / </span>
                <span className="drawer-crumbs-id">{project.id}</span>
              </div>
              <button className="drawer-close" onClick={onClose} aria-label="Close">
                <span>esc</span>
                <span className="drawer-x">×</span>
              </button>
            </header>
            <div className="drawer-body">
              <div className="drawer-media">
                <CoverPlaceholder project={project} large />
                <div className="drawer-media-nav">
                  <button>←</button>
                  <span>01 / 06</span>
                  <button>→</button>
                </div>
              </div>
              <div className="drawer-text">
                <div className="drawer-eyebrow">
                  <span>{project.module}</span>
                  <span className="drawer-sep">·</span>
                  <span>{project.date}</span>
                  {project.status === "in-progress" && <span className="drawer-now-pill">NOW</span>}
                </div>
                <h2 className="drawer-title">{project.title}</h2>
                <p className="drawer-desc">{project.desc}</p>
                <ul className="drawer-tags">
                  {project.tags.map(t => <li key={t}>#{t}</li>)}
                </ul>
                {project.price && (
                  <div className="drawer-buy">
                    <button className="drawer-buy-btn">
                      BUY <span className="drawer-buy-price">{project.price}</span>
                    </button>
                    <p className="drawer-buy-note">ships within two weeks · stripe checkout</p>
                  </div>
                )}
              </div>
            </div>
            <footer className="drawer-foot">
              <a href="#" className="drawer-nav-link drawer-nav-prev">← prev · {project.num > 13 ? "PHO-010" : "—"}</a>
              <a href="#" className="drawer-nav-link drawer-nav-next">next · {project.num < 24 ? "ENG-009" : "—"} →</a>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

function LandingProto({ accent, displayFont, monoFont }) {
  const projects = window.XYZ_PROJECTS;
  const copy = window.XYZ_COPY;

  const [hoverId, setHoverId]   = useState(projects[0].id);
  const [focusId, setFocusId]   = useState(null);
  const [openId, setOpenId]     = useState(null);
  const [filter, setFilter]     = useState("");
  const [issueDate, setIssue]   = useState(formatIssue());
  const filterRef = useRef(null);
  const rowsRef   = useRef({});

  // Live clock — refresh once a minute so the issue date stays current.
  useEffect(() => {
    const t = setInterval(() => setIssue(formatIssue()), 30 * 1000);
    return () => clearInterval(t);
  }, []);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(p =>
      p.title.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      p.module.includes(q) ||
      p.tags.some(t => t.toLowerCase().includes(q))
    );
  }, [filter, projects]);

  const previewId = openId || focusId || hoverId;
  const preview   = projects.find(p => p.id === previewId) || projects[0];
  const openProj  = openId ? projects.find(p => p.id === openId) : null;

  // Keyboard
  useEffect(() => {
    function onKey(e) {
      const inFilter = document.activeElement === filterRef.current;
      if (openId && e.key === "Escape") { setOpenId(null); return; }
      if (openId) return;
      if (inFilter) {
        if (e.key === "Escape") { filterRef.current.blur(); setFilter(""); }
        return;
      }
      if (e.key === "/") { e.preventDefault(); filterRef.current?.focus(); return; }
      if (e.key === "Escape") { setFocusId(null); return; }
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        if (!visible.length) return;
        const idx = focusId ? visible.findIndex(p => p.id === focusId) : -1;
        const next = visible[Math.min(idx + 1, visible.length - 1)] || visible[0];
        setFocusId(next.id);
        rowsRef.current[next.id]?.scrollIntoView({ block: "nearest" });
      }
      if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        if (!visible.length) return;
        const idx = focusId ? visible.findIndex(p => p.id === focusId) : visible.length;
        const next = visible[Math.max(idx - 1, 0)] || visible[0];
        setFocusId(next.id);
        rowsRef.current[next.id]?.scrollIntoView({ block: "nearest" });
      }
      if (e.key === "Enter" && focusId) {
        e.preventDefault();
        setOpenId(focusId);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusId, openId, visible]);

  return (
    <div
      className="proto-root"
      style={{
        '--a-accent':  accent,
        '--a-display': displayFont,
        '--a-mono':    monoFont,
      }}
    >
      <aside className="a-sidebar">
        <div className="a-brand">ZUCCARELLI.XYZ</div>
        <nav className="a-nav">
          <div className="a-nav-group">
            <a href="#" className="a-nav-top a-nav-current">HOME</a>
          </div>
          <div className="a-nav-group">
            <div className="a-nav-top">WORK</div>
            <ul>
              <li><a href="#">Engineering</a></li>
              <li><a href="#">Product</a></li>
            </ul>
          </div>
          <div className="a-nav-group">
            <div className="a-nav-top">OWN</div>
            <ul>
              <li><a href="#">Furniture</a></li>
              <li><a href="#">Editions</a></li>
            </ul>
          </div>
          <div className="a-nav-group">
            <div className="a-nav-top">ARCHIVE</div>
            <ul>
              <li><a href="#">XY-</a></li>
              <li><a href="#">-YZ</a></li>
            </ul>
          </div>
          <div className="a-nav-group">
            <div className="a-nav-top a-nav-muted">About</div>
          </div>
        </nav>
        <div className="a-side-block">
          <div className="a-note">OP · HOME</div>
          <div className="a-note a-note-mute">Twelve most recent. Hover an entry to preview.</div>
        </div>
        <div className="a-side-block">
          <div className="a-note a-note-mute">Shortcuts</div>
          <div className="a-shortcuts">
            <span className="a-kbd">/</span><span>filter</span>
            <span className="a-kbd">↑↓</span><span>traverse</span>
            <span className="a-kbd">↵</span><span>open</span>
            <span className="a-kbd">esc</span><span>close</span>
          </div>
        </div>
        <div className="a-side-block a-side-foot">
          <div className="a-note a-note-mute">© zuccarelli 2026</div>
        </div>
      </aside>

      <main className="a-main">
        <header className="a-masthead">
          <div className="a-mast-row">
            <div className="a-mast-left">
              <h1 className="a-name">Riccardo Zuccarelli</h1>
              <p className="a-tagline">{copy.manifesto}</p>
            </div>
            <div className="a-mast-right">
              <div className="a-meta-pair"><span className="a-meta-k">issue</span><span className="a-meta-v">{issueDate}</span></div>
              <div className="a-meta-pair"><span className="a-meta-k">located</span><span className="a-meta-v">{copy.located}</span></div>
              <div className="a-meta-pair"><span className="a-meta-k">contact</span><span className="a-meta-v">{copy.contact}</span></div>
            </div>
          </div>
          <div className="a-now">
            <span className="a-now-dot" aria-hidden="true" />
            <span className="a-now-tag">NOW</span>
            <span className="a-now-text">{copy.now}</span>
          </div>
        </header>

        {/* Filter bar */}
        <div className="a-filter-row">
          <span className="a-filter-prompt">/</span>
          <input
            ref={filterRef}
            className="a-filter-input"
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setFocusId(null); }}
            placeholder="filter — title, id, module or tag"
            spellCheck={false}
          />
          <span className="a-filter-count">
            {visible.length === projects.length
              ? `${projects.length} entries`
              : `${visible.length} of ${projects.length}`}
          </span>
          {filter && (
            <button className="a-filter-clear" onClick={() => setFilter("")}>clear</button>
          )}
        </div>

        <section className="a-index">
          <div className="a-index-head">
            <span className="a-h a-h-num">№</span>
            <span className="a-h a-h-id">ID</span>
            <span className="a-h a-h-title">TITLE</span>
            <span className="a-h a-h-date">DATE</span>
            <span className="a-h a-h-mod">MODULE</span>
            <span className="a-h a-h-tags">TAGS</span>
          </div>
          <div className="a-rows">
            {visible.length === 0 && (
              <div className="a-empty">no entries match — <button onClick={() => setFilter("")}>clear filter</button></div>
            )}
            {visible.map((p, i) => {
              const isFocus = focusId === p.id;
              const isLead = i === 0 && !filter;
              return (
                <a
                  key={p.id}
                  ref={(el) => { rowsRef.current[p.id] = el; }}
                  className={
                    "a-row" +
                    (isLead ? " a-row-lead" : "") +
                    (isFocus ? " a-row-focus" : "") +
                    (p.status === "in-progress" ? " a-row-now" : "")
                  }
                  href="#"
                  onMouseEnter={() => setHoverId(p.id)}
                  onFocus={() => setHoverId(p.id)}
                  onClick={(e) => { e.preventDefault(); setOpenId(p.id); }}
                >
                  <span className="a-c a-c-num">{String(p.num).padStart(2, "0")}</span>
                  <span className="a-c a-c-id">{p.id}</span>
                  <span className="a-c a-c-title">
                    {p.title}
                    {p.status === "in-progress" && <span className="a-row-now-tag">NOW</span>}
                    {p.price && <span className="a-row-price">{p.price}</span>}
                  </span>
                  <span className="a-c a-c-date">{p.date}</span>
                  <span className="a-c a-c-mod">{p.module}</span>
                  <span className="a-c a-c-tags">{p.tags.join(", ")}</span>
                </a>
              );
            })}
          </div>
          <div className="a-foot">
            <a href="#" className="a-foot-link">→ full archive (84 entries)</a>
            <span className="a-foot-sep">·</span>
            <a href="#" className="a-foot-link">grid view</a>
            <span className="a-foot-sep">·</span>
            <a href="#" className="a-foot-link a-foot-buy">for sale ({projects.filter(p => p.price).length})</a>
          </div>
        </section>
      </main>

      <PreviewPane project={preview} />

      <DetailDrawer project={openProj} onClose={() => setOpenId(null)} />
    </div>
  );
}

window.LandingProto = LandingProto;
