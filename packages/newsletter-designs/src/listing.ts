import {
  UiLanguageSchema,
  newsletterDesignSlots,
  type NewsletterDesign,
  type NewsletterDesignCategory,
  type NewsletterDesignFontPair,
  type NewsletterStockIndustry,
  type NewsletterStockSlot,
  type UiLanguage,
} from '@nessie/schemas'

/**
 * A design as a list shows it, without its blocks: what it is called and is
 * for in every language, its colour schemes by id and leading colours, its
 * font pairs, the trades it suits and the picture places it fills.
 */
export type NewsletterDesignListing = {
  category: NewsletterDesignCategory
  copy: Record<UiLanguage, { name: string; summary: string }>
  fonts: NewsletterDesignFontPair[]
  id: string
  industries: NewsletterStockIndustry[]
  palettes: Array<{ accent: string; bold: string; id: string; page: string }>
  slots: NewsletterStockSlot[]
}

export const newsletterDesignListing = (design: NewsletterDesign): NewsletterDesignListing => ({
  category: design.category,
  copy: Object.fromEntries(UiLanguageSchema.options.map((language) => {
    const words = design.copy[language]
    return [language, { name: words.name, summary: words.summary }]
  })) as NewsletterDesignListing['copy'],
  fonts: design.fonts.map((pair) => ({ ...pair })),
  id: design.id,
  industries: [...design.industries],
  palettes: design.palettes.map(({ accent, bold, id, page }) => ({ accent, bold, id, page })),
  slots: newsletterDesignSlots(design),
})

/** Letters without their accents, in lower case, as words: "Přehled týdne" and "prehled tydne" are the same words. */
const wordsOf = (text: string): string[] => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en')
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** How many letters a word may be off by and still be the word meant: none when short, two when long. */
const slack = (word: string): number => (word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0)

/** Edit distance between two words (a swap of neighbours counts once), given up past `limit`. */
const distance = (one: string, other: string, limit: number): number => {
  if (Math.abs(one.length - other.length) > limit) return limit + 1
  let before: number[] = []
  let previous = Array.from({ length: other.length + 1 }, (_value, index) => index)
  for (let i = 1; i <= one.length; i += 1) {
    const row = [i]
    for (let j = 1; j <= other.length; j += 1) {
      const cost = one[i - 1] === other[j - 1] ? 0 : 1
      let best = Math.min((previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost)
      if (i > 1 && j > 1 && one[i - 1] === other[j - 2] && one[i - 2] === other[j - 1]) {
        best = Math.min(best, (before[j - 2] ?? 0) + 1)
      }
      row.push(best)
    }
    if (Math.min(...row) > limit) return limit + 1
    before = previous
    previous = row
  }
  return previous[other.length] ?? limit + 1
}

/** A word of the query is in the text when a word there starts with it, or is it give or take a typing slip. */
const wordFound = (word: string, words: readonly string[]): boolean => words.some((candidate) =>
  candidate.startsWith(word)
  || distance(word, candidate, slack(word)) <= slack(word)
  || (candidate.length > word.length && distance(word, candidate.slice(0, word.length), slack(word)) <= slack(word)))

/**
 * Whether a design answers a search: every word of it is in the design's name
 * or summary in some language, or its category, accents and a typing slip
 * aside. So "pozvanka", "invitaton" and "Einladung" all find the invitation,
 * whatever language the person reading the store has chosen. An empty search
 * finds everything.
 */
export const newsletterDesignMatches = (listing: NewsletterDesignListing, query: string): boolean => {
  const wanted = wordsOf(query)
  if (wanted.length === 0) return true
  const words = wordsOf([
    listing.id, listing.category,
    ...Object.values(listing.copy).flatMap((copy) => [copy.name, copy.summary]),
  ].join(' '))
  return wanted.every((word) => wordFound(word, words))
}
