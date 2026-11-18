import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { gridLoadReason, tableRefusal } from '../api'
import { isTableFull } from '../page-state'
import { formatCount } from '../present'

// The grid's states, each as the plan's table has it.
// docs/plans/2026-11-17-team-databases/interface.md → "States of the grid"

const strong = { strong: <strong className="text-[color:var(--tx)]" /> }

const StateFrame = ({ children, testId }: { children: ReactNode; testId: string }) => (
  <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-[color:var(--tx2)]"
    data-testid={testId}>
    {children}
  </div>
)

/** "No rows yet. Add the first one, or import a spreadsheet." with Add row and Import rows. */
export const GridNoRows = ({ canEdit, onAddRow, onImportRows }: {
  canEdit: boolean; onAddRow: () => void; onImportRows: () => void
}) => {
  const { t } = useTranslation('tablesGrid')
  return (
    <StateFrame testId="grid-no-rows">
      <p><Trans components={strong} i18nKey="states.noRows" ns="tablesGrid" /></p>
      {canEdit ? (
        <div className="flex flex-wrap justify-center gap-2">
          <button className="admin-button admin-button-primary" onClick={onAddRow} type="button">
            {t('states.addRow')}
          </button>
          <button className="admin-button admin-button-secondary" onClick={onImportRows} type="button">
            {t('states.importRows')}
          </button>
        </div>
      ) : null}
    </StateFrame>
  )
}

/** "No rows match this filter." with Clear the filter. */
export const GridNoMatch = ({ onClear }: { onClear: () => void }) => {
  const { t } = useTranslation('tablesGrid')
  return (
    <StateFrame testId="grid-no-match">
      <p><Trans components={strong} i18nKey="states.noMatch" ns="tablesGrid" /></p>
      <button className="admin-button admin-button-secondary" onClick={onClear} type="button">
        {t('states.clearFilter')}
      </button>
    </StateFrame>
  )
}

/** The refusals a person can act on by changing what they asked; anything else is "try again". */
const ACTIONABLE = new Set(['query_too_slow', 'invalid_cursor', 'unknown_field', 'too_many_nodes', 'too_deep',
  'too_many_items', 'too_many_values', 'document_too_large'])

/** "We couldn't load these rows." with Try again, and the reason under it when it is one a person can act on. */
export const GridLoadFailed = ({ error, narrowed, onRetry }: {
  error: unknown
  /** A filter or a search is on: a slow read says to narrow it. */
  narrowed: boolean
  onRetry: () => void
}) => {
  const { t } = useTranslation('tablesGrid')
  const code = tableRefusal(error)?.code
  return (
    <StateFrame testId="grid-load-failed">
      <p role="alert"><Trans components={strong} i18nKey="states.couldNotLoad" ns="tablesGrid" /></p>
      {code && ACTIONABLE.has(code) ? (
        <p className="text-xs text-[color:var(--tx3)]">{gridLoadReason(error, narrowed)}</p>
      ) : null}
      <button className="admin-button admin-button-secondary" onClick={onRetry} type="button">
        {t('states.tryAgain')}
      </button>
    </StateFrame>
  )
}

/** The table is full: a line above the grid. */
export const GridFullLine = ({ detail }: { detail: TableDetailResponse }) => {
  const { t } = useTranslation('tablesGrid')
  if (!isTableFull(detail)) return null
  return (
    <p className="rounded-[var(--radius-sm)] border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)]
      px-3 py-2 text-sm text-[color:var(--warning-text)]" data-testid="grid-full" role="status">
      {t('states.full', { formatted: formatCount(detail.limits.maxRows) })}
    </p>
  )
}

/** "Showing a summary. Show the rows" above a summary's groups, and "Showing the first 1,000 groups." when cut. */
export const SummaryLine = ({ onShowRows, truncated }: { onShowRows: () => void; truncated: boolean }) => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[color:var(--tx2)]"
    data-testid="summary-line">
    <span>
      <Trans components={{ button: <button className="font-medium text-[color:var(--lnk)] hover:underline"
        onClick={onShowRows} type="button" /> }} i18nKey="summary.line" ns="tablesGrid" />
    </span>
    {truncated ? <TruncatedNote /> : null}
  </div>
)

const TruncatedNote = () => {
  const { t } = useTranslation('tablesGrid')
  return <span className="text-[color:var(--tx3)]">{t('summary.truncated', { formatted: formatCount(1_000) })}</span>
}
