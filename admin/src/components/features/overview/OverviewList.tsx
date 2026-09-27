import { Row, RowList } from '../../shared/RowList'
import type { OverviewRow } from './overview-rows'
import { useOverviewCopy } from './useOverviewCopy'

/**
 * The things to decide, each a row that opens the page where it is decided.
 * What has stopped working comes first, then what is waiting on somebody; the
 * mark beside each says which, and the sentence says the rest. A row here is
 * that sentence, so it wraps instead of truncating as a list row does: cut
 * short on a phone it would drop the very fact it exists to state.
 */
export const OverviewList = ({ rows }: { rows: readonly OverviewRow[] }) => {
  const { text, t } = useOverviewCopy()
  const ordered = [
    ...rows.filter((row) => row.tone === 'stopped'),
    ...rows.filter((row) => row.tone === 'attention'),
  ]
  return (
    <RowList label={t('overview.needsDecision')}>
      {ordered.map((row) => (
        <Row
          data={{ 'data-overview-item': row.id }}
          href={row.href}
          key={row.id}
          leading={(
            <span
              aria-hidden="true"
              className={[
                'block h-2.5 w-2.5 rounded-full',
                row.tone === 'stopped' ? 'bg-[color:var(--danger-text)]' : 'bg-[color:var(--warning-text)]',
              ].join(' ')}
            />
          )}
          subtitle={<span className="whitespace-normal">{text(row.detail)}</span>}
          title={<span className="whitespace-normal font-medium">{text(row.title)}</span>}
          trailing={<span className="text-sm text-[color:var(--lnk)]">{t('overview.open')}</span>}
        />
      ))}
    </RowList>
  )
}
