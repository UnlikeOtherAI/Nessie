import { keyedDigest, keyedDigestMatches, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { TableRecordsQuery } from '@nessie/schemas'

import { TeamDataRefusalError } from '../errors.js'
import type { TableCatalog } from '../types.js'
import type { RecordsPosition } from './compile.js'

// The records cursor: a keyset position (the last row's order values and id)
// and the anchor relative time read on the first page, signed with a keyed
// digest under the deployment's at-rest key ring and bound to the query it
// came from. A cursor that was changed, or is used with another query, is
// refused; it is never restarted at page one.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

export const TABLE_QUERY_CURSOR_PURPOSE = 'team-data.query-cursor'
/** The query schema's limit on `cursor`. */
export const TABLE_QUERY_CURSOR_MAX_LENGTH = 4_096

export type QueryCursor = RecordsPosition & { anchor: string }

type Payload = { v: 1; a: string; i: string; k: (string | null)[] | null }

/** JSON with object keys sorted, so two equal queries give one string. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** What a cursor is bound to: the table and the query, without its own cursor. */
const binding = (query: TableRecordsQuery, catalog: TableCatalog): string => {
  return canonical({ table: catalog.table.id, query: { ...query, cursor: undefined } })
}

const sign = (ring: EncryptionKeyRingInput, body: string, bound: string): string =>
  keyedDigest(ring, TABLE_QUERY_CURSOR_PURPOSE, `${body}\n${bound}`)

const invalid = (): TeamDataRefusalError => new TeamDataRefusalError({
  code: 'invalid_cursor',
  path: '/cursor',
  message: 'This cursor does not belong to this query. Send the query without "cursor" to start from the first page.',
})

const encodePayload = (payload: Payload): string => Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')

/**
 * A cursor for the page after `position`. When the order values make it too
 * long for the schema, it carries the row id alone and the next page reads
 * the values from that row.
 */
export const encodeQueryCursor = (
  ring: EncryptionKeyRingInput, query: TableRecordsQuery, catalog: TableCatalog, position: QueryCursor,
): string => {
  const bound = binding(query, catalog)
  const make = (values: (string | null)[] | null): string => {
    const body = encodePayload({ v: 1, a: position.anchor, i: position.id, k: values })
    return `${body}.${sign(ring, body, bound)}`
  }
  const full = make(position.values ? [...position.values] : null)
  if (full.length <= TABLE_QUERY_CURSOR_MAX_LENGTH) return full
  const byRow = make(null)
  if (byRow.length > TABLE_QUERY_CURSOR_MAX_LENGTH) throw new Error('[team-data] a row id too long for a cursor')
  return byRow
}

const isPayload = (value: unknown): value is Payload => {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return payload.v === 1 && typeof payload.a === 'string' && !Number.isNaN(Date.parse(payload.a))
    && typeof payload.i === 'string' && payload.i.length > 0
    && (payload.k === null || (Array.isArray(payload.k)
      && payload.k.every((item) => item === null || typeof item === 'string')))
}

/** The position a cursor carries, or `invalid_cursor` for one that was changed or belongs to another query. */
export const decodeQueryCursor = (
  ring: EncryptionKeyRingInput, query: TableRecordsQuery, catalog: TableCatalog, cursor: string,
): QueryCursor => {
  const dot = cursor.indexOf('.')
  if (dot <= 0) throw invalid()
  const body = cursor.slice(0, dot)
  const digest = cursor.slice(dot + 1)
  if (!keyedDigestMatches(ring, TABLE_QUERY_CURSOR_PURPOSE, `${body}\n${binding(query, catalog)}`, digest)) {
    throw invalid()
  }
  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch (error) {
    throw new TeamDataRefusalError(invalid().refusal, { cause: error })
  }
  if (!isPayload(payload)) throw invalid()
  return { anchor: payload.a, id: payload.i, values: payload.k }
}
