// The site's routes, for one language at a time.
//
// Every page exists once per language, at that language's own address
// (`i18n/paths.tsx`), and is prerendered to static HTML at build time
// (`scripts/prerender.mjs`): nginx serves each one as a file, so a crawler
// reads the words without running anything. The browser then adopts the
// markup and the router takes over for moves within the same language; a
// move to another language is a fresh page with its own `<html lang>`.
import { useEffect, type ReactNode } from 'react'
import { Route, Routes } from 'react-router-dom'

import { App, homeNamespaces } from './App'
import { familyNotFoundNamespaces, familyPages, FamilyNotFound } from './family/pages'
import type { Namespace } from './i18n/catalog'
import { LanguageRedirect } from './i18n/LanguageRedirect'
import { CanonicalPath, LocaleProvider } from './i18n/locale-context'
import type { LocaleCode } from './i18n/locales'
import { localizePath } from './i18n/paths'
import { LandingTeamsProvider } from './signed-in-teams/use-landing-teams'
import { ForwardMovedSection } from './pages/moved-sections'
import { NotFound } from './pages/not-found'
import { pages } from './pages/registry'
import { PageShell, ScrollToLocation } from './pages/shell'
import type { Site } from './site'
import { SiteProvider, useSite } from './site-context'
import { classifyWebPage, trackWebEvent, webMixpanel } from './lib/mixpanel-analytics'
import { DEFAULT_LOCALE } from './i18n/locales'
import { useLocale } from './i18n/locale-context'

// Where the signed-in team list and the visitor's region are read from.
// Production builds take the default; a local run points it at its own API.
export const apiOrigin = import.meta.env.VITE_NESSIE_API_ORIGIN ?? 'https://api.nessie.works'

const WebMixpanelPageTracker = ({ path }: { path: string | null }) => {
  const site = useSite()
  const { code } = useLocale()
  useEffect(() => {
    if (!webMixpanel.isConfigured()) return
    trackWebEvent(
      'site.page_viewed',
      {
        site_page: classifyWebPage(path, site),
        site_variant: site,
        has_locale_prefix: code !== DEFAULT_LOCALE,
      },
      site,
    )
  }, [code, path, site])
  return null
}

/** A route's content, told which page it is in every language, with the automatic language selection. */
const Located = ({ children, path }: { children: ReactNode; path: string | null }) => (
  <CanonicalPath path={path}>
    {children}
    <WebMixpanelPageTracker path={path} />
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
 * read in, so they can load before it does.
 */
export const catalogsForPath = (
  locale: LocaleCode,
  pathname: string,
  site: Site = 'main',
): [LocaleCode, Namespace[]][] => {
  const path = trimSlash(decoded(pathname))
  if (site === 'family') {
    const familyPage = familyPages.find((entry) => localizePath(entry.path, locale) === path)
    return [[locale, familyPage ? ['common', ...familyPage.namespaces] : familyNotFoundNamespaces]]
  }
  if (path === localizePath('/', locale)) return [[locale, homeNamespaces]]
  const page = pages.find((entry) => localizePath(entry.path, locale) === path)
  return [[locale, ['common', 'pageMeta', ...(page?.namespaces ?? [])]]]
}

/** family.nessie.works: its own root page and addresses, in the same languages. */
const FamilyRoutes = ({ locale }: { locale: LocaleCode }) => (
  <>
    <ScrollToLocation />
    <Routes>
      {familyPages.map((page) => (
        <Route
          element={<Located path={page.path}><page.Component /></Located>}
          key={page.path}
          path={localizePath(page.path, locale)}
        />
      ))}
      <Route element={<Located path={null}><FamilyNotFound /></Located>} path="*" />
    </Routes>
  </>
)

const MainRoutes = ({ locale }: { locale: LocaleCode }) => (
  <LandingTeamsProvider apiOrigin={apiOrigin}>
    <ScrollToLocation />
    <ForwardMovedSection locale={locale} />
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
)

export const SiteRoutes = ({ locale, site = 'main' }: { locale: LocaleCode; site?: Site }) => (
  <SiteProvider site={site}>
    <LocaleProvider code={locale}>
      {site === 'family' ? <FamilyRoutes locale={locale} /> : <MainRoutes locale={locale} />}
    </LocaleProvider>
  </SiteProvider>
)
