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
import { allNamespaces, fill, loadedNamespace, loadNamespaces, type CopyGetter } from './i18n/catalog'
import { DEFAULT_LOCALE, LOCALES, localeFor, type LocaleCode } from './i18n/locales'
import { localizePath } from './i18n/paths'
import { isEnglishOnlyPage, pages } from './pages/registry'
import { SiteRoutes } from './routes'

export { DEFAULT_LOCALE, LOCALES }

export { searchablePages } from './pages/registry'

/** Every page by its English path; `null` is the not-found page. */
export const canonicalPaths = (): (string | null)[] => ['/', ...pages.map((page) => page.path), null]

export type RenderedPage = {
  /** Where the file is served, in this language's own words. */
  path: string
  /**
   * The address search engines should index. A page's own for a translated
   * page; for an English-only one, its British English address — the copies
   * under other languages' headers carry the same words.
   */
  canonical: string
  html: string
  title: string
  description: string
  lang: string
  dir: 'ltr' | 'rtl'
  /**
   * The same page in every language, by `hreflang` tag; empty for the
   * not-found page, English alone for an English-only page.
   */
  alternates: { hreflang: string; path: string }[]
}

const headFor = (canonical: string | null, get: CopyGetter) => {
  const common = get('common')
  if (canonical === '/') return { description: common.meta.homeDescription, title: common.meta.homeTitle }
  const page = pages.find((entry) => entry.path === canonical)
  if (!page) {
    return { description: common.notFound.lede, title: fill(common.meta.pageTitle, { title: common.notFound.title }) }
  }
  const copy = page.copy(get)
  return { description: copy.summary, title: fill(common.meta.pageTitle, { title: copy.title }) }
}

export const render = async (code: LocaleCode, canonical: string | null): Promise<RenderedPage> => {
  const locale = localeFor(code)
  // English-only pages read every catalog inside them in British English.
  await Promise.all([loadNamespaces(code, allNamespaces()), loadNamespaces(DEFAULT_LOCALE, allNamespaces())])
  const get: CopyGetter = (namespace) => loadedNamespace(code, namespace)!
  // Any address no route claims renders the not-found page.
  const path = canonical === null ? `${localizePath('/', code)}/404`.replace('//', '/') : localizePath(canonical, code)
  const html = renderToString(
    <StrictMode>
      <StaticRouter location={path}>
        <SiteRoutes locale={code} />
      </StaticRouter>
    </StrictMode>,
  )
  const english = canonical !== null && pages.some((page) => page.path === canonical && isEnglishOnlyPage(page))
  const alternates = canonical === null
    ? []
    : english
      ? [
        { hreflang: 'en', path: localizePath(canonical, DEFAULT_LOCALE) },
        { hreflang: 'x-default', path: localizePath(canonical, DEFAULT_LOCALE) },
      ]
      : [
        ...LOCALES.map((other) => ({ hreflang: other.tag, path: localizePath(canonical, other.code) })),
        { hreflang: 'x-default', path: localizePath(canonical, DEFAULT_LOCALE) },
      ]
  const indexed = english && canonical !== null ? localizePath(canonical, DEFAULT_LOCALE) : path
  return { ...headFor(canonical, get), alternates, canonical: indexed, dir: locale.dir, html, lang: locale.tag, path }
}
