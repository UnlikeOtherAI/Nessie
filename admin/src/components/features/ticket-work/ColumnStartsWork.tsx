import { useTranslation } from 'react-i18next'
import { faBolt, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { TicketWorkPickupColumn } from '@nessie/schemas'
import { inactiveTicketRuleLabel } from './ticket-work-presentation'

/** Read-only notice of the workflow configured through Board Settings. */
export const ColumnStartsWorkBadge = ({ pickups }: { pickups: readonly TicketWorkPickupColumn[] }) => {
  const { t } = useTranslation('triggers')
  if (pickups.length === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap gap-1" data-testid="column-starts-work">
      {pickups.map((pickup) => {
        const name = pickup.triggerName ?? pickup.agentName
        const label = pickup.inactive
          ? `${name} · ${t(inactiveTicketRuleLabel(pickup))}`
          : t('ticket.workUi.columnStarts', { agents: pickup.agentName })
        const title = pickup.inactive ? label : t('ticket.workUi.columnStartsTitle', { agents: pickup.agentName })
        return (
          <span key={pickup.triggerId} title={title} aria-label={title}
            className="flex min-w-0 items-center gap-1.5 rounded-md bg-[color:var(--overlay)] px-2 py-1 text-[11px] text-[color:var(--tx2)]">
            <FontAwesomeIcon aria-hidden icon={pickup.inactive ? faXmark : faBolt}
              className={pickup.inactive ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--info-text)]'} />
            <span className="truncate">{label}</span>
          </span>
        )
      })}
    </div>
  )
}
