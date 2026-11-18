import { Trans, useTranslation } from 'react-i18next'
import { formatCount } from '../present'
import type { HistorySentence } from './history-sentence'

type HistoryEntryRowProps = {
  sentence: HistorySentence
  when: string
  /** The row the sentence names still exists, so its name opens it. */
  rowOpens: boolean
  onOpenRow: (rowId: string) => void
  onShowRows: () => void
  onRestore: () => void
  restoring: boolean
}

/**
 * One change: the sentence with its time, the row's name opening that row,
 * Show these rows for a change to many, and Restore while deleted rows or a
 * removed column can still be put back.
 */
export const HistoryEntryRow = ({
  onOpenRow, onRestore, onShowRows, restoring, rowOpens, sentence, when,
}: HistoryEntryRowProps) => {
  const { t } = useTranslation('tablesTransfer')
  const { rowId } = sentence
  const count = typeof sentence.values.count === 'number' ? sentence.values.count : undefined
  const row = rowId && rowOpens
    ? <button className="font-semibold text-[color:var(--lnk)] hover:underline" onClick={() => onOpenRow(rowId)}
      type="button" />
    : <strong className="font-semibold text-[color:var(--tx)]" />
  return (
    <li className="grid gap-1.5 border-b border-[color:var(--sep)] py-3" data-testid="history-entry">
      <p className="text-sm text-[color:var(--tx)]">
        <Trans components={{ row, rows: <strong className="font-semibold" /> }} count={count}
          i18nKey={`history.change.${sentence.key}`} ns="tablesTransfer"
          values={{ ...sentence.values, ...(count === undefined ? {} : { formatted: formatCount(count) }) }} />
        <span className="text-[color:var(--tx3)]">{t('history.when', { when })}</span>
      </p>
      {sentence.showRows || sentence.restore ? (
        <div className="flex flex-wrap gap-2">
          {sentence.showRows ? (
            <button className="admin-button admin-button-secondary admin-button-compact" onClick={onShowRows}
              type="button">
              {t('history.showRows')}
            </button>
          ) : null}
          {sentence.restore ? (
            <button aria-busy={restoring} className="admin-button admin-button-secondary admin-button-compact"
              disabled={restoring} onClick={onRestore} type="button">
              {t('history.restore')}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
