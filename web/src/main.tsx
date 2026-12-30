import './lib/install-error-reporting'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { polyfillCountryFlagEmojis } from 'country-flag-emoji-polyfill'
import flagFont from 'country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url'
import '@fontsource-variable/geist'
import '@nessie/sign-in-surface/tokens.css'
import '@nessie/sign-in-surface/styles.css'
import { reportWebFault } from './lib/error-reporting'
import '@nessie/sign-in-surface/story.css'
import './i18n/sources'
import { loadNamespaces } from './i18n/catalog'
import { DEFAULT_LOCALE, isLocaleCode, localeFromPath } from './i18n/locales'
import { catalogsForPath, SiteRoutes } from './routes'
import { siteHasLocale, siteOfDocument } from './site'
import './styles.css'
import './family/family.css'
import './family/help.css'
import './i18n/language.css'
import './home/areas.css'
import './home/region-badge.css'
import './home/supporters.css'
import './pages/download/download.css'
import './pages/dictation.css'
import './pages/team-finance.css'
import './pages/docs-home.css'
import './pages/install-prompt.css'
import './pages/new-business/new-business.css'
import './pages/new-business/visuals.css'
import './pages/area-visuals/visuals.css'
import './pages/area-visuals/steps.css'

// Windows draws flag emoji as two letters; this adds a flag-only font there.
polyfillCountryFlagEmojis('Twemoji Country Flags', flagFont)

// The prerendered page names its own language; the dev server's bare
// template does not, so there the address decides.
const declared = document.documentElement.dataset.locale
const site = siteOfDocument()
const addressed = isLocaleCode(declared) ? declared : localeFromPath(window.location.pathname)
// An address in a language this site is not published in is not one of its pages.
const locale = siteHasLocale(site, addressed) ? addressed : DEFAULT_LOCALE

const start = async () => {
  // The words have to be in memory before React adopts the server's markup,
  // or the first render would differ from it.
  await Promise.all(catalogsForPath(locale, window.location.pathname, site)
    .map(([language, namespaces]) => loadNamespaces(language, namespaces)))
  const app = (
    <React.StrictMode>
      <BrowserRouter>
        <SiteRoutes locale={locale} site={site} />
      </BrowserRouter>
    </React.StrictMode>
  )
  const root = document.getElementById('root')!
  const reporters = {
    onUncaughtError: (error: unknown) => reportWebFault(error, 'react'),
    onCaughtError: (error: unknown) => reportWebFault(error, 'react-caught'),
    onRecoverableError: (error: unknown) => reportWebFault(error, 'react-recoverable'),
  }
  if (root.hasChildNodes()) ReactDOM.hydrateRoot(root, app, reporters)
  else ReactDOM.createRoot(root, reporters).render(app)
}

void start().catch((error: unknown) => { reportWebFault(error, 'react') })
