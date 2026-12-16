import { useTranslation } from 'react-i18next'

import { useConversationTickets } from '../../../../facades/comms/tickets'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { statusLabel } from '../../projects/kanban/kanban-config'
import { Icon } from '../../../primitives/icons'

/**
 * Under a conversation's header: the tickets created from it, each opening on
 * its board. A ticket this reader may not open is only counted, never named.
 */
export const ConversationTicketsChip = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('comms')
  const { t: projects } = useTranslation('projects')
  const navigate = useOpenRoute()
  const tickets = useConversationTickets(conversationId)
  if (tickets.isError || tickets.isFetching) return null
  const data = tickets.data
  if (!data || (data.tickets.length === 0 && data.hidden === 0)) return null
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pb-2 text-xs text-[color:var(--tx3)]">
      <Icon name="squareCheck" size="xs" />
      {data.tickets.map((ticket) => (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5" key={ticket.taskId}>
          <span className="min-w-0 truncate">{t('tickets.chip', { title: ticket.title })}</span>
          {ticket.triage && <span className="shrink-0" title={t(`triage.${ticket.triage}Help`)}>
            {t(`triage.${ticket.triage}`)} · {statusLabel(ticket.status, projects)}
          </span>}
          {ticket.projectId ? (
            <button
              className="shrink-0 text-[color:var(--lnk)] hover:underline"
              onClick={() => void navigate(
                `/projects/${ticket.projectId}/board?task=${encodeURIComponent(ticket.taskId)}`)}
              type="button"
            >
              {t('tickets.open')}
            </button>
          ) : null}
        </span>
      ))}
      {data.hidden > 0 ? <span>{t('tickets.hidden', { count: data.hidden })}</span> : null}
    </p>
  )
}
