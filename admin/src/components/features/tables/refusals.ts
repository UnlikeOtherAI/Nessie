import { ApiClientError } from '@nessie/client-core'
import {
  TABLE_REFUSAL_CODES, TableCellValueSchema, type TableCellValue, type TableColumnKind, type TableRefusalCode,
  type TableTextFormat, type TableWriteRowsResult,
} from '@nessie/schemas'
import { z } from 'zod'
import i18n from '../../../i18n/i18n'
import { claimError } from '../../../lib/claimed-errors'

// A refusal from `/api/v1/tables` arrives in the API's one error envelope: the
// refusal's `code` is the envelope's code and its other parts (`path`,
// `count`, `examples`, `alternatives`) ride in `details`. The interface never
// shows the server's `message`; each code has its own sentence in `tables.json`.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const CODES: ReadonlySet<string> = new Set(TABLE_REFUSAL_CODES)

const DetailsSchema = z.object({
  path: z.string().optional(),
  count: z.number().int().nonnegative().optional(),
  examples: z.array(TableCellValueSchema).optional(),
  alternatives: z.array(z.string()).optional(),
}).passthrough()

export type TableRefusalDetail = {
  /** One of `TABLE_REFUSAL_CODES`, or null for a failure that is not a table refusal. */
  code: TableRefusalCode | null
  status: number | null
  path?: string
  count?: number
  examples?: TableCellValue[]
  alternatives?: string[]
}

/** The refusal a table request met, read off the error; `code` is null for anything else. */
export const tableRefusal = (error: unknown): TableRefusalDetail | null => {
  if (!error) return null
  if (!(error instanceof ApiClientError)) return { code: null, status: null }
  const code = error.code && CODES.has(error.code) ? error.code as TableRefusalCode : null
  const details = DetailsSchema.safeParse(error.details)
  const extra = details.success ? details.data : {}
  return {
    code, status: error.status,
    ...(extra.path !== undefined ? { path: extra.path } : {}),
    ...(extra.count !== undefined ? { count: extra.count } : {}),
    ...(extra.examples ? { examples: extra.examples } : {}),
    ...(extra.alternatives ? { alternatives: extra.alternatives } : {}),
  }
}

/** The refusal codes whose sentence depends on the column the value was meant for. */
const PER_KIND: ReadonlySet<TableRefusalCode> = new Set(['invalid_value'])

/** What a column is, for the refusals that say "that isn't a number" rather than "that doesn't fit". */
export type TableValueTarget = { kind: TableColumnKind; format?: TableTextFormat }

const targetKey = (target: TableValueTarget): string =>
  target.kind === 'text' && target.format && target.format !== 'plain' && target.format !== 'multiline'
    ? target.format : target.kind

/**
 * One translated sentence for a failed table request. A known code has its
 * own; a failure with no table code — the network, a sign-in that lapsed —
 * says to try again. `target` names the column a refused value was meant for.
 * Whoever asks for the sentence shows it, so the error is claimed and the
 * app-wide mutation toast does not say it a second time.
 */
export const tableRefusalMessage = (error: unknown, target?: TableValueTarget): string => {
  claimError(error)
  return refusalSentence(tableRefusal(error), target)
}

/** An HTTP success can still contain refused rows. */
export const rowWriteProblem = (result: TableWriteRowsResult, expected: number): string | null => {
  const failed = result.outcomes.find((outcome) => outcome.status === 'refused')
  if (failed?.error) return refusalSentence(failed.error)
  if (failed || result.refused || result.accepted !== expected) return i18n.t('tablesGrid:save.noAnswer')
  return null
}

export const refusalSentence = (
  refusal: Pick<TableRefusalDetail, 'code' | 'count' | 'alternatives'> | null, target?: TableValueTarget,
): string => {
  const code = refusal?.code
  if (!code) return i18n.t('tables:refusals.generic')
  const options = {
    count: refusal.count ?? 0,
    alternatives: (refusal.alternatives ?? []).join(', '),
  }
  if (target && PER_KIND.has(code)) {
    const key = `tables:refusals.${code}_${targetKey(target)}`
    if (i18n.exists(key)) return i18n.t(key, options)
  }
  return i18n.t(`tables:refusals.${code}`, options)
}

/** The database is still being made: the request is repeated by itself, nobody presses anything. */
export const isTablesGettingReady = (error: unknown): boolean =>
  tableRefusal(error)?.code === 'database_being_created'

/** The table is gone or not this person's to read: one answer for both. */
export const isTableNotAvailable = (error: unknown): boolean =>
  tableRefusal(error)?.code === 'not_available'

/** Creation could not reach or make the database: the "couldn't create your table" screen. */
export const isTablesUnavailable = (error: unknown): boolean => {
  const code = tableRefusal(error)?.code
  return code === 'database_unavailable' || code === 'database_moving'
}

/**
 * The reason under "We couldn't load these rows". "Narrow the filter" is
 * advice only while a filter or a search is on; with neither, a slow read is
 * worth trying again.
 */
export const gridLoadReason = (error: unknown, narrowed: boolean): string => {
  if (tableRefusal(error)?.code === 'query_too_slow' && !narrowed) {
    claimError(error)
    return i18n.t('tables:refusals.query_too_slow_unnarrowed')
  }
  return tableRefusalMessage(error)
}
