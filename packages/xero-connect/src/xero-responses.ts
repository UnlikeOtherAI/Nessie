/**
 * Reading what Xero answers: its validation messages, per-record outcomes,
 * dates and amounts. Everything a model sees is rebuilt here field by field
 * from the parts it can act on — never a raw body and never a header.
 */

export type JsonRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const MAX_MESSAGES = 5
const MAX_MESSAGE_LENGTH = 300

const clean = (value: string): string =>
  value.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_LENGTH)

const messagesIn = (errors: unknown): string[] =>
  Array.isArray(errors)
    ? errors.flatMap((error) => {
      if (!isRecord(error)) return []
      const text = typeof error.Message === 'string' ? error.Message : error.Description
      return typeof text === 'string' && text.trim() !== '' ? [clean(text)] : []
    })
    : []

/**
 * Xero's own words for why it refused something, deduplicated and bounded:
 * a 400's `Elements[].ValidationErrors[]`, a record's `ValidationErrors[]`,
 * or the exception's `Message`.
 */
export const validationMessages = (data: unknown): string[] => {
  if (!isRecord(data)) return []
  const elements = Array.isArray(data.Elements) ? data.Elements : []
  const messages = [
    ...elements.flatMap((element) => (isRecord(element) ? messagesIn(element.ValidationErrors) : [])),
    ...messagesIn(data.ValidationErrors),
  ]
  if (messages.length === 0 && typeof data.Message === 'string' && data.Message.trim() !== '') {
    messages.push(clean(data.Message))
  }
  return [...new Set(messages)].slice(0, MAX_MESSAGES)
}

/** One sentence for a failed call, in words a model can act on. */
export const describeXeroFailure = (status: number, data: unknown): string => {
  if (status === 400) {
    const messages = validationMessages(data)
    return messages.length > 0
      ? `Xero refused the request: ${messages.join(' ')}`
      : 'Xero refused the request (HTTP 400).'
  }
  if (status === 403) {
    return 'Xero refused access (HTTP 403): this connection may not do that for this organisation.'
  }
  if (status === 404) return 'Xero has no such record (HTTP 404).'
  if (status >= 300 && status < 400) {
    return `Xero answered with a redirect (HTTP ${status}), which Nessie does not follow.`
  }
  if (status >= 500) return `Xero is having trouble (HTTP ${status}). Try again later.`
  return `Xero answered HTTP ${status}.`
}

/** One record of a `summarizeErrors=false` write: created, or refused with Xero's reasons. */
export type XeroRecordOutcome =
  | { ok: true; record: JsonRecord; warnings: string[] }
  | { ok: false; errors: string[] }

export const readRecordOutcome = (record: unknown): XeroRecordOutcome => {
  if (!isRecord(record)) return { ok: false, errors: ['Xero returned no result for this record.'] }
  const failed = record.StatusAttributeString === 'ERROR' || record.HasErrors === true
  if (failed) {
    const errors = messagesIn(record.ValidationErrors)
    return { ok: false, errors: errors.length > 0 ? errors : ['Xero refused this record.'] }
  }
  return { ok: true, record, warnings: messagesIn(record.Warnings) }
}

export const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

export const amount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const MS_DATE = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/

/**
 * A Xero date as `YYYY-MM-DD`: its `DateString` twin when present, else the
 * `/Date(ms+0000)/` form its JSON uses.
 */
export const xeroDate = (record: JsonRecord, field: string): string | null => {
  const twin = record[`${field}String`]
  if (typeof twin === 'string' && /^\d{4}-\d{2}-\d{2}/.test(twin)) return twin.slice(0, 10)
  const raw = record[field]
  if (typeof raw !== 'string') return null
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10)
  const match = MS_DATE.exec(raw)
  if (!match) return null
  return new Date(Number(match[1])).toISOString().slice(0, 10)
}

/** The objects of the array under `key`, or none. */
export const listOf = (data: unknown, key: string): JsonRecord[] => {
  if (!isRecord(data)) return []
  const list: unknown = data[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}
