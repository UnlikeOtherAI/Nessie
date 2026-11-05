// Writes every page of nessie.works, in every language, as a static HTML file.
//
// Runs after the two Vite builds: the browser bundle in `dist/` and the
// server render in `dist-ssr/`. Each page is rendered to markup, wrapped in
// the bundle's own `index.html`, and given what a crawler reads before
// anything runs: `<html lang dir>`, the title and description in that
// language, its canonical address, and where the same page lives in every
// other language (`hreflang`). nginx then serves each file as it is.
//
// Also writes `sitemap.xml`, listing every page with its alternates, and
// `404.html` for addresses no page claims.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ORIGIN = 'https://nessie.works'
const webRoot = resolve(import.meta.dirname, '..')
const dist = join(webRoot, 'dist')
const ssr = join(webRoot, 'dist-ssr')

const server = await import(pathToFileURL(join(ssr, 'entry-server.js')).href)
const template = await readFile(join(dist, 'index.html'), 'utf8')
const manifest = JSON.parse(await readFile(join(dist, '.vite', 'manifest.json'), 'utf8'))

const escape = (value) => value
  .replaceAll('&', '&amp;')
  .replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')

/** An address as it goes on the wire: non-ASCII path segments percent-encoded. */
const absolute = (path) => `${ORIGIN}${encodeURI(path)}`

/** The language's catalog chunks, so the browser fetches them alongside the bundle rather than after it. */
const catalogPreloads = (code) => Object.entries(manifest)
  .filter(([source]) => source.startsWith(`src/i18n/locales/${code}/`))
  .map(([, chunk]) => `<link rel="modulepreload" href="/${chunk.file}" />`)

const page = (rendered, code) => {
  const head = [
    `<title>${escape(rendered.title)}</title>`,
    `<meta name="description" content="${escape(rendered.description)}" />`,
    `<meta property="og:title" content="${escape(rendered.title)}" />`,
    `<meta property="og:description" content="${escape(rendered.description)}" />`,
    `<meta property="og:locale" content="${rendered.lang.replace('-', '_')}" />`,
    `<meta property="og:type" content="website" />`,
    ...(rendered.alternates.length
      ? [
        `<link rel="canonical" href="${absolute(rendered.path)}" />`,
        `<meta property="og:url" content="${absolute(rendered.path)}" />`,
        ...rendered.alternates.map((alternate) =>
          `<link rel="alternate" hreflang="${alternate.hreflang}" href="${absolute(alternate.path)}" />`),
      ]
      : ['<meta name="robots" content="noindex" />']),
    ...catalogPreloads(code),
  ].join('\n    ')
  return template
    .replace(/<html[^>]*>/, `<html lang="${rendered.lang}" dir="${rendered.dir}" data-locale="${code}">`)
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .replace(/<meta\s+name="description"[\s\S]*?\/>/, '')
    .replace('</head>', `    ${head}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${rendered.html}</div>`)
}

const write = async (file, contents) => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, contents)
}

// A local check can render a subset of languages:
// NESSIE_PRERENDER_LOCALES=en-gb pnpm --filter @nessie/web build
const only = process.env.NESSIE_PRERENDER_LOCALES?.split(',').filter(Boolean)
const locales = only ? server.LOCALES.filter((locale) => only.includes(locale.code)) : server.LOCALES

const sitemap = []
let count = 0
for (const locale of locales) {
  for (const canonical of server.canonicalPaths()) {
    const rendered = await server.render(locale.code, canonical)
    const html = page(rendered, locale.code)
    if (canonical === null) {
      // One not-found page for every address, in the default language.
      if (locale.code === server.DEFAULT_LOCALE) await write(join(dist, '404.html'), html)
      continue
    }
    await write(join(dist, ...rendered.path.split('/').filter(Boolean), 'index.html'), html)
    count += 1
    sitemap.push([
      '  <url>',
      `    <loc>${escape(absolute(rendered.path))}</loc>`,
      ...rendered.alternates.map((alternate) =>
        `    <xhtml:link rel="alternate" hreflang="${alternate.hreflang}" href="${escape(absolute(alternate.path))}" />`),
      '  </url>',
    ].join('\n'))
  }
}

await write(join(dist, 'sitemap.xml'), [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ...sitemap,
  '</urlset>',
  '',
].join('\n'))

// Build bookkeeping, not part of the site.
await rm(join(dist, '.vite'), { force: true, recursive: true })
await rm(ssr, { force: true, recursive: true })

console.log(`Prerendered ${count} pages in ${locales.length} languages.`)
