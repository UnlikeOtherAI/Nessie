import { parseExactReferences, searchTerms, type GeneratorQuery } from '@nessie/retrieval'
import type { SearchPassage } from '@nessie/schemas'

/**
 * Finding a named thing — a person, an agent, a project — among rows the
 * viewer is already admitted to (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5).
 *
 * The rows are one team's: its roster, its agents, its projects. A roster
 * lives in UnlikeOtherAI rather than in this database, so the match runs over
 * the admitted rows in memory for all three, one rule for every kind. A row the
 * viewer may not see is never read here, so it cannot change which rows come
 * back, their order, or whether there are more.
 *
 * Each word of the query must start a word of the row, compared without case
 * or diacritics in any script: "jiri" finds "Jiří", "анна" finds "Анна". An
 * agent or shared-search caller (`'any'`, the default) keeps a row that matches
 * at least one word and ranks a row matching more distinct words first; a
 * picker (`'all'`) keeps every word required. Only when no row matches by its
 * words do near words count, so a misspelt or shortened name ("Lovelce",
 * "Ondra") still finds its row but never reorders real word matches. Exact
 * references (`person:<id>`, a bare id) lead. Nothing here reads what a word
 * means; a nickname or another script's spelling is the asker's to resolve.
 */

export type NameField = {
  field: Extract<SearchPassage['field'], 'name' | 'email' | 'role' | 'description'>
  text: string | null
}

/** The thing's id and its searchable fields, its name first. */
export type NamedRow = { id: string; fields: readonly NameField[] }

export type NameMatch<T> = { row: T; exact: boolean; passage: SearchPassage | null }

const FOLDED_LETTERS: Readonly<Record<string, string>> = {
  ł: 'l', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i',
}
const UNDECOMPOSED = /[łøđðþßæœı]/g
const MARKS = /\p{M}+/gu
const FOLDED_WORD = /[\p{L}\p{N}]+/gu
const SOURCE_WORD = /[\p{L}\p{M}\p{N}]+/gu
const PASSAGE_LENGTH = 180
const PASSAGE_MAX = 400

/** Lower case without diacritics, in any script. */
export const foldName = (value: string): string => value.normalize('NFKD').replace(MARKS, '').toLowerCase()
  .replace(UNDECOMPOSED, (letter) => FOLDED_LETTERS[letter] ?? letter)

const foldedWords = (value: string): string[] => foldName(value).match(FOLDED_WORD) ?? []

/** The query's words, folded; exact references are not words. */
export const nameQueryTerms = (text: string): string[] => [...new Set(
  searchTerms(parseExactReferences(text).remainder).flatMap(foldedWords),
)]

/** Whether the query names anything: a word, or an exact reference. Nothing is read otherwise. */
export const hasNameQuery = (query: Pick<GeneratorQuery, 'text' | 'exactIds'>): boolean =>
  query.exactIds.length > 0 || nameQueryTerms(query.text).length > 0

/** Optimal string alignment distance: insertions, deletions, substitutions and one-step transpositions. */
const editDistance = (a: string, b: string): number => {
  let before: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2]! + 1)
      current.push(best)
    }
    before = previous
    previous = current
  }
  return previous[b.length]!
}

/** How far a word may be from what was typed: none for short words, two for long ones. */
const allowedEdits = (term: string): number => term.length >= 8 ? 2 : term.length >= 4 ? 1 : 0

/** A word, or the start of one, within the allowed edits of the term. */
const isNearWord = (term: string, word: string): boolean => {
  const edits = allowedEdits(term)
  if (edits === 0) return false
  const longest = Math.min(word.length, term.length + edits)
  for (let length = Math.max(1, term.length - edits); length <= longest; length += 1) {
    if (editDistance(term, word.slice(0, length)) <= edits) return true
  }
  return false
}

