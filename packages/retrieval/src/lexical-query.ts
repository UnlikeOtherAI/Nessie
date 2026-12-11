import { parseEntityPath, parseEntityRef, SEARCH_KINDS, type EntityRef, type SearchKind } from '@nessie/schemas'

/**
 * Words in any script. The ASCII-only tokenizer this replaces dropped every
 * letter outside a–z, so "přihlášení" searched for "p", "ihl" and "en".
 * Nothing here detects a language: the same rule applies to every query.
 */
const WORD = /[\p{L}\p{M}\p{N}]+/gu
const MAX_TERMS = 12
const MAX_EXACT = 5
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const normalizeSearchText = (value: string): string =>
  value.normalize('NFC').replace(/\s+/g, ' ').trim()

/** The distinct lower-cased words of a text, in order, at most twelve. */
export const searchTerms = (text: string): string[] => {
  const terms: string[] = []
  for (const match of normalizeSearchText(text).toLowerCase().matchAll(WORD)) {
    const term = match[0]
    if (!terms.includes(term)) terms.push(term)
    if (terms.length === MAX_TERMS) break
  }
  return terms
}

/**
 * Every word as a prefix, all required, for `to_tsquery('simple', …)`. A term
 * holds only letters, marks and digits, so it needs no escaping.
 */
export const buildLexicalTsQuery = (text: string): string | null => {
  const terms = searchTerms(text)
  return terms.length > 0 ? terms.map((term) => `${term}:*`).join(' & ') : null
}

export type ExactReferences = {
  /** Bare UUIDs: offered to every kind, each of which admits them as it admits any hit. */
  anyKind: string[]
  /** `<kind>:<id>` references, offered only to that kind. */
  byKind: Partial<Record<SearchKind, string[]>>
  /** The text with the exact references taken out, for the lexical arm. */
  remainder: string
}

const isSearchRef = (ref: EntityRef): boolean =>
  (SEARCH_KINDS as readonly string[]).includes(ref.kind)

/** Exact references named in a query: a bare UUID, `<kind>:<id>`, or a pasted Nessie link. */
export const parseExactReferences = (text: string): ExactReferences => {
  const anyKind: string[] = []
  const byKind: Partial<Record<SearchKind, string[]>> = {}
  const rest: string[] = []
  let found = 0
  for (const token of normalizeSearchText(text).split(' ')) {
    if (found < MAX_EXACT && UUID.test(token)) {
      anyKind.push(token.toLowerCase())
      found += 1
      continue
    }
    const ref = found < MAX_EXACT
      ? parseEntityRef(token) ?? parseEntityPath(token)?.ref ?? null
      : null
    if (ref && isSearchRef(ref)) {
      const kind = ref.kind as SearchKind
      byKind[kind] = [...(byKind[kind] ?? []), ref.id]
      found += 1
      continue
    }
    if (token) rest.push(token)
  }
  return { anyKind, byKind, remainder: rest.join(' ') }
}
