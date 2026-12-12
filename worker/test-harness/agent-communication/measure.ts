/**
 * Structural counts for a person comparing replies. They describe a reply's
 * shape; none of them decides what the reply means or whether it passes.
 */
import type { Measurements } from './types.js'

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
// A hex run counts only when it mixes digits and a–f letters, so plain numbers
// (dates, phone numbers, amounts) and English words spelled in a–f do not.
const HEX_RUN = /\b[0-9a-f]{8,}\b/gi
const LINK_TARGET = /\]\([^)\s]*(?:\s+"[^"]*")?\)/g
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** UUIDs and mixed hex runs of eight or more characters left in the text, outside Markdown link targets. */
export const bareIdentifiers = (text: string): string[] => {
  const visible = text.replace(LINK_TARGET, ']')
  const uuids = visible.match(UUID) ?? []
  const rest = visible.replace(UUID, ' ')
  const runs = (rest.match(HEX_RUN) ?? []).filter(run => /\d/.test(run) && /[a-f]/i.test(run))
  return [...uuids, ...runs]
}

/** Which of the case's own operation names the reply spells out, as whole identifiers. */
export const operationNamesIn = (text: string, names: readonly string[]): string[] =>
  [...new Set(names)].filter(name =>
    new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(name)}(?![A-Za-z0-9_])`).test(text)).sort()

export const measure = (text: string, operationNames: readonly string[]): Measurements => {
  const lines = text.split('\n')
  return {
    characters: text.length,
    words: text.split(/\s+/u).filter(Boolean).length,
    paragraphs: text.split(/\n\s*\n/u).filter(part => part.trim()).length,
    listLines: lines.filter(line => /^\s*(?:[-*+•]|\d+[.)])\s+\S/u.test(line)).length,
    boldLabels: (text.match(/\*\*[^*\n]+\*\*|__[^_\n]+__/gu) ?? []).length,
    headings: lines.filter(line => /^\s{0,3}#{1,6}\s+\S/u.test(line)).length,
    bareIdentifiers: bareIdentifiers(text),
    operationNames: operationNamesIn(text, operationNames),
  }
}