/** 3 a whole word, 2 the start of a word, 1 near a word (only when asked), 0 none. */
const strength = (term: string, words: readonly string[], near: boolean): number => {
  let best = 0
  for (const word of words) {
    if (word === term) return 3
    if (word.startsWith(term)) best = 2
    else if (near && best === 0 && isNearWord(term, word)) best = 1
  }
  return best
}

export type NameSearchMode = 'any' | 'all'

type Scored<T> = {
  row: T; id: string; exact: boolean; coverage: number; score: number; sortName: string; field: NameField | null
}

/** The field's text where the first matched word is, cut short around it when long. */
const passageOf = (field: NameField | null, terms: readonly string[]): SearchPassage | null => {
  const text = field?.text?.normalize('NFC').trim()
  if (!field || !text) return null
  if (text.length <= PASSAGE_LENGTH) return { text, field: field.field, label: null }
  const at = [...text.matchAll(SOURCE_WORD)]
    .find((word) => terms.some((term) => foldName(word[0]).startsWith(term)))?.index ?? 0
  const start = Math.max(0, at - Math.floor(PASSAGE_LENGTH / 3))
  const end = Math.min(text.length, start + PASSAGE_LENGTH)
  const excerpt = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
  return { text: excerpt.slice(0, PASSAGE_MAX), field: field.field, label: null }
}

const score = <T>(
  row: T, named: NamedRow, terms: readonly string[], exact: boolean, near: boolean, mode: NameSearchMode,
): Scored<T> | null => {
  const fields = named.fields.map((field) => ({ field, words: field.text ? foldedWords(field.text) : [] }))
  const byField = new Array<number>(fields.length).fill(0)
  let total = 0
  let matchedTerms = 0
  for (const term of terms) {
    let best = 0
    fields.forEach(({ words }, index) => {
      // The name counts double: a name that starts with the word outranks an email or a role that does.
      const value = strength(term, words, near) * (index === 0 ? 2 : 1)
      byField[index] = (byField[index] ?? 0) + value
      best = Math.max(best, value)
    })
    if (best === 0 && !exact) {
      if (mode === 'all') return null
    } else {
      matchedTerms += 1
    }
    total += best
  }
  if (terms.length === 0 && !exact) return null
  if (mode === 'any' && matchedTerms === 0 && !exact) return null
  const top = byField.reduce((winner, value, index) => value > byField[winner]! ? index : winner, 0)
  return {
    row, id: named.id, exact, coverage: exact ? terms.length + 1 : matchedTerms, score: total,
    sortName: foldName(named.fields[0]?.text ?? ''),
    field: byField[top]! > 0 ? named.fields[top] ?? null : null,
  }
}

const compare = <T>(a: Scored<T>, b: Scored<T>): number =>
  Number(b.exact) - Number(a.exact) || b.coverage - a.coverage || b.score - a.score
  || (a.sortName < b.sortName ? -1 : a.sortName > b.sortName ? 1 : 0)
  || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * The admitted rows that match, best first, ties by name and then id, at most
 * `take`. Distinct-word coverage leads, then the field-weighted score. Words
 * first; near words only when no row matched by its words.
 */
export const matchNamedRows = <T>(
  rows: readonly T[],
  query: Pick<GeneratorQuery, 'text' | 'exactIds'>,
  describe: (row: T) => NamedRow,
  take: number,
  mode: NameSearchMode = 'any',
): NameMatch<T>[] => {
  const terms = nameQueryTerms(query.text)
  const exactIds = new Set(query.exactIds.map((id) => id.toLowerCase()))
  if (terms.length === 0 && exactIds.size === 0) return []
  const run = (near: boolean) => rows.flatMap((row) => {
    const named = describe(row)
    const scored = score(row, named, terms, exactIds.has(named.id.toLowerCase()), near, mode)
    return scored ? [scored] : []
  })
  let matched = run(false)
  if (terms.length > 0 && !matched.some((entry) => entry.score > 0)) matched = run(true)
  return matched.sort(compare).slice(0, take).map((entry) => ({
    row: entry.row,
    exact: entry.exact,
    passage: passageOf(entry.field, terms),
  }))
}
