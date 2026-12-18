// Renders one page in one language to HTML, for `scripts/prerender.mjs`.
//
// The prerender is how every page becomes a static file a crawler can read
// without running JavaScript. It asks for the list of pages, renders each in
// every language, and wraps the markup in the head this module describes:
// title, description, and where the same page lives in every other language.

import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'

import './i18n/sources'
import { fill, loadedNamespace, loadNamespaces, namespacesOf, type CopyGetter } from './i18n/catalog'
import { DEFAULT_LOCALE, LOCALES, localeFor, type LocaleCode } from './i18n/locales'
import { localizePath } from './i18n/paths'
import { familyPages } from './family/pages'
import { movedPages } from './pages/moved-pages'
import { pages } from './pages/registry'
import { SiteRoutes } from './routes'
import { siteLocales, SITES, type Site } from './site'

export { DEFAULT_LOCALE, LOCALES, siteLocales, SITES }

/** What docs search indexes: every docs page and every Solutions article. */
type SearchablePage = { kind: 'docs' | 'article'; path: string }
export const searchablePages = (): SearchablePage[] =>
  pages.flatMap((page): SearchablePage[] => page.path.startsWith('/docs/')
    ? [{ kind: 'docs', path: page.path }]
    : page.group === 'solutions' ? [{ kind: 'article', path: page.path }] : [])

/** Every page of a site by its English path; `null` is the not-found page. */
export const canonicalPaths = (site: Site = 'main'): (string | null)[] => site === 'family'
  ? [...familyPages.map((page) => page.path), null]
  : ['/', ...pages.map((page) => page.path), null]

/** Old addresses that forward to a page of nessie.works, in one language. */
export const forwards = (code: LocaleCode): { from: string; to: string }[] =>
  movedPages.map(({ from, to }) => ({ from: localizePath(from, code), to: localizePath(to, code) }))

export type RenderedPage = {
  /** Where the file is served, in this language's own words. */
  path: string
  /**
   * The address search engines should index. A page's own for a translated
   * page in the selected language.
   */
  canonical: string
  html: string
  title: string
  description: string
  lang: string
  dir: 'ltr' | 'rtl'
  /**
   * The same page in every language, by `hreflang` tag; empty for the
   * not-found page.
   */
  alternates: { hreflang: string; path: string }[]
}

const familyHeadFor = (canonical: string | null, get: CopyGetter) => {
  const page = familyPages.find((entry) => entry.path === canonical)
  if (page) return page.head(get)
  return { description: get('common').notFound.lede, title: get('family').meta.notFoundTitle }
}

const headFor = (canonical: string | null, get: CopyGetter, site: Site) => {
  if (site === 'family') return familyHeadFor(canonical, get)
  const common = get('common')
  if (canonical === '/') return { description: common.meta.homeDescription, title: common.meta.homeTitle }
  const page = pages.find((entry) => entry.path === canonical)
  if (!page) {
    return { description: common.notFound.lede, title: fill(common.meta.pageTitle, { title: common.notFound.title }) }
  }
  const copy = page.copy(get)
  return { description: copy.summary, title: fill(common.meta.pageTitle, { title: copy.title }) }
}

export const render = async (
  code: LocaleCode,
  canonical: string | null,
  site: Site = 'main',
): Promise<RenderedPage> => {
  const locale = localeFor(code)
  await loadNamespaces(code, namespacesOf(code))
  const get: CopyGetter = (namespace) => loadedNamespace(code, namespace)!
  // Any address no route claims renders the not-found page.
  const path = canonical === null ? `${localizePath('/', code)}/404`.replace('//', '/') : localizePath(canonical, code)
  const html = renderToString(
    <StrictMode>
      <StaticRouter location={path}>
        <SiteRoutes locale={code} site={site} />
      </StaticRouter>
    </StrictMode>,
  )
  const alternates = canonical === null ? [] : [
    ...siteLocales(site).map((other) => ({ hreflang: other.tag, path: localizePath(canonical, other.code) })),
    { hreflang: 'x-default', path: localizePath(canonical, DEFAULT_LOCALE) },
  ]
  const head = headFor(canonical, get, site)
  return { ...head, alternates, canonical: path, dir: locale.dir, html, lang: locale.tag, path }
}
