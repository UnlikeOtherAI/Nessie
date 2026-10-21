#!/usr/bin/env node
// Build the single review page: both language versions of the document, a
// language switch, and the screenshots served alongside. The text is read
// from the two Markdown sources so there is one copy of it, not three.
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { escape, render } from './markdown.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))


const LANGS = [
  { code: 'en', label: 'English', source: 'nessie-for-digiteq.en.md' },
  { code: 'cs', label: 'Čeština', source: 'nessie-pro-digiteq.cs.md' },
]

const bodies = []
for (const lang of LANGS) {
  const markdown = await readFile(resolve(HERE, lang.source), 'utf8')
  bodies.push(`<article class="doc" data-lang="${lang.code}"${lang.code === 'en' ? '' : ' hidden'} lang="${lang.code}">\n${render(markdown)}\n</article>`)
}

const page = `<title>Nessie for Digiteq</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=swap">
<style>
/* One reading column; a sticky bar carries the language switch and nothing else. */
:root {
  --paper: #ffffff;
  --ink: #141b26;
  --ink-2: #44536b;
  --ink-3: #74829a;
  --rule: #dde3ec;
  --panel: #f2f6fb;
  --accent: #0a58c2;
  --sans: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --serif: "Source Serif 4", Georgia, "Times New Roman", serif;
  --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --paper: #0f141c;
    --ink: #e7ecf4;
    --ink-2: #aab6c9;
    --ink-3: #7d8ba1;
    --rule: #26303f;
    --panel: #161e2a;
    --accent: #6ea8ff;
    color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --paper: #0f141c;
  --ink: #e7ecf4;
  --ink-2: #aab6c9;
  --ink-3: #7d8ba1;
  --rule: #26303f;
  --panel: #161e2a;
  --accent: #6ea8ff;
  color-scheme: dark;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font: 400 17px/1.64 var(--serif);
  -webkit-font-smoothing: antialiased;
}
body::before {
  content: ""; position: fixed; inset: 0 0 auto;
  height: env(safe-area-inset-top, 0px); z-index: 10; background: var(--paper);
}
.bar {
  position: sticky; top: env(safe-area-inset-top, 0px); z-index: 9;
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  background: color-mix(in srgb, var(--paper) 92%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--rule);
  padding-block: 10px;
  padding-left: max(16px, env(safe-area-inset-left, 0px));
  padding-right: max(16px, env(safe-area-inset-right, 0px));
}
.bar .mark {
  font: 600 13px/1 var(--sans); letter-spacing: .06em; text-transform: uppercase;
  color: var(--ink-3); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.switch { display: flex; gap: 2px; background: var(--panel); border-radius: 8px; padding: 3px; flex: none; }
.switch button {
  font: 500 13px/1 var(--sans); color: var(--ink-2);
  background: none; border: 0; border-radius: 6px; padding: 7px 12px; cursor: pointer;
}
.switch button[aria-pressed="true"] { background: var(--paper); color: var(--ink); box-shadow: 0 1px 3px rgba(10,20,40,.14); }
.switch button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
main {
  max-width: 50rem; margin: 0 auto;
  padding-block: 40px 96px;
  padding-left: max(16px, env(safe-area-inset-left, 0px));
  padding-right: max(16px, env(safe-area-inset-right, 0px));
}
h1, h2, h3, figcaption, blockquote, table, .switch { font-family: var(--sans); }
h1 { font-size: clamp(1.85rem, 1.4rem + 1.8vw, 2.35rem); line-height: 1.14; letter-spacing: -.022em; margin: 0 0 .3em; text-wrap: balance; }
h1 + p strong { font: 600 1.06rem/1.45 var(--sans); color: var(--ink-2); }
h2 { font-size: 1.3rem; line-height: 1.3; letter-spacing: -.012em; margin: 2.7em 0 .7em; text-wrap: balance; }
h3 { font-size: 1.02rem; margin: 2.1em 0 .5em; letter-spacing: -.004em; }
p { margin: 0 0 1.05em; }
a { color: var(--accent); }
code { font: 400 .85em/1 var(--mono); background: var(--panel); padding: .18em .38em; border-radius: 4px; }
hr { border: 0; border-top: 1px solid var(--rule); margin: 2.5em 0; }
ul, ol { margin: 0 0 1.15em; padding-left: 1.3em; }
li { margin: 0 0 .5em; }
blockquote {
  margin: 1.7em 0; padding: 1em 1.15em; background: var(--panel);
  border-left: 3px solid var(--accent); border-radius: 0 7px 7px 0;
  font-size: .93rem; line-height: 1.56; color: var(--ink-2);
}
blockquote p { margin: 0; }
figure { margin: 2em 0 2.2em; }
figure img {
  display: block; width: 100%; max-width: 100%; height: auto;
  border: 1px solid var(--rule); border-radius: 9px;
  background: var(--panel);
}
figcaption { margin-top: .7em; font-size: .84rem; line-height: 1.52; color: var(--ink-3); }
table { width: 100%; border-collapse: collapse; margin: 1.5em 0; font-size: .91rem; }
td { padding: .72em .9em; border-top: 1px solid var(--rule); vertical-align: top; }
td:first-child { width: 33%; color: var(--ink); }
@media (max-width: 560px) {
  body { font-size: 16.5px; }
  td { display: block; border-top: 0; padding: .2em 0; }
  td:first-child { width: auto; padding-top: .9em; border-top: 1px solid var(--rule); }
}
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
</style>

<header class="bar">
  <span class="mark">Nessie &middot; Digiteq Automotive</span>
  <div class="switch" role="group" aria-label="Language">
    ${LANGS.map((lang, index) => `<button aria-pressed="${index === 0}" data-pick="${lang.code}" type="button">${escape(lang.label)}</button>`).join('\n    ')}
  </div>
</header>

<main>
${bodies.join('\n')}
</main>

<script>
  const docs = [...document.querySelectorAll('.doc')]
  const buttons = [...document.querySelectorAll('[data-pick]')]
  const show = (code) => {
    for (const doc of docs) doc.hidden = doc.dataset.lang !== code
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.pick === code))
    document.documentElement.lang = code
    try { localStorage.setItem('digiteq.lang', code) } catch { /* private window */ }
  }
  for (const button of buttons) button.addEventListener('click', () => { show(button.dataset.pick); scrollTo({ top: 0 }) })
  const hash = location.hash.replace('#', '')
  let stored = null
  try { stored = localStorage.getItem('digiteq.lang') } catch { /* private window */ }
  const start = ['en', 'cs'].includes(hash) ? hash : (['en', 'cs'].includes(stored) ? stored : 'en')
  if (start !== 'en') show(start)
</script>
`

await writeFile(resolve(HERE, 'review-page.html'), page)
console.log('  review-page.html')
