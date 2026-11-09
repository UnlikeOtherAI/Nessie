// The site's routes, for one language at a time.
//
// Every page exists once per language, at that language's own address
// (`i18n/paths.tsx`), and is prerendered to static HTML at build time
// (`scripts/prerender.mjs`): nginx serves each one as a file, so a crawler
// reads the words without running anything. The browser then adopts the
// markup and the router takes over for moves within the same language; a
// move to another language is a fresh page with its own `<html lang>`.
import type { ReactNode } from 'react'
import { Route, Routes } from 'react-router-dom'

import { App, homeNamespaces } from './App'
import type { Namespace } from './i18n/catalog'
import { LanguageRedirect } from './i18n/LanguageRedirect'
import { CanonicalPath, LocaleProvider } from './i18n/locale-context'
import { DEFAULT_LOCALE, type LocaleCode } from './i18n/locales'
import { localizePath } from './i18n/paths'
import { LandingTeamsProvider } from './signed-in-teams/use-landing-teams'
import { NotFound } from './pages/not-found'
import { isEnglishOnlyPage, pages } from './pages/registry'
import { PageShell, ScrollToLocation } from './pages/shell'

// Where the signed-in team list and the visitor's region are read from.
// Production builds take the default; a local run points it at its own API.
export const apiOrigin = import.meta.env.VITE_NESSIE_API_ORIGIN ?? 'https://api.nessie.works'

/** A route's content, told which page it is in every language, with the automatic language selection. */
const Located = ({ children, path }: { children: ReactNode; path: string | null }) => (
  <CanonicalPath path={path}>
    {children}
    <LanguageRedirect apiOrigin={apiOrigin} />
  </CanonicalPath>
)

const trimSlash = (path: string) => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path)

const decoded = (pathname: string) => {
  try {
    return decodeURI(pathname)
  } catch {
    return pathname
  }
}

/**
 * The catalogs the page at `pathname` renders from, by the language each is
 * read in, so they can load before it does. An English-only page reads its
 * own from British English, under any language's header.
 */
export const catalogsForPath = (locale: LocaleCode, pathname: string): [LocaleCode, Namespace[]][] => {
  const path = trimSlash(decoded(pathname))
  if (path === localizePath('/', locale)) return [[locale, homeNamespaces]]
  const page = pages.find((entry) => localizePath(entry.path, locale) === path)
  if (page && isEnglishOnlyPage(page)) return [[locale, ['common']], [DEFAULT_LOCALE, page.namespaces]]
  return [[locale, ['common', ...(page?.namespaces ?? [])]]]
}

export const SiteRoutes = ({ locale }: { locale: LocaleCode }) => (
  <LocaleProvider code={locale}>
    <LandingTeamsProvider apiOrigin={apiOrigin}>
      <ScrollToLocation />
      {/* No Suspense boundary: a boundary would hydrate its content in a later
          pass, after the provider's effects have run, and the header would no
          longer match its prerendered markup. Everything the first render needs
          is loaded before hydration; a later move between pages runs in a
          router transition, which keeps the old page up while a catalog loads. */}
      <Routes>
        <Route element={<Located path="/"><App apiOrigin={apiOrigin} /></Located>} path={localizePath('/', locale)} />
        {pages.map((page) => (
          <Route
            element={<Located path={page.path}><PageShell page={page} /></Located>}
            key={page.path}
            path={localizePath(page.path, locale)}
          />
        ))}
        <Route element={<Located path={null}><NotFound /></Located>} path="*" />
      </Routes>
    </LandingTeamsProvider>
  </LocaleProvider>
)
