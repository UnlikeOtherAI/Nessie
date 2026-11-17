// Which of the two sites built from this package a document belongs to:
// nessie.works, for teams at work, or family.nessie.works, for families.
//
// The prerender writes each site its own tree of pages and marks every
// document with `data-site`, so a page never has to work out where it is from
// its address. The dev server's bare template carries no mark; there
// `VITE_NESSIE_SITE=family` selects the family site.
//
// A site may be published in fewer languages than the package has. Its
// languages, and the catalogs and addresses that exist only in them, are
// declared once in `i18n/site-languages.json`, which the translation check
// reads too (`scripts/lint-translations.mjs`).

import { LOCALES, type Locale, type LocaleCode } from './i18n/locales'
import siteLanguages from './i18n/site-languages.json'

export type Site = 'main' | 'family'

export const SITES: readonly Site[] = ['main', 'family']

export const isSite = (value: unknown): value is Site => value === 'main' || value === 'family'

const familyCodes: readonly string[] = siteLanguages.family.locales

/** The languages a site is published in, in the package's own order. */
export const siteLocales = (site: Site): readonly Locale[] =>
  (site === 'family' ? LOCALES.filter((locale) => familyCodes.includes(locale.code)) : LOCALES)

export const siteHasLocale = (site: Site, code: LocaleCode): boolean =>
  siteLocales(site).some((locale) => locale.code === code)

/** The site the document in the browser was rendered for. */
export const siteOfDocument = (): Site => {
  const declared = document.documentElement.dataset.site
  if (isSite(declared)) return declared
  const configured = import.meta.env.VITE_NESSIE_SITE
  return isSite(configured) ? configured : 'main'
}
