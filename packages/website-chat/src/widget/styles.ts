/*
 * The whole stylesheet, adopted by the shadow root as a constructed sheet
 * (render-shell.ts) so the widget ships as one script and draws on a page whose
 * Content-Security-Policy forbids inline styles. The colours are the accent, white, the two
 * greys and the near-black; everything per-widget (accent, text on it, the
 * ring, the bubble size, the offset) arrives as a custom property on `.nc`,
 * and the corner, shape, theme and open state as data attributes. The root
 * covers its host (the viewport, or the preview's container), so the
 * full-screen breakpoint is a container query and the preview's phone
 * sheet gets the phone layout at the phone's width, not the admin's.
 */
export const WIDGET_STYLES = `
:host { all: initial; display: block; }
.nc {
  position: absolute; inset: 0; pointer-events: none; container-type: inline-size;
  font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: var(--text); -webkit-font-smoothing: antialiased; text-align: left; direction: ltr;
  --panel: #ffffff; --text: #0b172a; --muted: rgba(11, 23, 42, 0.62); --team: #f1f3f7;
  --head: var(--accent); --on-head: var(--on-accent); --line: rgba(11, 23, 42, 0.1);
  --field: #ffffff; --field-border: rgba(11, 23, 42, 0.18); --danger: #d1242f;
}
.nc[data-theme="dark"] { --panel: #0b172a; --text: #ffffff; --muted: rgba(255, 255, 255, 0.62); --team: #232646;
  --head: #141a2b; --on-head: #ffffff; --line: rgba(255, 255, 255, 0.12); --field: #141a2b;
  --field-border: rgba(255, 255, 255, 0.2); --danger: #ff7b81; }
@media (prefers-color-scheme: dark) {
  .nc[data-theme="auto"] { --panel: #0b172a; --text: #ffffff; --muted: rgba(255, 255, 255, 0.62); --team: #232646;
    --head: #141a2b; --on-head: #ffffff; --line: rgba(255, 255, 255, 0.12); --field: #141a2b;
    --field-border: rgba(255, 255, 255, 0.2); --danger: #ff7b81; }
}
.nc *, .nc *::before, .nc *::after { box-sizing: border-box; }
.nc button { font: inherit; }
.nc [hidden] { display: none; }

.bubble {
  position: absolute; bottom: var(--offset); right: var(--offset); pointer-events: auto;
  height: var(--bubble); width: var(--bubble); padding: 0; border: 0; border-radius: 50%;
  background: var(--accent); color: var(--on-accent); cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 10px;
  box-shadow: 0 8px 24px rgba(11, 23, 42, 0.18); transition: transform 160ms ease, box-shadow 160ms ease;
}
.nc[data-corner="bottom-left"] .bubble { right: auto; left: var(--offset); }
.nc[data-shape="rounded"] .bubble { border-radius: 14px; }
.nc[data-shape="pill"] .bubble { width: auto; border-radius: 999px; padding: 0 18px; }
.bubble:hover { transform: translateY(-1px); box-shadow: 0 12px 32px rgba(11, 23, 42, 0.26); }
.bubble:focus-visible { outline: none; box-shadow: 0 8px 24px rgba(11, 23, 42, 0.18), 0 0 0 2px #fff, 0 0 0 5px var(--ring); }
.bubble .label { font-weight: 600; white-space: nowrap; }
.nc:not([data-shape="pill"]) .bubble .label { display: none; }
.bubble .icon { position: relative; width: 26px; height: 26px; flex: none; }
.bubble .icon > * { position: absolute; inset: 0; margin: auto; transition: opacity 160ms ease, transform 160ms ease; }
.bubble .emoji { font-size: 26px; line-height: 26px; text-align: center; font-style: normal; }
.bubble .x { opacity: 0; transform: rotate(-90deg) scale(0.6); }
.bubble[aria-expanded="true"] .mark { opacity: 0; transform: rotate(90deg) scale(0.6); }
.bubble[aria-expanded="true"] .x { opacity: 1; transform: none; }
.dot { position: absolute; top: 2px; right: 2px; width: 10px; height: 10px; border-radius: 50%; background: #ff2e8b;
  box-shadow: 0 0 0 2px #fff; display: none; }
.nc[data-unread="true"] .dot { display: block; }

.panel {
  position: absolute; bottom: calc(var(--offset) + var(--bubble) + 12px); right: var(--offset);
  width: 380px; max-width: calc(100% - 2 * var(--offset));
  height: min(600px, calc(100% - var(--bubble) - 2 * var(--offset) - 12px));
  pointer-events: auto; display: flex; flex-direction: column; overflow: hidden;
  background: var(--panel); color: var(--text); border-radius: 16px;
  box-shadow: 0 0 0 1px var(--line), 0 24px 64px rgba(11, 23, 42, 0.24); transform-origin: bottom right;
  opacity: 0; transform: scale(0.96); visibility: hidden;
  transition: opacity 160ms ease, transform 160ms ease, visibility 0s linear 160ms;
}
.nc[data-corner="bottom-left"] .panel { right: auto; left: var(--offset); transform-origin: bottom left; }
.nc[data-open="true"] .panel { opacity: 1; transform: none; visibility: visible;
  transition: opacity 160ms ease, transform 160ms ease, visibility 0s; }

.head { display: flex; align-items: center; gap: 12px; height: 64px; padding: 0 12px 0 16px; flex: none;
  background: var(--head); color: var(--on-head); }
.avatar { position: relative; width: 36px; height: 36px; flex: none; border-radius: 50%; overflow: hidden;
  display: grid; place-items: center; font-weight: 600; font-size: 15px; }
.avatar::before, .pic::before { content: ""; position: absolute; inset: 0; border-radius: 50%; background: currentColor;
  opacity: 0.18; }
.avatar span, .pic span { position: relative; }
.avatar img, .pic img { position: relative; width: 100%; height: 100%; object-fit: cover; display: block; }
.titles { min-width: 0; flex: 1; }
.title { font-size: 16px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.status { font-size: 13px; opacity: 0.8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.close { display: none; width: 44px; height: 44px; flex: none; border: 0; border-radius: 50%; background: transparent;
  color: inherit; cursor: pointer; align-items: center; justify-content: center; }
.close:hover { background: rgba(255, 255, 255, 0.14); }
.close:focus-visible { outline: none; box-shadow: 0 0 0 2px currentColor; }

.disclosure { flex: none; margin: 0; padding: 8px 16px; font-size: 12px; line-height: 1.4; text-align: center;
  background: var(--team); color: var(--text); border-bottom: 1px solid var(--line); }

.body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: 16px; display: flex; flex-direction: column;
  gap: 12px; }
.timeline { display: flex; flex-direction: column; gap: 12px; }
.run { display: flex; flex-direction: column; max-width: 85%; }
.run.visitor { align-self: flex-end; }
.row { display: flex; gap: 8px; align-items: flex-end; }
.pic { position: relative; width: 24px; height: 24px; flex: none; border-radius: 50%; overflow: hidden; display: grid;
  place-items: center; font-size: 11px; font-weight: 600; color: var(--text); }
.msgs { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.who { font-size: 12px; color: var(--muted); margin: 0 0 2px 4px; }
.msg { padding: 10px 14px; border-radius: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
.team .msg { background: var(--team); color: var(--text); border-bottom-left-radius: 6px; }
.visitor .msg { background: var(--accent); color: var(--on-accent); border-bottom-right-radius: 6px; }
.when { font-size: 11px; color: var(--muted); margin: 2px 4px 0 36px; }
.visitor .when { text-align: right; margin-left: 4px; }
.sys { align-self: center; font-size: 12px; color: var(--muted); text-align: center; }
.typing .msg { display: inline-flex; gap: 4px; padding: 15px 16px; }
.typing i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.5;
  animation: nc-bounce 1.2s infinite ease-in-out; }
.typing i:nth-child(2) { animation-delay: 0.15s; }
.typing i:nth-child(3) { animation-delay: 0.3s; }
@keyframes nc-bounce { 0%, 60%, 100% { transform: none; opacity: 0.5; } 30% { transform: translateY(-4px); opacity: 1; } }

.card { background: var(--team); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field label { font-size: 13px; font-weight: 600; }
.field label small { font-weight: 400; font-size: 13px; color: var(--muted); }
.field input { height: 44px; width: 100%; padding: 0 12px; border-radius: 10px; border: 1px solid var(--field-border);
  background: var(--field); color: var(--text); font: inherit; }
.field input:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--ring); }
.field input[aria-invalid="true"] { border-color: var(--danger); }
.err { font-size: 12px; color: var(--danger); margin: 0; }
.consent { display: flex; gap: 10px; align-items: flex-start; font-size: 13px; cursor: pointer; }
.consent input { width: 18px; height: 18px; margin: 1px 0 0; flex: none; accent-color: var(--accent); }
.consent a { color: inherit; font-weight: 600; }
.ending { align-self: center; font-size: 13px; color: var(--muted); text-align: center; }

.foot { flex: none; border-top: 1px solid var(--line); padding: 8px 12px 8px 16px; }
.composer { display: flex; align-items: flex-end; gap: 8px; }
.composer textarea { flex: 1; min-width: 0; resize: none; border: 0; background: transparent; color: inherit;
  font: inherit; line-height: 22px; padding: 9px 0; max-height: 128px; outline: none; }
.composer textarea::placeholder { color: var(--muted); }
.send { width: 40px; height: 40px; flex: none; border: 0; border-radius: 50%; background: var(--accent);
  color: var(--on-accent); cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  transition: opacity 160ms ease; }
.send:disabled { opacity: 0.4; cursor: default; }
.send:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--panel), 0 0 0 5px var(--ring); }
.new-line { min-height: 44px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent;
  color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.new-line:hover { background: var(--team); }
.new-line:disabled { opacity: 0.4; cursor: default; }
.new-line:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.meta { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted); }
.meta:empty { display: none; }
.counter { margin-left: auto; }
.failed { color: var(--danger); }
.failed button { padding: 0; border: 0; background: none; color: inherit; font-weight: 600;
  text-decoration: underline; cursor: pointer; }
.resolved { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 8px 0 4px;
  color: var(--muted); font-size: 14px; text-align: center; }
.restart { height: 40px; padding: 0 18px; border: 0; border-radius: 999px; background: var(--accent);
  color: var(--on-accent); font-weight: 600; cursor: pointer; }
.restart:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--panel), 0 0 0 5px var(--ring); }
.powered { text-align: center; font-size: 11px; padding: 6px 0 2px; }
.powered a { color: var(--muted); text-decoration: none; }
.powered a:hover { text-decoration: underline; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

@container (max-width: 419px) {
  .nc[data-corner] .panel { inset: 0; width: auto; max-width: none; height: auto; border-radius: 0;
    transform-origin: center bottom; }
  .nc[data-open="true"] .bubble { visibility: hidden; }
  .close { display: inline-flex; }
}
@media (pointer: coarse) {
  .send, .restart, .failed button { min-width: 44px; min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .bubble, .bubble .icon > *, .panel, .send { transition: none; }
  .typing i { animation: none; }
}
`
