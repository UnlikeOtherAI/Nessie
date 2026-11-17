// Which of the two sites built from this package a document belongs to:
// nessie.works, for teams at work, or family.nessie.works, for families.
//
// The prerender writes each site its own tree of pages and marks every
// document with `data-site`, so a page never has to work out where it is from
// its address. The dev server's bare template carries no mark; there
// `VITE_NESSIE_SITE=family` selects the family site.

export type Site = 'main' | 'family'

export const SITES: readonly Site[] = ['main', 'family']

export const isSite = (value: unknown): value is Site => value === 'main' || value === 'family'

/** The site the document in the browser was rendered for. */
export const siteOfDocument = (): Site => {
  const declared = document.documentElement.dataset.site
  if (isSite(declared)) return declared
  const configured = import.meta.env.VITE_NESSIE_SITE
  return isSite(configured) ? configured : 'main'
}
