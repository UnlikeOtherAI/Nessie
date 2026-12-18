/**
 * Finding the part of the guide, and the page of the app, that answers a
 * question. The question arrives as a short English query an agent or a
 * program wrote; this only ranks text by the words it shares, and decides
 * nothing about what somebody meant. Pure, so it is measured against the
 * published guide without a server (`test/nessie-help-search.test.ts`).
 */
export type Searchable<T> = {
  item: T
  /** Text by weight: a word in a heading says more about a section than one in its body. */
  fields: ReadonlyArray<readonly [text: string, weight: number]>
}

type Entry<T> = { item: T; terms: Map<string, number>; length: number }
export type SearchIndex<T> = { entries: Entry<T>[]; averageLength: number; documentsWith: Map<string, number> }

/** Scripts written without spaces are read in pairs of characters. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u

export const wordsOf = (text: string): string[] => {
  const folded = text.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
  return (folded.match(/[\p{Letter}\p{Number}]+/gu) ?? []).flatMap((run) => {
    if (!UNSPACED.test(run) || run.length < 3) return [run]
    return Array.from({ length: run.length - 1 }, (_, at) => run.slice(at, at + 2))
  })
}

/** Words an English question is built with; they say nothing about its subject. */
const STRUCTURE = new Set(('a an and any are at be by can do does for from get how i in into is it its me my of on or our '
  + 'some that the their them this to up want was we what when where which who will with you your').split(' '))

const BM25_SATURATION = 1.2
const BM25_LENGTH = 0.6

export const buildSearchIndex = <T>(documents: ReadonlyArray<Searchable<T>>): SearchIndex<T> => {
  const documentsWith = new Map<string, number>()
  const entries = documents.map(({ item, fields }) => {
    const terms = new Map<string, number>()
    let length = 0
    for (const [text, weight] of fields) {
      for (const word of wordsOf(text)) {
        terms.set(word, (terms.get(word) ?? 0) + weight)
        length += 1
      }
    }
    for (const word of terms.keys()) documentsWith.set(word, (documentsWith.get(word) ?? 0) + 1)
    return { item, terms, length }
  })
  const total = entries.reduce((sum, entry) => sum + entry.length, 0)
  return { entries, averageLength: total / Math.max(1, entries.length), documentsWith }
}

/**
 * How far an indexed word answers a searched one: itself fully, another form of
 * it partly. Forms share their beginning ("invite", "inviting"), which
 * holds across the guide's inflected languages without a stemmer for each.
 */
const likeness = (searched: string, indexed: string): number => {
  if (searched === indexed) return 1
  const shorter = Math.min(searched.length, indexed.length)
  if (shorter < 4) return 0
  let shared = 0
  while (shared < shorter && searched[shared] === indexed[shared]) shared += 1
  return shared >= 4 && shared / Math.max(searched.length, indexed.length) >= 0.65 ? 0.6 : 0
}

export type SearchHit<T> = { item: T; score: number }

export const search = <T>(index: SearchIndex<T>, query: string): SearchHit<T>[] => {
  const asked = [...new Set(wordsOf(query))]
  const subject = asked.filter((word) => !STRUCTURE.has(word))
  const scores = new Map<Entry<T>, { gained: number; covered: number }>()
  let covering = 0
  for (const searched of subject.length > 0 ? subject : asked) {
    const forms = [...index.documentsWith.keys()]
      .map((word) => ({ word, likeness: likeness(searched, word) }))
      .filter((form) => form.likeness > 0)
    // One searched word counts once for a section, by its best form there, and
    // its rarity is that of the word with all its forms.
    const best = new Map<Entry<T>, number>()
    for (const entry of index.entries) {
      for (const form of forms) {
        const frequency = (entry.terms.get(form.word) ?? 0) * form.likeness
        if (frequency > (best.get(entry) ?? 0)) best.set(entry, frequency)
      }
    }
    if (best.size === 0) continue
    const rarity = Math.log(1 + (index.entries.length - best.size + 0.5) / (best.size + 0.5))
    covering += rarity
    for (const [entry, frequency] of best) {
      const length = 1 - BM25_LENGTH + BM25_LENGTH * (entry.length / Math.max(1, index.averageLength))
      const gained = rarity * (frequency * (BM25_SATURATION + 1)) / (frequency + BM25_SATURATION * length)
      const score = scores.get(entry) ?? { gained: 0, covered: 0 }
      scores.set(entry, { gained: score.gained + gained, covered: score.covered + rarity })
    }
  }
  // Text about the whole question comes before text that repeats one word of it.
  return [...scores]
    .map(([entry, { gained, covered }]) => ({ item: entry.item, score: gained * (0.4 + 0.6 * covered / covering) }))
    .sort((left, right) => right.score - left.score)
}
