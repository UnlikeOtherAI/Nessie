// Docs search ranking, apart from the search box so it can be tested without
// a browser (`test/docs-search.test.ts`). The index is the build's
// (`scripts/prerender.mjs`); this only reads it.

export type SearchSection = { id: string | null; heading: string; text: string }
export type SearchPage = {
  kind: 'docs' | 'article'; path: string; sections: SearchSection[]; title: string
  /** This edition's address, for a reader outside the site (an agent's `nessie_help`). */
  address?: string
}
export type SearchIndex = { pages: SearchPage[] }

export type SearchResult = { key: string; heading: string | null; snippet: string; title: string; to: string }

const MAX_RESULTS = 8
/** A page shows at most this many of its sections, so one long page cannot fill the list. */
const MAX_PER_PAGE = 3
const SNIPPET_RADIUS = 70

/** Case- and accent-insensitive, so "nastaveni" finds "nastavení". */
const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

const snippetAround = (text: string, folded: string, term: string) => {
  const at = folded.indexOf(term)
  if (at < 0) return text.slice(0, SNIPPET_RADIUS * 2)
  const start = Math.max(0, at - SNIPPET_RADIUS)
  const end = Math.min(text.length, at + term.length + SNIPPET_RADIUS)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

/**
 * Every word of the query must appear in the section, its heading or its
 * page's title. Titles weigh most, then headings, then the text; docs pages
 * rank above articles when they tie. Languages written without spaces still
 * match, because a term is found anywhere inside the folded text.
 */
export const searchIndex = (index: SearchIndex, query: string): SearchResult[] => {
  const terms = fold(query).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const scored: Array<SearchResult & { score: number }> = []
  for (const page of index.pages) {
    const title = fold(page.title)
    for (const [position, section] of page.sections.entries()) {
      const heading = fold(section.heading)
      const text = fold(section.text)
      let score = 0
      let matchedAll = true
      for (const term of terms) {
        const inTitle = title.includes(term)
        const inHeading = heading.includes(term)
        const inText = text.includes(term)
        if (!inTitle && !inHeading && !inText) {
          matchedAll = false
          break
        }
        score += (inTitle ? 5 : 0) + (inHeading ? 3 : 0) + (inText ? 1 : 0)
      }
      if (!matchedAll) continue
      // The page's opening section stands for the page itself.
      if (position === 0) score += 1
      if (page.kind === 'docs') score += 0.5
      const first = terms.find((term) => text.includes(term)) ?? terms[0]!
      scored.push({
        heading: position === 0 ? null : section.heading,
        key: `${page.path}#${section.id ?? position}`,
        score,
        snippet: snippetAround(section.text, text, first),
        title: page.title,
        to: section.id ? `${page.path}#${section.id}` : page.path,
      })
    }
  }
  const perPage = new Map<string, number>()
  return scored
    .sort((left, right) => right.score - left.score)
    .filter((result) => {
      const page = result.to.split('#')[0]!
      const seen = perPage.get(page) ?? 0
      perPage.set(page, seen + 1)
      return seen < MAX_PER_PAGE
    })
    .slice(0, MAX_RESULTS)
}

