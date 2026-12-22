import { z } from 'zod'

/**
 * A ticket's key: its project's abbreviation and its number in that project,
 * `ERP-42` (docs/standards/ticket-numbers-and-dependencies.md). The key is put
 * together when a ticket is read and stored nowhere, so changing an
 * abbreviation renames every key at once and no id, link or history with it.
 */
export const PROJECT_ABBREVIATION_MAX = 10
export const PROJECT_ABBREVIATION_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/

/** What a person or a program types for one: trimmed and upper-cased, then checked. */
export const ProjectAbbreviationSchema = z.string().trim().toUpperCase().regex(
  PROJECT_ABBREVIATION_PATTERN,
  'An abbreviation is 2 to 10 letters or digits, A to Z and 0 to 9, starting with a letter.',
)

/** Null for a ticket with no number: one in no project. */
export const ticketKey = (
  abbreviation: string | null | undefined,
  number: number | null | undefined,
): string | null => (abbreviation && number ? `${abbreviation}-${number}` : null)

export type TicketReference = { abbreviation: string | null; number: number }

const TICKET_REFERENCE = /^(?:([A-Z][A-Z0-9]{1,9})-|#)?([0-9]{1,9})$/i

/**
 * A whole search text that names a ticket by number: `42`, `#42` or `ERP-42`,
 * in any case. Null for anything else, a key inside a longer text included.
 */
export const parseTicketReference = (text: string): TicketReference | null => {
  const match = TICKET_REFERENCE.exec(text.trim())
  const number = Number(match?.[2])
  if (!match || !Number.isSafeInteger(number) || number < 1) return null
  return { abbreviation: match[1]?.toUpperCase() ?? null, number }
}
