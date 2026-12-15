// Which site a page is drawn for, for the parts both sites share: the
// language menu lists only the site's own languages, and the automatic
// language choice never sends a reader to one the site is not published in.

import { createContext, useContext, type ReactNode } from 'react'

import type { Locale } from './i18n/locales'
import { siteLocales, type Site } from './site'

const SiteContext = createContext<Site>('main')

export const SiteProvider = ({ children, site }: { children: ReactNode; site: Site }) => (
  <SiteContext.Provider value={site}>{children}</SiteContext.Provider>
)

export const useSite = (): Site => useContext(SiteContext)

/** The languages the site being read is published in. */
export const useSiteLocales = (): readonly Locale[] => siteLocales(useContext(SiteContext))
