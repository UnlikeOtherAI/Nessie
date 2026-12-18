// Writes every page of nessie.works and of family.nessie.works, in every
// language, as a static HTML file.
//
// Runs after the two Vite builds: the browser bundle in `dist/` and the
// server render in `dist-ssr/`. Each page is rendered to markup, wrapped in
// the bundle's own `index.html`, and given what a crawler reads before
// anything runs: `<html lang dir>`, the title and description in that
// language, its canonical address, and where the same page lives in every
// other language (`hreflang`). nginx then serves each file as it is.
//
// The family site is a second tree under `dist/_family`, which nginx serves
// as the root of family.nessie.works (infrastructure/docker/web-nginx.conf).
// Each document says which site it belongs to (`data-site`), and names its
// own origin in its canonical address and its sitemap.
//
// Also writes each site's sitemap and, for nessie.works, a docs search index
// for each language.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const webRoot = resolve(import.meta.dirname, '..')
const dist = join(webRoot, 'dist')
const ssr = join(webRoot, 'dist-ssr')

/** Where each site is served from, and the folder its pages are written to. */
const SITE_TARGETS = {
  family: { origin: 'https://family.nessie.works', root: join(dist, '_family') },
  main: { origin: 'https://nessie.works', root: dist },
}

const server = await import(pathToFileURL(join(ssr, 'entry-server.js')).href)
const template = await readFile(join(dist, 'index.html'), 'utf8')
const manifest = JSON.parse(await readFile(join(dist, '.vite', 'manifest.json'), 'utf8'))

const escape = (value) => value
  .replaceAll('&', '&amp;')
  .replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')

/** An address as it goes on the wire: non-ASCII path segments percent-encoded. */
const absoluteFor = (origin) => (path) => `${origin}${encodeURI(path)}`

/**
 * The language's catalog chunks, fetched alongside the bundle.
 */
const catalogPreloads = (code) => Object.entries(manifest)
  .filter(([source]) => source.startsWith(`src/i18n/locales/${code}/`))
  .map(([, chunk]) => `<link rel="modulepreload" href="/${chunk.file}" />`)

const page = (rendered, code, site) => {
  const absolute = absoluteFor(SITE_TARGETS[site].origin)
  const head = [
    `<title>${escape(rendered.title)}</title>`,
    `<meta name="description" content="${escape(rendered.description)}" />`,
    `<meta property="og:title" content="${escape(rendered.title)}" />`,
    `<meta property="og:description" content="${escape(rendered.description)}" />`,
    `<meta property="og:locale" content="${rendered.lang.replace('-', '_')}" />`,
    `<meta property="og:type" content="website" />`,
    ...(rendered.alternates.length
      ? [
        `<link rel="canonical" href="${absolute(rendered.canonical)}" />`,
        `<meta property="og:url" content="${absolute(rendered.canonical)}" />`,
        ...rendered.alternates.map((alternate) =>
          `<link rel="alternate" hreflang="${alternate.hreflang}" href="${absolute(alternate.path)}" />`),
      ]
      : ['<meta name="robots" content="noindex" />']),
    ...catalogPreloads(code),
  ].join('\n    ')
  return template
    .replace(/<html[^>]*>/, `<html lang="${rendered.lang}" dir="${rendered.dir}" data-locale="${code}" data-site="${site}">`)
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .replace(/<meta\s+name="description"[\s\S]*?\/>/, '')
    .replace('</head>', `    ${head}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${rendered.html}</div>`)
}

const ENTITIES = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' }
const textOf = (html) => html
  .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => name.startsWith('#x')
    ? String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    : name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1))) : ENTITIES[name.toLowerCase()] ?? entity)
  .replace(/\s+/g, ' ')
  .trim()

/**
 * Longest stretch of a section's text the index keeps. Agents answer from it
 * (docs/standards/help-and-navigation.md), so it holds a whole set of steps.
 */
const SECTION_TEXT = 4_000

/**
 * A rendered page's article as search sections: what comes before the first
 * heading, then one section per `h2`/`h3` with the anchor its `id` gives.
 */
