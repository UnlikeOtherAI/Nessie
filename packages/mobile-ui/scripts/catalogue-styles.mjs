// Stylesheet for the static interactive Mobile UI screenshot catalogue (docs/design-system/mobile-ui/index.html).

export const CATALOGUE_CSS = `
:root{--bg:#f8fafc;--surface:#ffffff;--surface-2:#f1f5f9;--border:#e2e8f0;--ink:#0f172a;--muted:#475569;--subtle:#64748b;--accent:#1d4ed8;--accent-soft:#dbeafe;--ok:#15803d;--ok-bg:#dcfce7;--warn:#b45309;--warn-bg:#fef3c7;--danger:#b91c1c;--danger-bg:#fee2e2;--radius:12px;--shadow:0 1px 3px rgba(15,23,42,.08)}
@media (prefers-color-scheme:dark){:root:not([data-ui="light"]){--bg:#0b1120;--surface:#111827;--surface-2:#1e293b;--border:#334155;--ink:#f8fafc;--muted:#cbd5e1;--subtle:#94a3b8;--accent:#60a5fa;--accent-soft:#1e3a5f;--ok:#4ade80;--ok-bg:#14532d;--warn:#fbbf24;--warn-bg:#451a03;--danger:#f87171;--danger-bg:#450a0a}}
:root[data-ui="dark"]{--bg:#0b1120;--surface:#111827;--surface-2:#1e293b;--border:#334155;--ink:#f8fafc;--muted:#cbd5e1;--subtle:#94a3b8;--accent:#60a5fa;--accent-soft:#1e3a5f;--ok:#4ade80;--ok-bg:#14532d;--warn:#fbbf24;--warn-bg:#451a03;--danger:#f87171;--danger-bg:#450a0a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;overflow-wrap:anywhere}
.wrap{max-width:1440px;margin:0 auto;padding:24px 24px 64px}
@media (max-width:700px){.wrap{padding:16px 14px 48px}}
header{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;justify-content:space-between;padding-bottom:18px;border-bottom:1px solid var(--border)}
header h1{margin:0 0 4px;font-size:24px;letter-spacing:-.02em}
header p{margin:0;color:var(--muted);max-width:74ch}
.stats{display:flex;flex-wrap:wrap;gap:10px}
.stat{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:8px 12px;min-width:110px}
.stat b{display:block;font-size:18px;line-height:1.2}
.stat span{font-size:11px;color:var(--subtle);text-transform:uppercase;letter-spacing:.04em}
.toolbar{position:sticky;top:0;z-index:10;background:var(--bg);padding:12px 0;border-bottom:1px solid var(--border);display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.tabs{display:flex;flex-wrap:wrap;gap:4px;background:var(--surface-2);padding:4px;border-radius:10px;border:1px solid var(--border)}
.tab,.btn{border:1px solid transparent;background:transparent;color:var(--muted);padding:6px 12px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer}
.tab.active{background:var(--surface);color:var(--ink);border-color:var(--border);box-shadow:var(--shadow)}
.controls{display:flex;flex-wrap:wrap;gap:8px;margin-left:auto;align-items:center;min-width:0}
select,input[type="search"]{background:var(--surface);color:var(--ink);border:1px solid var(--border);border-radius:8px;padding:6px 10px;font:inherit;max-width:100%}
input[type="search"]{min-width:0;width:210px}
@media (max-width:700px){.controls{margin-left:0;width:100%}input[type="search"]{width:100%;flex:1 1 100%}.stat{min-width:0;flex:1 1 120px}}
[hidden]{display:none!important}
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;max-width:100%;flex-wrap:wrap}
.pill.approved{background:var(--ok-bg);color:var(--ok)}
.pill.proposed{background:var(--warn-bg);color:var(--warn)}
.pill.stale{background:var(--danger-bg);color:var(--danger)}
.pill.neutral{background:var(--surface-2);color:var(--muted);border:1px solid var(--border)}
.pill.accent{background:var(--accent-soft);color:var(--accent)}
.grid{display:grid;grid-template-columns:340px minmax(0,1fr);gap:20px;margin-top:18px;align-items:start}
@media (max-width:960px){.grid{grid-template-columns:1fr}}
.list{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;max-height:760px;overflow-y:auto;position:sticky;top:76px;min-width:0}
@media (max-width:960px){.list{position:static;max-height:360px}}
.list-item{width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid var(--border);padding:10px 12px;cursor:pointer;color:var(--ink);display:block}
.list-item:hover{background:var(--surface-2)}
.list-item.active{background:var(--accent-soft)}
.list-item .row-top{display:flex;justify-content:space-between;gap:8px;align-items:center}
.list-item .name{font-weight:650;font-size:13px}
.list-item .meta{font-size:12px;color:var(--subtle);margin-top:2px;display:flex;gap:8px;flex-wrap:wrap}
.detail,.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:18px;box-shadow:var(--shadow);min-width:0}
.detail h2{margin:0 0 6px;font-size:20px}
.detail .lead{margin:0 0 14px;color:var(--muted)}
.meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:14px 0}
.meta-box{background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:10px 12px;min-width:0;overflow-wrap:anywhere}
.meta-box label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--subtle);margin-bottom:4px}
.shot-section{margin-top:18px}
.shot-section h3{margin:0 0 10px;font-size:15px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.shot-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.shot-grid.solo{grid-template-columns:minmax(0,560px)}
.shot-grid.triple{grid-template-columns:repeat(3,minmax(0,1fr))}
@media (max-width:960px){.shot-grid.triple{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:700px){.shot-grid,.shot-grid.triple{grid-template-columns:1fr}}
.shot-card{border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--surface-2);display:flex;flex-direction:column}
.shot-head{padding:8px 10px;font-size:12px;font-weight:600;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;background:var(--surface)}
.shot-frame{display:block;width:100%;padding:0;border:0;text-align:left;max-height:620px;overflow:auto;cursor:zoom-in;background:var(--surface-2)}
.shot-frame:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.shot-frame img{display:block;width:100%;height:auto}
.shot-missing{padding:28px 16px;text-align:center;color:var(--subtle);font-size:12px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip-btn{border:1px solid var(--border);background:var(--surface-2);color:var(--ink);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
.chip-btn:hover{border-color:var(--accent);color:var(--accent)}
.usage-list,.commit-list{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:6px}
.usage-list li,.commit-list li{background:var(--surface-2);border:1px solid var(--border);border-radius:8px;padding:7px 10px;font-size:12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
.flows-grid{display:grid;gap:20px;margin-top:18px}
.flow-bullets{margin:8px 0 12px 18px;padding:0;color:var(--muted)}
.flow-bullets li{margin:4px 0}
.table-wrap{overflow-x:auto;margin-top:14px}
.changes-table{width:100%;border-collapse:collapse;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);min-width:640px}
.changes-table th,.changes-table td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:top;font-size:13px}
.changes-table th{background:var(--surface-2);font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--subtle)}
.lightbox{position:fixed;inset:0;background:rgba(2,6,23,.88);display:none;flex-direction:column;align-items:center;justify-content:center;z-index:50;padding:24px}
.lightbox.open{display:flex}
.lightbox-bar{color:#f8fafc;width:100%;max-width:1200px;display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:12px}
.lightbox-body{max-width:1200px;max-height:85%;overflow:auto;border-radius:10px;border:1px solid #334155;background:#0f172a}
.lightbox-body img{display:block;max-width:100%;height:auto}
.empty{padding:36px;text-align:center;color:var(--subtle)}
`;
