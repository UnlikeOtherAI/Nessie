// Renders the always-up-to-date interactive HTML screenshot catalogue from catalogue-data.json.
// Zero external dependencies; opens cleanly via file:// or any static server.

function escapeJsonForScript(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

const CSS = `
:root{--bg:#f8fafc;--surface:#ffffff;--surface-2:#f1f5f9;--border:#e2e8f0;--ink:#0f172a;--muted:#475569;--subtle:#64748b;--accent:#1d4ed8;--accent-soft:#dbeafe;--ok:#15803d;--ok-bg:#dcfce7;--warn:#b45309;--warn-bg:#fef3c7;--danger:#b91c1c;--danger-bg:#fee2e2;--radius:12px;--shadow:0 1px 3px rgba(15,23,42,.08)}
@media (prefers-color-scheme:dark){:root:not([data-ui="light"]){--bg:#0b1120;--surface:#111827;--surface-2:#1e293b;--border:#334155;--ink:#f8fafc;--muted:#cbd5e1;--subtle:#94a3b8;--accent:#60a5fa;--accent-soft:#1e3a5f;--ok:#4ade80;--ok-bg:#14532d;--warn:#fbbf24;--warn-bg:#451a03;--danger:#f87171;--danger-bg:#450a0a}}
:root[data-ui="dark"]{--bg:#0b1120;--surface:#111827;--surface-2:#1e293b;--border:#334155;--ink:#f8fafc;--muted:#cbd5e1;--subtle:#94a3b8;--accent:#60a5fa;--accent-soft:#1e3a5f;--ok:#4ade80;--ok-bg:#14532d;--warn:#fbbf24;--warn-bg:#451a03;--danger:#f87171;--danger-bg:#450a0a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.wrap{max-width:1440px;margin:0 auto;padding:24px 24px 64px}
header{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;justify-content:space-between;padding-bottom:18px;border-bottom:1px solid var(--border)}
header h1{margin:0 0 4px;font-size:24px;letter-spacing:-.02em}
header p{margin:0;color:var(--muted);max-width:72ch}
.stats{display:flex;flex-wrap:wrap;gap:10px}
.stat{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:8px 12px;min-width:110px}
.stat b{display:block;font-size:18px;line-height:1.2}
.stat span{font-size:11px;color:var(--subtle);text-transform:uppercase;letter-spacing:.04em}
.toolbar{position:sticky;top:0;z-index:10;background:var(--bg);padding:12px 0;border-bottom:1px solid var(--border);display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.tabs{display:flex;gap:4px;background:var(--surface-2);padding:4px;border-radius:10px;border:1px solid var(--border)}
.tab,.btn{border:1px solid transparent;background:transparent;color:var(--muted);padding:6px 12px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer}
.tab.active{background:var(--surface);color:var(--ink);border-color:var(--border);box-shadow:var(--shadow)}
.controls{display:flex;flex-wrap:wrap;gap:8px;margin-left:auto;align-items:center}
select,input[type="search"]{background:var(--surface);color:var(--ink);border:1px solid var(--border);border-radius:8px;padding:6px 10px;font:inherit}
input[type="search"]{min-width:220px}
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap}
.pill.approved{background:var(--ok-bg);color:var(--ok)}
.pill.proposed{background:var(--warn-bg);color:var(--warn)}
.pill.stale{background:var(--danger-bg);color:var(--danger)}
.pill.neutral{background:var(--surface-2);color:var(--muted);border:1px solid var(--border)}
.pill.accent{background:var(--accent-soft);color:var(--accent)}
.grid{display:grid;grid-template-columns:340px minmax(0,1fr);gap:20px;margin-top:18px;align-items:start}
@media (max-width:960px){.grid{grid-template-columns:1fr}}
.list{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;max-height:760px;overflow-y:auto;position:sticky;top:76px}
@media (max-width:960px){.list{position:static;max-height:360px}}
.list-item{width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid var(--border);padding:10px 12px;cursor:pointer;color:var(--ink);display:block}
.list-item:hover{background:var(--surface-2)}
.list-item.active{background:var(--accent-soft)}
.list-item .row-top{display:flex;justify-content:space-between;gap:8px;align-items:center}
.list-item .name{font-weight:650;font-size:13px}
.list-item .meta{font-size:12px;color:var(--subtle);margin-top:2px;display:flex;gap:8px;flex-wrap:wrap}
.detail,.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:18px;box-shadow:var(--shadow)}
.detail h2{margin:0 0 6px;font-size:20px}
.detail .lead{margin:0 0 14px;color:var(--muted)}
.meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:14px 0}
.meta-box{background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:10px 12px;min-width:0;overflow-wrap:anywhere}
.meta-box label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--subtle);margin-bottom:4px}
.shot-section{margin-top:18px}
.shot-section h3{margin:0 0 10px;font-size:15px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.shot-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.shot-grid.solo{grid-template-columns:minmax(0,560px)}
@media (max-width:700px){.shot-grid{grid-template-columns:1fr}}
.shot-card{border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--surface-2);display:flex;flex-direction:column}
.shot-head{padding:8px 10px;font-size:12px;font-weight:600;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:8px;background:var(--surface)}
.shot-frame{max-height:620px;overflow:auto;cursor:zoom-in;background:var(--surface-2)}
.shot-frame img{display:block;width:100%;height:auto}
.shot-missing{padding:28px 16px;text-align:center;color:var(--subtle);font-size:12px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip-btn{border:1px solid var(--border);background:var(--surface-2);color:var(--ink);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
.chip-btn:hover{border-color:var(--accent);color:var(--accent)}
.usage-list,.commit-list{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:6px}
.usage-list li,.commit-list li{background:var(--surface-2);border:1px solid var(--border);border-radius:8px;padding:7px 10px;font-size:12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.flows-grid{display:grid;gap:20px;margin-top:18px}
.flow-bullets{margin:8px 0 12px 18px;padding:0;color:var(--muted)}
.flow-bullets li{margin:4px 0}
.changes-table{width:100%;border-collapse:collapse;margin-top:14px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}
.changes-table th,.changes-table td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:top;font-size:13px}
.changes-table th{background:var(--surface-2);font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--subtle)}
.lightbox{position:fixed;inset:0;background:rgba(2,6,23,.88);display:none;flex-direction:column;align-items:center;justify-content:center;z-index:50;padding:24px}
.lightbox.open{display:flex}
.lightbox-bar{color:#f8fafc;width:100%;max-width:1200px;display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:12px}
.lightbox-body{max-width:1200px;max-height:85%;overflow:auto;border-radius:10px;border:1px solid #334155;background:#0f172a}
.lightbox-body img{display:block;max-width:100%;height:auto}
.empty{padding:36px;text-align:center;color:var(--subtle)}
`;

const SCRIPT = `
const DATA = JSON.parse(document.getElementById('catalogue-data').textContent);
const state = {
  tab: 'components',
  search: '',
  family: 'all',
  status: 'all',
  formFactor: 'both',
  theme: 'light',
  platform: 'both',
  selectedComponent: DATA.components[0]?.id ?? null,
};

const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pageById = new Map(DATA.pages.map((p) => [p.id, p]));
const compById = new Map(DATA.components.map((c) => [c.id, c]));

function activePlatforms() {
  return state.platform === 'both' ? ['ios', 'compose'] : [state.platform];
}
function activeFormFactors() {
  return state.formFactor === 'both' ? ['phone', 'tablet'] : [state.formFactor];
}
function platformLabel(p) {
  return p === 'ios' ? 'iOS · SwiftUI' : p === 'compose' ? 'Android · Compose' : 'Android · React Native';
}

function renderShotGrid(pageId) {
  const shots = DATA.screenshots?.[pageId] ?? {};
  const cards = [];
  for (const ff of activeFormFactors()) {
    for (const plat of activePlatforms()) {
      const src = shots?.[plat]?.[ff]?.[state.theme] ?? null;
      const label = platformLabel(plat) + ' · ' + (ff === 'phone' ? 'Phone' : 'Tablet') + ' · ' + (state.theme === 'dark' ? 'Dark' : 'Light');
      cards.push(
        '<div class="shot-card">' +
          '<div class="shot-head"><span>' + esc(label) + '</span><span>' + esc(pageId) + '</span></div>' +
          (src
            ? '<div class="shot-frame" data-zoom-src="' + esc(src) + '" data-zoom-title="' + esc(label + ' — ' + pageId) + '">' +
                '<img loading="lazy" src="' + esc(src) + '" alt="' + esc(label + ' ' + pageId) + '">' +
              '</div>'
            : '<div class="shot-missing">No ' + esc(label) + ' screenshot captured yet.<br>Run <code>pnpm mobile-ui:catalogue</code> after capturing snapshots.</div>') +
        '</div>'
      );
    }
  }
  return '<div class="shot-grid' + (cards.length === 1 ? ' solo' : '') + '">' + cards.join('') + '</div>';
}

function renderComponentDetail(c) {
  if (!c) return '<div class="detail empty">Select a component to inspect its screenshots, uses and change history.</div>';
  const fresh = !c.capturedSourceHash || c.capturedSourceHash === c.sourceHash;
  const pagesToShow = [...new Set([...c.galleryPages, ...c.examples])];
  const usageRows = [];
  for (const [label, list] of [['iOS SwiftUI', c.usedIn.swift], ['Android Compose', c.usedIn.compose], ['Android React Native', c.usedIn.reactNative]]) {
    for (const file of list) {
      usageRows.push('<li><code>' + esc(file) + '</code><span class="pill neutral">' + esc(label) + '</span></li>');
    }
  }
  const historyRows = [];
  for (const rev of (c.changeLog ?? [])) {
    historyRows.push(
      '<li><div><b>' + esc(rev.event) + '</b> · <code>' + esc(rev.sourceHash) + '</code>' +
      (rev.note ? ' — ' + esc(rev.note) : '') + '</div><span class="pill neutral">' + esc(rev.date) + '</span></li>'
    );
  }
  for (const commit of (c.recentCommits ?? [])) {
    historyRows.push(
      '<li><div><code>' + esc(commit.hash) + '</code> ' + esc(commit.subject) +
      ' <span style="color:var(--subtle)">(' + esc(commit.author) + ')</span></div>' +
      '<div>' + commit.platforms.map((p) => '<span class="pill accent">' + esc(p) + '</span>').join(' ') +
      ' <span class="pill neutral">' + esc(commit.date) + '</span></div></li>'
    );
  }

  return '<div class="detail">' +
    '<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
      '<div><h2>' + esc(c.swift) + '</h2><p class="lead">' + esc(c.use) + '</p></div>' +
      '<div class="chips">' +
        '<span class="pill ' + esc(c.status) + '">' + esc(c.status) + '</span>' +
        '<span class="pill neutral">' + esc(c.family) + '</span>' +
        (fresh ? '<span class="pill approved">Hash tracked: ' + esc(c.sourceHash) + '</span>' : '<span class="pill stale">Changed since capture</span>') +
      '</div>' +
    '</div>' +
    (c.note ? '<p style="margin:0 0 12px;color:var(--subtle);font-size:13px"><b>Note:</b> ' + esc(c.note) + '</p>' : '') +
    '<div class="meta-grid">' +
      '<div class="meta-box"><label>iOS · SwiftUI</label><code>' + esc(c.swift) + '</code><div style="color:var(--subtle);font-size:11px;margin-top:4px">' + esc(c.sources.swift.join(', ') || '—') + '</div></div>' +
      '<div class="meta-box"><label>Android · Jetpack Compose</label><code>' + esc(c.compose) + '</code><div style="color:var(--subtle);font-size:11px;margin-top:4px">' + esc(c.sources.compose.join(', ') || '—') + '</div></div>' +
      '<div class="meta-box"><label>Android · React Native</label><code>' + esc(c.reactNative) + '</code><div style="color:var(--subtle);font-size:11px;margin-top:4px">' + esc(c.sources.reactNative.join(', ') || '—') + '</div></div>' +
    '</div>' +
    (pagesToShow.length === 0
      ? '<div class="shot-section"><p class="lead">Foundation modifier/provider without a standalone picture.</p></div>'
      : pagesToShow.map((pid) => {
          const p = pageById.get(pid);
          return '<div class="shot-section"><h3>' + esc(p ? p.title : pid) +
            ' <span class="pill neutral">' + esc(p?.kind === 'example' ? 'Complex example' : 'Component specimen') + '</span>' +
            (p?.summary ? ' <span style="font-weight:400;color:var(--subtle);font-size:13px">' + esc(p.summary) + '</span>' : '') +
            '</h3>' + renderShotGrid(pid) + '</div>';
        }).join('')) +
    '<div class="shot-section"><h3>Production uses in Nessie (' + usageRows.length + ')</h3>' +
      (usageRows.length
        ? '<ul class="usage-list">' + usageRows.join('') + '</ul>'
        : '<p style="color:var(--subtle);margin:4px 0">Not yet adopted in production native screens — see gallery examples above.</p>') +
    '</div>' +
    '<div class="shot-section"><h3>Tracked change history</h3>' +
      (historyRows.length ? '<ul class="commit-list">' + historyRows.join('') + '</ul>' : '<p style="color:var(--subtle)">No recorded changes yet.</p>') +
    '</div>' +
  '</div>';
}

function filteredComponents() {
  const q = state.search.trim().toLowerCase();
  return DATA.components.filter((c) => {
    if (state.family !== 'all' && c.family !== state.family) return false;
    if (state.status === 'proposed' && c.status !== 'proposed') return false;
    if (state.status === 'approved' && c.status !== 'approved') return false;
    if (state.status === 'used' && c.usageCount === 0) return false;
    if (!q) return true;
    return [c.swift, c.compose, c.reactNative, c.family, c.use, ...c.usedIn.swift, ...c.usedIn.compose, ...c.usedIn.reactNative]
      .join(' ').toLowerCase().includes(q);
  });
}

function renderComponentsTab() {
  const list = filteredComponents();
  if (!list.some((c) => c.id === state.selectedComponent)) {
    state.selectedComponent = list[0]?.id ?? null;
  }
  const listHtml = list.length === 0
    ? '<div class="empty">No components match your filter.</div>'
    : list.map((c) =>
        '<button type="button" class="list-item' + (c.id === state.selectedComponent ? ' active' : '') + '" data-comp="' + esc(c.id) + '">' +
          '<div class="row-top"><span class="name">' + esc(c.swift) + '</span><span class="pill ' + esc(c.status) + '">' + esc(c.status) + '</span></div>' +
          '<div class="meta"><span>' + esc(c.family) + '</span><span>' + c.usageCount + ' prod uses</span><span>' + c.examples.length + ' examples</span></div>' +
        '</button>'
      ).join('');
  return '<div class="grid"><aside class="list">' + listHtml + '</aside><section>' + renderComponentDetail(compById.get(state.selectedComponent)) + '</section></div>';
}

function renderFlowsTab() {
  const q = state.search.trim().toLowerCase();
  const examples = DATA.pages.filter((p) => p.kind === 'example' && (!q || JSON.stringify(p).toLowerCase().includes(q)));
  if (examples.length === 0) return '<div class="card empty" style="margin-top:18px">No complex flows match your filter.</div>';
  return '<div class="flows-grid">' + examples.map((p) => {
    const docs = p.docs ?? {};
    return '<article class="card">' +
      '<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
        '<div>' +
          '<span class="pill accent">' + esc(docs.category ?? 'Example screen') + '</span>' +
          '<h2 style="margin:6px 0 4px">' + esc(docs.headline ?? p.title) + '</h2>' +
          '<p style="margin:0;color:var(--muted);max-width:84ch">' + esc(docs.usage ?? p.summary) + '</p>' +
        '</div>' +
        '<code>' + esc(p.id) + '</code>' +
      '</div>' +
      (docs.interactions?.length ? '<ul class="flow-bullets">' + docs.interactions.map((i) => '<li>' + esc(i) + '</li>').join('') + '</ul>' : '') +
      (docs.responsive ? '<p style="margin:0 0 12px;font-size:13px;color:var(--subtle)"><b>Phone & tablet layout:</b> ' + esc(docs.responsive) + '</p>' : '') +
      '<div class="chips">' + p.components.map((id) => '<button type="button" class="chip-btn" data-jump="' + esc(id) + '">' + esc(id) + '</button>').join('') + '</div>' +
      '<div class="shot-section">' + renderShotGrid(p.id) + '</div>' +
    '</article>';
  }).join('') + '</div>';
}

function renderChangesTab() {
  const rows = [...DATA.components].sort((a, b) => {
    const da = a.recentCommits?.[0]?.date ?? '';
    const db = b.recentCommits?.[0]?.date ?? '';
    return da < db ? 1 : da > db ? -1 : a.swift.localeCompare(b.swift);
  });
  return '<div class="card" style="margin-top:18px">' +
    '<h2 style="margin:0 0 6px">Component change log & developer approval queue</h2>' +
    '<p style="margin:0;color:var(--muted)">Every component source hash and commit is tracked here. Run <code>pnpm mobile-ui:catalogue</code> after any component change; <code>pnpm lint:mobile-ui</code> rejects uncatalogued edits.</p>' +
    '<table class="changes-table"><thead><tr><th>Component</th><th>Status</th><th>Source hash</th><th>Latest change</th><th>Production uses</th></tr></thead><tbody>' +
    rows.map((c) => {
      const latest = c.recentCommits?.[0];
      return '<tr>' +
        '<td><button type="button" class="chip-btn" data-jump="' + esc(c.id) + '">' + esc(c.swift) + '</button><div style="font-size:11px;color:var(--subtle);margin-top:3px">' + esc(c.family) + '</div></td>' +
        '<td><span class="pill ' + esc(c.status) + '">' + esc(c.status) + '</span></td>' +
        '<td><code>' + esc(c.sourceHash) + '</code></td>' +
        '<td>' + (latest ? '<code>' + esc(latest.hash) + '</code> ' + esc(latest.subject) + '<div style="font-size:11px;color:var(--subtle)">' + esc(latest.date + ' · ' + latest.author) + '</div>' : '—') + '</td>' +
        '<td>' + c.usageCount + '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table></div>';
}

function render() {
  document.querySelectorAll('.tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === state.tab));
  const root = el('content');
  if (state.tab === 'components') root.innerHTML = renderComponentsTab();
  else if (state.tab === 'flows') root.innerHTML = renderFlowsTab();
  else root.innerHTML = renderChangesTab();
}

document.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-tab]');
  if (tab) { state.tab = tab.dataset.tab; render(); return; }
  const comp = event.target.closest('[data-comp]');
  if (comp) { state.selectedComponent = comp.dataset.comp; render(); return; }
  const jump = event.target.closest('[data-jump]');
  if (jump) { state.tab = 'components'; state.selectedComponent = jump.dataset.jump; state.family = 'all'; state.status = 'all'; state.search = ''; el('search').value = ''; el('family').value = 'all'; el('status').value = 'all'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const zoom = event.target.closest('[data-zoom-src]');
  if (zoom) {
    el('lb-img').src = zoom.dataset.zoomSrc;
    el('lb-title').textContent = zoom.dataset.zoomTitle;
    el('lightbox').classList.add('open');
    return;
  }
  if (event.target.id === 'lb-close' || event.target.id === 'lightbox') {
    el('lightbox').classList.remove('open');
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') el('lightbox').classList.remove('open');
});

el('search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
el('family').addEventListener('change', (e) => { state.family = e.target.value; render(); });
el('status').addEventListener('change', (e) => { state.status = e.target.value; render(); });
el('formFactor').addEventListener('change', (e) => { state.formFactor = e.target.value; render(); });
el('theme').addEventListener('change', (e) => { state.theme = e.target.value; render(); });
el('platform').addEventListener('change', (e) => { state.platform = e.target.value; render(); });
el('ui-theme').addEventListener('click', () => {
  const cur = document.documentElement.dataset.ui;
  document.documentElement.dataset.ui = cur === 'dark' ? 'light' : 'dark';
});
render();
`;

export function renderCatalogueHtml(data) {
  const approved = data.components.filter((c) => c.status === 'approved').length;
  const proposed = data.components.length - approved;
  const exampleCount = data.pages.filter((p) => p.kind === 'example').length;
  const familyOptions = data.families.map((f) => `<option value="${f.id}">${f.label}</option>`).join('');
  const shotCount = Object.values(data.screenshots ?? {}).reduce((sum, byPlatform) => {
    for (const byFactor of Object.values(byPlatform)) {
      for (const byTheme of Object.values(byFactor)) sum += Object.keys(byTheme).length;
    }
    return sum;
  }, 0);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nessie Mobile UI · Always-Up-To-Date Component & Screenshot Catalogue</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Nessie Mobile UI · Screenshot &amp; Component Catalogue</h1>
      <p>Always-up-to-date reference for every component, complex flow (chat, chat actions, overlays, forms, lists), phone &amp; tablet layout, production usage, and tracked change history across iOS (SwiftUI) and Android (Jetpack Compose &amp; React Native).</p>
    </div>
    <div class="stats">
      <div class="stat"><b>${data.components.length}</b><span>Components</span></div>
      <div class="stat"><b>${approved} / ${proposed}</b><span>Approved / Proposed</span></div>
      <div class="stat"><b>${exampleCount}</b><span>Complex Flows</span></div>
      <div class="stat"><b>${shotCount}</b><span>Screenshots</span></div>
      <div class="stat"><b>${data.iconCount}</b><span>Shared Icons</span></div>
    </div>
  </header>
  <div class="toolbar">
    <div class="tabs" role="tablist">
      <button type="button" class="tab active" data-tab="components">Components (${data.components.length})</button>
      <button type="button" class="tab" data-tab="flows">Complex Flows &amp; Uses (${exampleCount})</button>
      <button type="button" class="tab" data-tab="changes">Change Log &amp; Review</button>
    </div>
    <div class="controls">
      <input type="search" id="search" placeholder="Search component, use, screen…" aria-label="Search components">
      <select id="family" aria-label="Filter by family"><option value="all">All families</option>${familyOptions}</select>
      <select id="status" aria-label="Filter by status">
        <option value="all">All statuses</option>
        <option value="proposed">Proposed</option>
        <option value="approved">Approved</option>
        <option value="used">Used in production</option>
      </select>
      <select id="formFactor" aria-label="Form factor">
        <option value="both">Phone + Tablet</option>
        <option value="phone">Phone only</option>
        <option value="tablet">Tablet only</option>
      </select>
      <select id="platform" aria-label="Platform">
        <option value="both">iOS + Android</option>
        <option value="ios">iOS SwiftUI</option>
        <option value="compose">Android Compose</option>
      </select>
      <select id="theme" aria-label="Screenshot theme">
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
      <button type="button" class="btn" id="ui-theme" title="Toggle page theme">Theme</button>
    </div>
  </div>
  <main id="content"></main>
</div>
<div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="Screenshot preview">
  <div class="lightbox-bar">
    <strong id="lb-title"></strong>
    <button type="button" class="btn" id="lb-close" style="color:#f8fafc;border-color:#475569">Close (Esc)</button>
  </div>
  <div class="lightbox-body"><img id="lb-img" alt=""></div>
</div>
<script id="catalogue-data" type="application/json">${escapeJsonForScript(data)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