const searchSections = (html) => {
  const article = html.match(/<article class="n-prose">([\s\S]*?)<\/article>/)?.[1]
  if (!article) return null
  const title = textOf(article.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '')
  const body = article.replace(/<h1[^>]*>[\s\S]*?<\/h1>/, '')
  const headings = [...body.matchAll(/<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g)]
  const sections = [{ heading: title, id: null, text: textOf(body.slice(0, headings[0]?.index ?? body.length)) }]
  headings.forEach((heading, position) => {
    const start = heading.index + heading[0].length
    const end = headings[position + 1]?.index ?? body.length
    sections.push({
      heading: textOf(heading[3]),
      // A heading without an id is reached by its place on the page, the
      // anchor `PageShell` gives it in the browser (`fallbackHeadingId`).
      id: heading[2].match(/\bid="([^"]+)"/)?.[1] ?? `s-${position + 1}`,
      text: textOf(body.slice(start, end)),
    })
  })
  return {
    sections: sections
      .filter((section) => section.heading || section.text)
      .map((section) => ({ ...section, text: section.text.slice(0, SECTION_TEXT) })),
    title,
  }
}

/** What an old address serves: the visitor and search engines go on to where the page is now. */
const forwardPage = (to, lang, absolute) => `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8" />
    <title>Nessie</title>
    <link rel="canonical" href="${escape(absolute(to))}" />
    <meta http-equiv="refresh" content="0; url=${escape(encodeURI(to))}" />
  </head>
  <body><a href="${escape(encodeURI(to))}">${escape(absolute(to))}</a></body>
</html>
`

const write = async (file, contents) => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, contents)
}

// A local check can render a subset of languages:
// NESSIE_PRERENDER_LOCALES=en-gb pnpm --filter @nessie/web build
const only = process.env.NESSIE_PRERENDER_LOCALES?.split(',').filter(Boolean)
const locales = only ? server.LOCALES.filter((locale) => only.includes(locale.code)) : server.LOCALES

const searchable = new Map(server.searchablePages().map((entry) => [entry.path, entry.kind]))
let count = 0
for (const site of server.SITES) {
  const { origin, root } = SITE_TARGETS[site]
  const absolute = absoluteFor(origin)
  const sitemap = []
  // A site is written only in the languages it is published in.
  const published = new Set(server.siteLocales(site).map((locale) => locale.code))
  for (const locale of locales.filter((entry) => published.has(entry.code))) {
    const searchPages = []
    for (const canonical of server.canonicalPaths(site)) {
      const rendered = await server.render(locale.code, canonical, site)
      const html = page(rendered, locale.code, site)
      const kind = site !== 'main' || canonical === null ? undefined : searchable.get(canonical)
      const indexed = kind ? searchSections(rendered.html) : null
      // `address` is this edition's own, whose words are translated; `path` is the same in all of them.
      if (kind && indexed) searchPages.push({ kind, path: canonical, address: rendered.path, ...indexed })
      if (canonical === null) {
        // One not-found page for every address, in the default language.
        if (locale.code === server.DEFAULT_LOCALE) await write(join(root, '404.html'), html)
        continue
      }
      await write(join(root, ...rendered.path.split('/').filter(Boolean), 'index.html'), html)
      count += 1
      sitemap.push([
        '  <url>',
        `    <loc>${escape(absolute(rendered.path))}</loc>`,
        ...rendered.alternates.map((alternate) =>
          `    <xhtml:link rel="alternate" hreflang="${alternate.hreflang}" href="${escape(absolute(alternate.path))}" />`),
        '  </url>',
      ].join('\n'))
    }
    if (site === 'main') {
      for (const { from, to } of server.forwards(locale.code)) {
        await write(join(root, ...from.split('/').filter(Boolean), 'index.html'), forwardPage(to, locale.tag, absolute))
      }
      await write(join(dist, 'docs-search', `${locale.code}.json`), JSON.stringify({ pages: searchPages }))
    }
  }

  await write(join(root, 'sitemap.xml'), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...sitemap,
    '</urlset>',
    '',
  ].join('\n'))
}

// Build bookkeeping, not part of the site.
await rm(join(dist, '.vite'), { force: true, recursive: true })
await rm(ssr, { force: true, recursive: true })

console.log(`Prerendered ${count} pages in ${locales.length} languages.`)
