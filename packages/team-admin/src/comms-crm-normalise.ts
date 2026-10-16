import { normalizeAddress } from '@nessie/agent-mail'

/**
 * CRM values compared with channel identity keys
 * (contact-identities/suggestions.md §1). A record's email is normalised as an
 * email identity's key is; a record's phone is normalised to the E.164 form a
 * WhatsApp identity's key carries. Nothing is guessed: a number without a
 * country code is refused rather than given one.
 */

/** Spaces, dots, dashes and parentheses go; `00` becomes `+`; no `+`, no number. */
export const normaliseCrmPhone = (raw: string | null | undefined): string | null => {
  if (!raw) return null
  let value = raw.trim().replace(/[\s.()-]/g, '')
  if (value.startsWith('00')) value = `+${value.slice(2)}`
  if (!/^\+\d{4,15}$/.test(value)) return null
  return value
}

export const normaliseCrmEmail = (raw: string | null | undefined): string | null =>
  normalizeAddress(raw)

const distinct = (values: Array<string | null>): string[] =>
  [...new Set(values.filter((value): value is string => value !== null))]

export const normaliseCrmPhones = (raw: Array<string | null | undefined>): string[] =>
  distinct(raw.map(normaliseCrmPhone))

export const normaliseCrmEmails = (raw: Array<string | null | undefined>): string[] =>
  distinct(raw.map(normaliseCrmEmail))
