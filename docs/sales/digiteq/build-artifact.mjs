#!/usr/bin/env node
// Build the reading page, in the two wrappers it is served in: the Claude
// Artifact (no skeleton of its own — the publisher supplies one) and the
// standalone file hosted at digiteq.nessie.works.
//
//   node docs/sales/digiteq/build-artifact.mjs
//
// Both carry both languages behind a switch, and the text is read from the two
// Markdown sources, so there is one copy of it rather than three.
import { mkdir, copyFile, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { escape, render } from './markdown.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SITE = resolve(HERE, 'site')

const LANGS = [
  { code: 'en', label: 'English', pdf: 'nessie-for-digiteq.en.pdf', source: 'nessie-for-digiteq.en.md' },
  { code: 'cs', label: 'Čeština', pdf: 'nessie-pro-digiteq.cs.pdf', source: 'nessie-pro-digiteq.cs.md' },
]

const STYLE = `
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
    --paper: #0f141c; --ink: #e7ecf4; --ink-2: #aab6c9; --ink-3: #7d8ba1;
    --rule: #26303f; --panel: #161e2a; --accent: #6ea8ff; color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --paper: #0f141c; --ink: #e7ecf4; --ink-2: #aab6c9; --ink-3: #7d8ba1;
  --rule: #26303f; --panel: #161e2a; --accent: #6ea8ff; color-scheme: dark;
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--paper); color: var(--ink);
  font: 400 17px/1.64 var(--serif); -webkit-font-smoothing: antialiased;
}
body::before {
  content: ""; position: fixed; inset: 0 0 auto;
  height: env(safe-area-inset-top, 0px); z-index: 10; background: var(--paper);
}
.bar {
  position: sticky; top: env(safe-area-inset-top, 0px); z-index: 9;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  background: color-mix(in srgb, var(--paper) 92%, transparent);
  backdrop-filter: blur(10px); border-bottom: 1px solid var(--rule);
  padding-block: 10px;
  padding-left: max(16px, env(safe-area-inset-left, 0px));
  padding-right: max(16px, env(safe-area-inset-right, 0px));
}
.bar .mark {
  font: 600 13px/1 var(--sans); letter-spacing: .06em; text-transform: uppercase;
  color: var(--ink-3); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.bar .right { display: flex; align-items: center; gap: 8px; flex: none; }
.switch { display: flex; gap: 2px; background: var(--panel); border-radius: 8px; padding: 3px; }
.switch button {
  font: 500 13px/1 var(--sans); color: var(--ink-2);
  background: none; border: 0; border-radius: 6px; padding: 7px 12px; cursor: pointer;
}
.switch button[aria-pressed="true"] { background: var(--paper); color: var(--ink); box-shadow: 0 1px 3px rgba(10,20,40,.14); }
.switch button:focus-visible, .pdf:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pdf {
  font: 500 12px/1 var(--sans); color: var(--ink-2); text-decoration: none;
  border: 1px solid var(--rule); border-radius: 7px; padding: 8px 10px; white-space: nowrap;
}
.pdf:hover { color: var(--ink); border-color: var(--ink-3); }
main {
  max-width: 50rem; margin: 0 auto; padding-block: 40px 96px;
  padding-left: max(16px, env(safe-area-inset-left, 0px));
  padding-right: max(16px, env(safe-area-inset-right, 0px));
}
h1, h2, h3, figcaption, blockquote, table { font-family: var(--sans); }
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
  border: 1px solid var(--rule); border-radius: 9px; background: var(--panel);
}
figcaption { margin-top: .7em; font-size: .84rem; line-height: 1.52; color: var(--ink-3); }
table { width: 100%; border-collapse: collapse; margin: 1.5em 0; font-size: .91rem; }
td { padding: .72em .9em; border-top: 1px solid var(--rule); vertical-align: top; }
td:first-child { width: 33%; color: var(--ink); }
@media (max-width: 560px) {
  body { font-size: 16.5px; }
  .bar .mark { display: none; }
  td { display: block; border-top: 0; padding: .2em 0; }
  td:first-child { width: auto; padding-top: .9em; border-top: 1px solid var(--rule); }
}
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`

const SCRIPT = `
  const docs = [...document.querySelectorAll('.doc')]
  const buttons = [...document.querySelectorAll('[data-pick]')]
  const show = (code) => {
    for (const doc of docs) doc.hidden = doc.dataset.lang !== code
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.pick === code))
    for (const link of document.querySelectorAll('[data-pdf]')) link.hidden = link.dataset.pdf !== code
    document.documentElement.lang = code
    try { localStorage.setItem('digiteq.lang', code) } catch { /* private window */ }
  }
  for (const button of buttons) button.addEventListener('click', () => { show(button.dataset.pick); scrollTo({ top: 0 }) })
  const hash = location.hash.replace('#', '')
  let stored = null
  try { stored = localStorage.getItem('digiteq.lang') } catch { /* private window */ }
  const start = ['en', 'cs'].includes(hash) ? hash : (['en', 'cs'].includes(stored) ? stored : 'en')
  show(start)
`

const bodies = []
for (const lang of LANGS) {
  const markdown = await readFile(resolve(HERE, lang.source), 'utf8')
  bodies.push(`<article class="doc" data-lang="${lang.code}" hidden lang="${lang.code}">\n${render(markdown)}\n</article>`)
}

/** `downloads` is empty for the Artifact: its sandbox makes a download link inert. */
const body = (downloads) => `
<header class="bar">
  <span class="mark">Nessie &middot; Digiteq Automotive</span>
  <div class="right">
    <div class="switch" role="group" aria-label="Language">
      ${LANGS.map((lang) => `<button aria-pressed="false" data-pick="${lang.code}" type="button">${escape(lang.label)}</button>`).join('\n      ')}
    </div>${downloads}
  </div>
</header>

<main>
${bodies.join('\n')}
</main>

<script>${SCRIPT}</script>
`

/**
 * A document mark: a sheet with two ruled lines, in the page's accent. Drawn
 * here and inlined rather than served, so the page makes no request the
 * static root cannot answer.
 */
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0a58c2"/><path d="M11 9h10M11 15h10M11 21h6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=swap">`

await writeFile(resolve(HERE, 'review-page.html'), [
  '<title>Nessie for Digiteq</title>',
  '<meta name="claude:viewport-fit-sides" content="cover">',
  FONTS,
  `<style>${STYLE}</style>`,
  body(''),
].join('\n'))
console.log('  review-page.html')

const downloads = LANGS
  .map((lang, index) => `<a class="pdf" data-pdf="${lang.code}" download href="${lang.pdf}"${index === 0 ? '' : ' hidden'}>PDF</a>`)
  .join('')

await mkdir(SITE, { recursive: true })
await writeFile(resolve(SITE, 'index.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Nessie for Digiteq</title>
<!-- Inline, so the page asks the server for nothing but its own pictures. -->
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(ICON)}" type="image/svg+xml">
${FONTS}
<style>
img { max-width: 100%; }
[hidden] { display: none !important; }
${STYLE}</style>
</head>
<body>
${body(downloads)}
</body>
</html>
`)
console.log('  site/index.html')

// The site is self-contained: the page, its pictures and both PDFs, ready to
// copy to the host as one directory.
await mkdir(resolve(SITE, 'screenshots'), { recursive: true })
for (const file of await readdir(resolve(HERE, 'screenshots'))) {
  if (file.endsWith('.png')) await copyFile(resolve(HERE, 'screenshots', file), resolve(SITE, 'screenshots', file))
}
for (const lang of LANGS) {
  await copyFile(resolve(HERE, lang.pdf), resolve(SITE, lang.pdf)).catch(() => {
    console.log(`  (${lang.pdf} missing — run build.mjs first)`)
  })
}
console.log('  site/ bundled')
