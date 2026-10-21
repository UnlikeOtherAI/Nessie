#!/usr/bin/env node
// Render the two Markdown sources into print-ready HTML, and the HTML into
// PDF with headless Chromium.
//
//   CHROMIUM_PATH=… node docs/sales/digiteq/build.mjs
//
// The Markdown renderer is `markdown.mjs`, shared with the review page.
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { escape, render } from './markdown.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

const STYLE = `
:root {
  --ink: #16202e; --ink-2: #41506a; --ink-3: #6b7a93;
  --rule: #dfe5ee; --accent: #0b5cd6; --quote-bg: #f3f6fb;
  --page: 760px;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0 auto; padding: 56px 28px 96px; max-width: var(--page);
  background: #fff; color: var(--ink);
  font: 400 16.5px/1.62 "Georgia", "Iowan Old Style", "Times New Roman", serif;
}
h1, h2, h3, h4, figcaption, blockquote, table, code {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
h1 { font-size: 2.05rem; line-height: 1.18; letter-spacing: -0.02em; margin: 0 0 .35em; }
h1 + p strong { font-size: 1.12rem; color: var(--ink-2); font-weight: 600; }
h2 {
  font-size: 1.32rem; line-height: 1.3; letter-spacing: -0.01em;
  margin: 2.6em 0 .7em; padding-top: .2em;
}
h3 { font-size: 1.06rem; margin: 2em 0 .5em; letter-spacing: -0.005em; }
p { margin: 0 0 1.05em; }
strong { font-weight: 700; }
a { color: var(--accent); }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: .86em; background: #f1f4f9; padding: .1em .35em; border-radius: 4px;
}
hr { border: 0; border-top: 1px solid var(--rule); margin: 2.4em 0; }
ul, ol { margin: 0 0 1.15em; padding-left: 1.35em; }
li { margin: 0 0 .5em; }
blockquote {
  margin: 1.6em 0; padding: 1em 1.2em; background: var(--quote-bg);
  border-left: 3px solid var(--accent); border-radius: 0 6px 6px 0;
  font-size: .94rem; line-height: 1.55; color: var(--ink-2);
}
blockquote p { margin: 0; }
figure { margin: 1.9em 0 2.1em; }
figure img {
  display: block; width: 100%; height: auto;
  border: 1px solid var(--rule); border-radius: 8px;
  box-shadow: 0 2px 10px rgba(22, 32, 46, .07);
}
figcaption {
  margin-top: .7em; font-size: .845rem; line-height: 1.5; color: var(--ink-3);
}
table { width: 100%; border-collapse: collapse; margin: 1.4em 0; font-size: .92rem; }
td { padding: .7em .9em; border-top: 1px solid var(--rule); vertical-align: top; }
td:first-child { width: 34%; white-space: nowrap; }
@media (max-width: 640px) {
  body { padding: 32px 18px 64px; font-size: 16px; }
  h1 { font-size: 1.7rem; }
  td:first-child { white-space: normal; }
}
@page { size: A4; margin: 18mm 16mm 20mm; }
@media print {
  body { max-width: none; padding: 0; font-size: 10.5pt; }
  h2 { break-after: avoid; }
  figure, blockquote, table { break-inside: avoid; }
  figure img { box-shadow: none; }
  a { color: var(--ink); text-decoration: none; }
}
`

const page = (title, body, lang) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`

const DOCS = [
  { lang: 'en', source: 'nessie-for-digiteq.en.md', title: 'Nessie for Digiteq Automotive' },
  { lang: 'cs', source: 'nessie-pro-digiteq.cs.md', title: 'Nessie pro Digiteq Automotive' },
]

const written = []
for (const doc of DOCS) {
  const markdown = await readFile(resolve(HERE, doc.source), 'utf8')
  const html = page(doc.title, render(markdown), doc.lang)
  const name = doc.source.replace(/\.md$/u, '.html')
  await writeFile(resolve(HERE, name), html)
  written.push(name)
  console.log(`  ${name}`)
}

// The PDF is what gets attached to an email, so it is built from the same
// HTML rather than from a second description of the document. Skipped when no
// Chromium is available; the HTML is the deliverable either way.
if (process.env.SKIP_PDF === '1') {
  console.log('  (PDF skipped)')
} else {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    for (const name of written) {
      const tab = await browser.newPage()
      await tab.goto(`file://${resolve(HERE, name)}`, { waitUntil: 'load' })
      await tab.waitForTimeout(1_500)
      // A screenshot that silently lost its images is the one failure a PDF
      // cannot show you afterwards: every page would simply be text.
      const missing = await tab.evaluate(() =>
        [...document.images].filter((image) => !image.naturalWidth).map((image) => image.getAttribute('src')))
      if (missing.length > 0) throw new Error(`images did not load: ${missing.join(', ')}`)
      const pdf = name.replace(/\.html$/u, '.pdf')
      await tab.pdf({ format: 'A4', path: resolve(HERE, pdf), printBackground: true })
      console.log(`  ${pdf}`)
      await tab.close()
    }
  } finally {
    await browser.close()
  }
}
