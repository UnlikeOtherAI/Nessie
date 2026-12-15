import type { FastifyReply } from 'fastify'
import type { ZodType, ZodTypeDef } from 'zod'
import type { TableRefusal, TableRefusalCode } from '@nessie/schemas'
import { TableQueryRefusedError, TeamDataRefusalError } from '@nessie/team-data'

import { sendApiError } from '../../lib/api.js'

// Every `/api/v1/tables` refusal in the one shape: `error.code` is the refusal's
// code, `error.message` its sentence, `error.field` its JSON pointer,
// `error.details` the first refusal's other parts and `error.details.refusals`
// every refusal the call earned. The interface maps
// the code to its own sentence. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

/** Seconds a caller waits before asking again while the database is being created or is busy. */
const RETRY_AFTER_SECONDS = '2'

const STATUS: Partial<Record<TableRefusalCode, number>> = {
  database_being_created: 409,
  database_unavailable: 503,
  database_moving: 503,
  busy: 503,
  not_available: 404,
  query_too_slow: 422,
  limit_tables: 422,
  limit_columns: 422,
  limit_rows: 422,
  limit_bytes: 422,
  limit_cell_text: 422,
  limit_rows_per_write: 422,
  limit_filter_rows: 422,
  import_too_many_rows: 422,
}

/** A limit is 422, a database state its own status, and every other refusal a validation refusal (400). */
export const tableRefusalStatus = (code: TableRefusalCode): number => STATUS[code] ?? 400

export const sendTableRefusals = (reply: FastifyReply, refusals: readonly TableRefusal[]): FastifyReply => {
  const first = refusals[0]
  if (!first) throw new Error('[tables] a refusal reply needs a refusal')
  if (first.code === 'database_being_created' || first.code === 'busy') reply.header('Retry-After', RETRY_AFTER_SECONDS)
  // The first refusal's own parts (`path`, `count`, `examples`, `alternatives`, `rowIds`) ride beside
  // `refusals`, where the interface's refusal reader looks for them.
  const { code, message, ...parts } = first
  return sendApiError(reply, tableRefusalStatus(code), code, message, first.path || undefined,
    { ...parts, refusals })
}

/** A team-data refusal becomes its reply; anything else is not a refusal and is thrown on. */
export const failTable = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof TableQueryRefusedError) return sendTableRefusals(reply, error.refusals)
  if (error instanceof TeamDataRefusalError) return sendTableRefusals(reply, [error.refusal])
  throw error
}

const pointerOf = (path: readonly (string | number)[]): string =>
  path.map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')

/** `parseInput` for Tables: a request that does not fit its shape is an `invalid_document` refusal. */
export const parseTableInput = <T>(
  schema: ZodType<T, ZodTypeDef, unknown>, payload: unknown, reply: FastifyReply,
): T | null => {
  const parsed = schema.safeParse(payload)
  if (parsed.success) return parsed.data
  sendTableRefusals(reply, parsed.error.issues.slice(0, 20).map((issue) => ({
    code: 'invalid_document' as const, path: pointerOf(issue.path), message: issue.message.slice(0, 2_000),
  })))
  return null
}
