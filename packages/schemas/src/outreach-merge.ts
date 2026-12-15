import { z } from 'zod'
import type { CrmField } from './comms-crm-records.js'

/** Native values that can be inserted as wording without serializing a structured record. */
export const isOutreachCrmField = (field: Pick<CrmField, 'type'>): boolean => [
  'text', 'textarea', 'number', 'decimal', 'boolean', 'date', 'datetime', 'email', 'phone', 'url',
  'select', 'personal_name',
].includes(field.type)

/**
 * Merge fields in an outreach message (docs/standards/outreach.md → "Merge
 * fields"). `{{key}}` names one value per recipient; the braces are doubled so
 * a message can quote an email signature's single-brace `{KEY}` verbatim.
 * Parsing is structural — the braces and the key's spelling — and never reads
 * what the message says.
 */

export const OUTREACH_MERGE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/u
export const OutreachMergeKeySchema = z.string().regex(OUTREACH_MERGE_KEY_PATTERN,
  'A field key is lowercase letters, digits and underscores, starting with a letter.')
export type OutreachMergeKey = z.infer<typeof OutreachMergeKeySchema>

/** Keys every recipient has without a template declaring them: their name as the send knows it. */
export const OUTREACH_BUILTIN_MERGE_KEYS = ['first_name', 'name'] as const

/**
 * Where a template's field is filled from: the recipient's name, a CRM
 * attribute read in the audience pass as the person sending, or a value the
 * batch or each recipient supplies.
 */
export const OutreachMergeFieldSourceSchema = z.union([
  z.literal('contact:first_name'),
  z.literal('contact:name'),
  z.literal('custom'),
  z.string().regex(/^crm:[A-Za-z0-9_.-]{1,80}$/u),
])
export type OutreachMergeFieldSource = z.infer<typeof OutreachMergeFieldSourceSchema>

export const OutreachMergeFieldSchema = z.object({
  key: OutreachMergeKeySchema,
  label: z.string().trim().min(1).max(60),
  source: OutreachMergeFieldSourceSchema,
}).strict()
export type OutreachMergeField = z.infer<typeof OutreachMergeFieldSchema>

/** One recipient's merge values, by key. */
export const OutreachMergeValuesSchema = z.record(OutreachMergeKeySchema, z.string().max(500))
export type OutreachMergeValues = z.infer<typeof OutreachMergeValuesSchema>

const TOKEN = /\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}/gu
const ANY_TOKEN = /\{\{([^{}]*)\}\}/gu

/** The keys a text names, each once, in the order they first appear. */
export const outreachMergeKeys = (text: string): string[] => {
  const keys: string[] = []
  for (const match of text.matchAll(TOKEN)) {
    const key = match[1]!
    if (!keys.includes(key)) keys.push(key)
  }
  return keys
}

/**
 * Double-braced spans that are not a field a recipient can be given —
 * `{{First Name}}`, `{{ }}` — so a message is refused before one goes out
 * with the braces still in it.
 */
export const outreachMalformedTokens = (text: string): string[] => {
  const malformed: string[] = []
  for (const match of text.matchAll(ANY_TOKEN)) {
    if (!OUTREACH_MERGE_KEY_PATTERN.test(match[1]!.trim()) && !malformed.includes(match[0])) {
      malformed.push(match[0])
    }
  }
  return malformed
}

/**
 * A message written in the rich email editor comes back as Markdown, which
 * escapes the underscore in `{{first_name}}` (`{{first\_name}}`); this puts
 * every field that is a key once unescaped back to its one spelling.
 */
export const normalizeOutreachTokens = (text: string): string =>
  text.replace(ANY_TOKEN, (match, inner: string) => {
    const key = inner.replace(/\\(?=[_*])/gu, '').trim()
    return OUTREACH_MERGE_KEY_PATTERN.test(key) ? `{{${key}}}` : match
  })

/** Whether two texts name exactly the same fields: a translation must keep every one and invent none. */
export const sameOutreachMergeKeys = (left: string, right: string): boolean => {
  const a = [...outreachMergeKeys(left)].sort()
  const b = [...outreachMergeKeys(right)].sort()
  return a.length === b.length && a.every((key, index) => key === b[index])
}

export type OutreachMergeResult =
  | { ok: true; text: string }
  /** A value the text needs is absent or blank: the recipient is skipped rather than sent "Dear ,". */
  | { missing: string[]; ok: false }

export const mergeOutreachText = (text: string, values: Readonly<Record<string, string | undefined>>):
OutreachMergeResult => {
  const missing = outreachMergeKeys(text).filter((key) => !values[key]?.trim())
  if (missing.length > 0) return { missing, ok: false }
  return { ok: true, text: text.replace(TOKEN, (_match, key: string) => values[key]!.trim()) }
}

/**
 * The first word of a name, for `{{first_name}}`: the recipient's own given
 * name when the CRM holds one, else what comes before the first space of the
 * name the send addresses them by. A structural split, not a judgement.
 */
export const outreachFirstName = (name: string): string => name.trim().split(/\s+/u)[0] ?? ''
