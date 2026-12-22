import { OUTBOX_UNSENT_VIEWS, OUTBOX_VIEWS, type OutboxView, type OutboxViewCounts } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import type { OutboxCriteria } from '../../../../facades/comms/outbox-model'

const CATEGORY_ICON: Record<OutboxView, IconName> = {
  to_review: 'eye',
  scheduled: 'clock',
  with_agent: 'refresh',
  sent: 'check',
  skipped: 'x',
}

/**
 * Apple Mail-style horizontal category bar above the Outbox list.
 * Shows live counts per category and expands the selected category's label.
 */
export const OutboxCategoryBar = ({
  counts,
  criteria,
  onSelectView,
}: {
  counts?: OutboxViewCounts | undefined
  criteria: OutboxCriteria
  onSelectView: (view: OutboxView | null) => void
}) => {
  const { t } = useTranslation('commsOutbox')
  const grouped = Boolean(criteria.lifecycle || criteria.unsent)
  const views: readonly OutboxView[] = criteria.unsent
    ? OUTBOX_UNSENT_VIEWS
    : criteria.lifecycle
      ? OUTBOX_VIEWS.filter((view) => view !== 'skipped')
      : OUTBOX_VIEWS

  return (
    <div
      aria-label={t('categories.label')}
      className="outbox-category-bar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[color:var(--sep)] px-3 py-2"
      role="tablist"
    >
      {grouped ? (
        <button
          aria-selected={Boolean(criteria.allStatuses)}
          className="outbox-category-pill"
          data-selected={criteria.allStatuses ? 'true' : 'false'}
          onClick={() => onSelectView(null)}
          role="tab"
          type="button"
        >
          <Icon name="inbox" size="xs" />
          <span className="outbox-category-label">{t('sales.all')}</span>
        </button>
      ) : null}
      {views.map((view) => {
        const selected = !criteria.allStatuses && criteria.view === view
        const count = counts?.[view]
        const label = t(`views.${view}`)
        return (
          <button
            aria-label={count !== undefined ? `${label} (${count})` : label}
            aria-selected={selected}
            className="outbox-category-pill"
            data-selected={selected ? 'true' : 'false'}
            data-view={view}
            key={view}
            onClick={() => onSelectView(view)}
            role="tab"
            type="button"
          >
            <Icon name={CATEGORY_ICON[view]} size="xs" />
            {selected ? <span className="outbox-category-label">{label}</span> : null}
            {count !== undefined && (selected || count > 0) ? (
              <span className="outbox-category-count tabular-nums">{count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
