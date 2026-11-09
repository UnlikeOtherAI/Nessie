// Writes every page of nessie.works, in every language, as a static HTML file.
//
// Runs after the two Vite builds: the browser bundle in `dist/` and the
// server render in `dist-ssr/`. Each page is rendered to markup, wrapped in
// the bundle's own `index.html`, and given what a crawler reads before
// anything runs: `<html lang dir>`, the title and description in that
// language, its canonical address, and where the same page lives in every
// other language (`hreflang`). nginx then serves each file as it is.
//
// Also writes `sitemap.xml`, listing every page with its alternates,
// `404.html` for addresses no page claims, and `docs-search/en-gb.json`, the
// docs search index (`src/pages/docs-search.tsx`): every docs page and article
// split at its headings, read from the very markup written here. The docs and
// the Solutions articles are English only, so there is one index; their copies
// under other languages' headers point search engines at the English address.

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
const englishOnly = JSON.parse(await readFile(join(webRoot, 'src', 'i18n', 'english-only.json'), 'utf8')).namespaces

const escape = (value) => value
  .replaceAll('&', '&amp;')
  .replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')

/** An address as it goes on the wire: non-ASCII path segments percent-encoded. */
const absolute = (path) => `${ORIGIN}${encodeURI(path)}`

/**
 * The language's catalog chunks, and the English-only ones every language
 * reads, so the browser fetches them alongside the bundle rather than after it.
 */
const catalogPreloads = (code) => Object.entries(manifest)
  .filter(([source]) => source.startsWith(`src/i18n/locales/${code}/`)
    || englishOnly.some((namespace) => source === `src/i18n/locales/en-gb/${namespace}.json`))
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
        `<link rel="canonical" href="${absolute(rendered.canonical)}" />`,
        `<meta property="og:url" content="${absolute(rendered.canonical)}" />`,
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

const ENTITIES = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' }
const textOf = (html) => html
  .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => name.startsWith('#x')
    ? String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    : name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1))) : ENTITIES[name.toLowerCase()] ?? entity)
  .replace(/\s+/g, ' ')
  .trim()

/** Longest stretch of a section's text the index keeps: enough to find it and to quote it. */
const SECTION_TEXT = 900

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

const write = async (file, contents) => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, contents)
}

// A local check can render a subset of languages:
// NESSIE_PRERENDER_LOCALES=en-gb pnpm --filter @nessie/web build
const only = process.env.NESSIE_PRERENDER_LOCALES?.split(',').filter(Boolean)
const locales = only ? server.LOCALES.filter((locale) => only.includes(locale.code)) : server.LOCALES

const sitemap = []
const searchable = new Map(server.searchablePages().map((entry) => [entry.path, entry.kind]))
let count = 0
for (const locale of locales) {
  const searchPages = []
  for (const canonical of server.canonicalPaths()) {
    const rendered = await server.render(locale.code, canonical)
    const html = page(rendered, locale.code)
    const kind = canonical === null || locale.code !== server.DEFAULT_LOCALE ? undefined : searchable.get(canonical)
    const indexed = kind ? searchSections(rendered.html) : null
    if (kind && indexed) searchPages.push({ kind, path: canonical, ...indexed })
    if (canonical === null) {
      // One not-found page for every address, in the default language.
      if (locale.code === server.DEFAULT_LOCALE) await write(join(dist, '404.html'), html)
      continue
    }
    await write(join(dist, ...rendered.path.split('/').filter(Boolean), 'index.html'), html)
    count += 1
    // An English-only page's copy under another language's header is not listed.
    if (rendered.canonical !== rendered.path) continue
    sitemap.push([
      '  <url>',
      `    <loc>${escape(absolute(rendered.path))}</loc>`,
      ...rendered.alternates.map((alternate) =>
        `    <xhtml:link rel="alternate" hreflang="${alternate.hreflang}" href="${escape(absolute(alternate.path))}" />`),
      '  </url>',
    ].join('\n'))
  }
  if (locale.code === server.DEFAULT_LOCALE) {
    await write(join(dist, 'docs-search', `${locale.code}.json`), JSON.stringify({ pages: searchPages }))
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
