// Renders the always-up-to-date interactive HTML screenshot catalogue from catalogue-data.json.
// Zero external dependencies; opens cleanly via file:// or any static server.

import { CATALOGUE_CSS } from './catalogue-styles.mjs';

function escapeJsonForScript(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
}

const SCRIPT = `
const DATA = JSON.parse(document.getElementById('catalogue-data').textContent);
const state = {
  tab: 'components',
  search: '',
  family: 'all',
  status: 'all',
  formFactor: 'both',
  theme: 'light',
  platform: 'native',
  selectedComponent: DATA.components[0]?.id ?? null,
};
let lastZoomTrigger = null;

const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pageById = new Map(DATA.pages.map((p) => [p.id, p]));
const compById = new Map(DATA.components.map((c) => [c.id, c]));

function activePlatforms() {
  if (state.platform === 'native') return ['ios', 'compose'];
  if (state.platform === 'all') return ['ios', 'compose', 'rn'];
  return [state.platform];
}
function activeFormFactors() {
  return state.formFactor === 'both' ? ['phone', 'tablet'] : [state.formFactor];
}
function platformLabel(p) {
  return p === 'ios' ? 'iOS · SwiftUI' : p === 'compose' ? 'Android · Compose' : 'Android · React Native';
}

function shotRecord(pageId, plat, ff, theme) {
  const raw = DATA.screenshots?.[pageId]?.[plat]?.[ff]?.[theme];
  if (!raw) return null;
  return typeof raw === 'string' ? { path: raw, capturedVisualHash: 'unverified-legacy', capturedAt: 'unknown' } : raw;
}

function isShotCurrent(rec, plat) {
  return Boolean(rec && rec.capturedVisualHash && rec.capturedVisualHash === DATA.rendererVisualHashes?.[plat]);
}

function componentCaptureSummary(c) {
  const pages = [...new Set([...c.galleryPages, ...c.examples])];
  let total = 0, current = 0, stale = 0, missing = 0;
  for (const pid of pages) {
    for (const plat of ['ios', 'compose']) {
      for (const ff of ['phone', 'tablet']) {
        for (const theme of ['light', 'dark']) {
          total += 1;
          const rec = shotRecord(pid, plat, ff, theme);
          if (!rec) missing += 1;
          else if (isShotCurrent(rec, plat)) current += 1;
          else stale += 1;
        }
      }
    }
  }
  return { total, current, stale, missing };
}

function renderShotGrid(pageId) {
  const plats = activePlatforms();
  const cards = [];
  for (const ff of activeFormFactors()) {
    for (const plat of plats) {
      const rec = shotRecord(pageId, plat, ff, state.theme);
      const current = isShotCurrent(rec, plat);
      const label = platformLabel(plat) + ' · ' + (ff === 'phone' ? 'Phone' : 'Tablet') + ' · ' + (state.theme === 'dark' ? 'Dark' : 'Light');
      const badge = !rec
        ? '<span class="pill neutral">Missing</span>'
        : current
          ? '<span class="pill approved">Current · ' + esc(rec.capturedAt) + '</span>'
          : '<span class="pill stale" title="Captured hash ' + esc(rec.capturedVisualHash) + ' != current ' + esc(DATA.rendererVisualHashes?.[plat]) + '">Stale capture</span>';
      cards.push(
        '<div class="shot-card">' +
          '<div class="shot-head"><span>' + esc(label) + '</span>' + badge + '</div>' +
          (rec
            ? '<button type="button" class="shot-frame" data-zoom-src="' + esc(rec.path) + '" data-zoom-title="' + esc(label + ' — ' + pageId) + '" aria-label="Zoom ' + esc(label + ' ' + pageId) + '">' +
                '<img loading="lazy" src="' + esc(rec.path) + '" alt="' + esc(label + ' ' + pageId) + '">' +
              '</button>'
            : '<div class="shot-missing">No ' + esc(label) + ' screenshot captured yet.<br>Capture snapshots and run <code>pnpm mobile-ui:catalogue</code>.</div>') +
        '</div>'
      );
    }
  }
  const cls = cards.length === 1 ? 'shot-grid solo' : plats.length === 3 ? 'shot-grid triple' : 'shot-grid';
  return '<div class="' + cls + '">' + cards.join('') + '</div>';
}

function renderComponentDetail(c) {
  if (!c) return '<div class="detail empty">Select a component to inspect its screenshots, uses and change history.</div>';
  const cov = componentCaptureSummary(c);
  const covBadge = cov.total === 0
    ? '<span class="pill neutral">Non-visual modifier</span>'
    : cov.current === cov.total
      ? '<span class="pill approved">All ' + esc(cov.total) + ' native captures current</span>'
      : '<span class="pill stale">' + esc(cov.current) + '/' + esc(cov.total) + ' current · ' + esc(cov.stale) + ' stale · ' + esc(cov.missing) + ' missing</span>';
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
      '<li><div><b>' + esc(rev.event) + '</b> · <code>' + esc(rev.visualHash ?? rev.sourceHash) + '</code>' +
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
        covBadge +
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
    '<div class="shot-section"><h3>Production file references in Nessie (' + esc(usageRows.length) + ')</h3>' +
      (usageRows.length
        ? '<ul class="usage-list">' + usageRows.join('') + '</ul>'
        : '<p style="color:var(--subtle);margin:4px 0">No production native file references yet — see gallery examples above.</p>') +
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
          '<div class="meta"><span>' + esc(c.family) + '</span><span>' + esc(c.usageCount) + ' file refs</span><span>' + esc(c.examples.length) + ' examples</span></div>' +
        '</button>'
      ).join('');
  return '<div class="grid"><aside class="list" id="comp-list">' + listHtml + '</aside><section id="comp-detail">' + renderComponentDetail(compById.get(state.selectedComponent)) + '</section></div>';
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
      (docs.responsive ? '<p style="margin:0 0 12px;font-size:13px;color:var(--subtle)"><b>Phone &amp; tablet layout:</b> ' + esc(docs.responsive) + '</p>' : '') +
      '<div class="chips">' + p.components.map((id) => '<button type="button" class="chip-btn" data-jump="' + esc(id) + '">' + esc(id) + '</button>').join('') + '</div>' +
      '<div class="shot-section">' + renderShotGrid(p.id) + '</div>' +
    '</article>';
  }).join('') + '</div>';
}

function renderChangesTab() {
  const latestDate = (c) => {
    const revDate = c.changeLog?.[0]?.date ?? '';
    const gitDate = c.recentCommits?.[0]?.date ?? '';
    return revDate >= gitDate ? revDate : gitDate;
  };
  const rows = [...DATA.components].sort((a, b) => {
    const da = latestDate(a);
    const db = latestDate(b);
    return da < db ? 1 : da > db ? -1 : a.swift.localeCompare(b.swift);
  });
  return '<div class="card" style="margin-top:18px">' +
    '<h2 style="margin:0 0 6px">Component change log &amp; developer approval queue</h2>' +
    '<p style="margin:0;color:var(--muted)">Every component visual fingerprint, capture freshness and commit history is tracked here. Run <code>pnpm mobile-ui:catalogue</code> after any component change; <code>pnpm lint:mobile-ui</code> rejects uncatalogued edits.</p>' +
    '<div class="table-wrap"><table class="changes-table"><thead><tr><th>Component</th><th>Status</th><th>Capture freshness</th><th>Visual hash</th><th>Latest change</th><th>File refs</th></tr></thead><tbody>' +
    rows.map((c) => {
      const latestRev = c.changeLog?.[0];
      const latestGit = c.recentCommits?.[0];
      const cov = componentCaptureSummary(c);
      const freshCell = cov.total === 0
        ? '<span class="pill neutral">Non-visual</span>'
        : cov.current === cov.total
          ? '<span class="pill approved">' + esc(cov.current) + '/' + esc(cov.total) + ' current</span>'
          : '<span class="pill stale">' + esc(cov.current) + '/' + esc(cov.total) + ' current</span>';
      return '<tr>' +
        '<td><button type="button" class="chip-btn" data-jump="' + esc(c.id) + '">' + esc(c.swift) + '</button><div style="font-size:11px;color:var(--subtle);margin-top:3px">' + esc(c.family) + '</div></td>' +
        '<td><span class="pill ' + esc(c.status) + '">' + esc(c.status) + '</span></td>' +
        '<td>' + freshCell + '</td>' +
        '<td><code>' + esc(c.visualHash ?? c.sourceHash) + '</code></td>' +
        '<td>' +
          (latestRev ? '<div><b>' + esc(latestRev.event) + '</b> (' + esc(latestRev.date) + ')</div>' : '') +
          (latestGit ? '<div style="font-size:11px;color:var(--subtle)"><code>' + esc(latestGit.hash) + '</code> ' + esc(latestGit.subject) + '</div>' : '') +
        '</td>' +
        '<td>' + esc(c.usageCount) + '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table></div></div>';
}

function updateToolbarVisibility() {
  const onComponents = state.tab === 'components';
  const onChanges = state.tab === 'changes';
  el('family').hidden = !onComponents;
  el('status').hidden = !onComponents;
  el('search').hidden = onChanges;
  el('formFactor').hidden = onChanges;
  el('platform').hidden = onChanges;
  el('theme').hidden = onChanges;
}

function render() {
  document.querySelectorAll('.tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === state.tab));
  updateToolbarVisibility();
  const root = el('content');
  if (state.tab === 'components') root.innerHTML = renderComponentsTab();
  else if (state.tab === 'flows') root.innerHTML = renderFlowsTab();
  else root.innerHTML = renderChangesTab();
}

function selectComponentInPlace(id) {
  state.selectedComponent = id;
  const list = el('comp-list');
  const detail = el('comp-detail');
  if (list && detail) {
    list.querySelectorAll('.list-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.comp === id));
    detail.innerHTML = renderComponentDetail(compById.get(id));
  } else {
    render();
  }
}

function closeLightbox() {
  el('lightbox').classList.remove('open');
  if (lastZoomTrigger && typeof lastZoomTrigger.focus === 'function') lastZoomTrigger.focus();
  lastZoomTrigger = null;
}

document.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-tab]');
  if (tab) { state.tab = tab.dataset.tab; render(); return; }
  const comp = event.target.closest('[data-comp]');
  if (comp) { selectComponentInPlace(comp.dataset.comp); return; }
  const jump = event.target.closest('[data-jump]');
  if (jump) {
    state.tab = 'components';
    state.selectedComponent = jump.dataset.jump;
    state.family = 'all';
    state.status = 'all';
    state.search = '';
    el('search').value = '';
    el('family').value = 'all';
    el('status').value = 'all';
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const zoom = event.target.closest('[data-zoom-src]');
  if (zoom) {
    lastZoomTrigger = zoom;
    el('lb-img').src = zoom.dataset.zoomSrc;
    el('lb-img').alt = zoom.dataset.zoomTitle;
    el('lb-title').textContent = zoom.dataset.zoomTitle;
    el('lightbox').classList.add('open');
    el('lb-close').focus();
    return;
  }
  if (event.target.id === 'lb-close' || event.target.id === 'lightbox') closeLightbox();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && el('lightbox').classList.contains('open')) closeLightbox();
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
  const familyOptions = data.families
    .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.label)}</option>`)
    .join('');

  let totalShots = 0;
  let currentShots = 0;
  for (const byPlatform of Object.values(data.screenshots ?? {})) {
    for (const [plat, byFactor] of Object.entries(byPlatform)) {
      for (const byTheme of Object.values(byFactor)) {
        for (const rec of Object.values(byTheme)) {
          totalShots += 1;
          if (typeof rec === 'object' && rec?.capturedVisualHash === data.rendererVisualHashes?.[plat]) {
            currentShots += 1;
          }
        }
      }
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nessie Mobile UI · Always-Up-To-Date Component &amp; Screenshot Catalogue</title>
<style>${CATALOGUE_CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Nessie Mobile UI · Screenshot &amp; Component Catalogue</h1>
      <p>Tracked visual reference for every component, complex flow (chat, chat actions, overlays, forms, lists), phone &amp; tablet layout, production file references and revision history across iOS (SwiftUI), Android (Jetpack Compose) and Android (React Native).</p>
    </div>
    <div class="stats">
      <div class="stat"><b>${escapeHtml(data.components.length)}</b><span>Components</span></div>
      <div class="stat"><b>${escapeHtml(approved)} / ${escapeHtml(proposed)}</b><span>Approved / Proposed</span></div>
      <div class="stat"><b>${escapeHtml(exampleCount)}</b><span>Complex Flows</span></div>
      <div class="stat"><b>${escapeHtml(currentShots)} / ${escapeHtml(totalShots)}</b><span>Current / Stored Shots</span></div>
      <div class="stat"><b>${escapeHtml(data.iconCount)}</b><span>Shared Icons</span></div>
    </div>
  </header>
  <div class="toolbar">
    <div class="tabs" role="tablist">
      <button type="button" class="tab active" data-tab="components">Components (${escapeHtml(data.components.length)})</button>
      <button type="button" class="tab" data-tab="flows">Complex Flows &amp; Uses (${escapeHtml(exampleCount)})</button>
      <button type="button" class="tab" data-tab="changes">Change Log &amp; Review</button>
    </div>
    <div class="controls">
      <input type="search" id="search" placeholder="Search component, use, file…" aria-label="Search components">
      <select id="family" aria-label="Filter by family"><option value="all">All families</option>${familyOptions}</select>
      <select id="status" aria-label="Filter by status">
        <option value="all">All statuses</option>
        <option value="proposed">Proposed</option>
        <option value="approved">Approved</option>
        <option value="used">Referenced in prod</option>
      </select>
      <select id="formFactor" aria-label="Form factor">
        <option value="both">Phone + Tablet</option>
        <option value="phone">Phone only</option>
        <option value="tablet">Tablet only</option>
      </select>
      <select id="platform" aria-label="Platform">
        <option value="native">iOS + Compose</option>
        <option value="all">All 3 (iOS + Compose + RN)</option>
        <option value="ios">iOS SwiftUI</option>
        <option value="compose">Android Compose</option>
        <option value="rn">Android React Native</option>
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
