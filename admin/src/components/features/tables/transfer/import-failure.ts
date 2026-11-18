import i18n from '../../../../i18n/i18n'
import { claimError } from '../../../../lib/claimed-errors'
import { tableRefusal, tableRefusalMessage } from '../refusals'
import { formatCount } from '../present'

// What a failed import says: what happened and what to do, in the plan's
// words. The too-many-rows refusal is built from its own numbers and the
// table limit. docs/plans/2026-11-17-team-databases/interface.md → "6. Import"

/** The files an import reads, by extension. */
export const IMPORT_ACCEPT = '.csv,.tsv,.xlsx'
export const isImportableName = (name: string): boolean => /\.(csv|tsv|xlsx)$/i.test(name.trim())

/** The sentence for a refusal code an import meets, with the row limit for a file that has too many rows. */
export const importFailureSentence = (code: string | null, rows: number | undefined, maxRows: number): string => {
  if (code === 'unsupported_file') return i18n.t('tablesTransfer:import.failure.unsupported')
  if (code === 'unreadable_file') return i18n.t('tablesTransfer:import.failure.unreadable')
  if (code === 'import_too_many_rows' && rows !== undefined) {
    return i18n.t('tablesTransfer:import.failure.tooManyRows', { rows: formatCount(rows), limit: formatCount(maxRows) })
  }
  return code ? i18n.t(`tables:refusals.${code}`, { count: rows ?? 0, alternatives: '' })
    : i18n.t('tables:refusals.generic')
}

/** A failed preview, start or upload: the import's own sentence, claimed so no second toast says it. */
export const importFailureMessage = (error: unknown, maxRows: number): string => {
  const refusal = tableRefusal(error)
  if (!refusal?.code) return tableRefusalMessage(error)
  claimError(error)
  return importFailureSentence(refusal.code, refusal.count, maxRows)
}
