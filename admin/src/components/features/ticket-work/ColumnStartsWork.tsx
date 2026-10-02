import { useTranslation } from 'react-i18next'
import { faBolt } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { TicketWorkPickupColumn } from '@nessie/schemas'

/** Read-only notice of the workflow configured through Board Settings. */
export const ColumnStartsWorkBadge = ({ pickups }: { pickups: readonly TicketWorkPickupColumn[] }) => {
  const { t } = useTranslation('triggers')
  if (pickups.length === 0) return null
  const names = [...new Set(pickups.map((pickup) => pickup.agentName))].join(', ')
  return (
    <div
      className="flex min-w-0 items-center gap-1.5 rounded-md bg-[color:var(--overlay)] px-2 py-1 text-[11px] text-[color:var(--tx2)]"
      data-testid="column-starts-work"
      title={t('ticket.workUi.columnStartsTitle', { agents: names })}
    >
      <FontAwesomeIcon aria-hidden className="h-2.5 w-2.5 shrink-0 text-[color:var(--info-text)]" icon={faBolt} />
      <span className="truncate">{t('ticket.workUi.columnStarts', { agents: names })}</span>
    </div>
  )
}
