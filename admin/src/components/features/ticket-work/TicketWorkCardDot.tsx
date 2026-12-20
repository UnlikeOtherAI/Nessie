import type { TicketWorkCardRecord, DelegatedTicketCard } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import {
  DelegatedTicketIdentity, delegatedTicketName, delegatedTicketAccessibleName,
} from '../../shared/DelegatedTicketIdentity'
import { AgentAvatar } from '../../shared/AgentAvatar'
import {
  TICKET_WORK_STATUS_DOT,
  ticketWorkStateReasonLabel,
  ticketWorkStatusLabel,
} from './ticket-work-presentation'

/**
 * A board card's compact work state: the agent's avatar with a state dot
 * (docs/standards/ticket-work.md → "What the project sees"). The words are its
 * accessible name and tooltip; the ticket dialog's chip says the rest.
 */
export const TicketWorkCardDot = ({
  interactive = true,
  work,
}: {
  interactive?: boolean
  work: TicketWorkCardRecord | DelegatedTicketCard
}) => {
  const { token } = useAuthSession()
  const { t } = useTranslation('triggers')
  const delegated = 'owner' in work
  const reason = !delegated && work.stateReason ? ` — ${ticketWorkStateReasonLabel(work.stateReason)}` : ''
  const label = t('ticket.workUi.cardLabel', {
    agent: delegated ? delegatedTicketAccessibleName(work.owner) : work.agentName,
    status: ticketWorkStatusLabel(work.status), reason,
  })
  const avatar = delegated ? <UserAvatar displayName={delegatedTicketName(work.owner)} userId={work.owner.userId}
    size={18} token={token} /> : <AgentAvatar agentId={work.agentId} size={18} token={token} />
  const content = <>
    {avatar}
    <span aria-hidden
      className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[color:var(--panel)]"
      style={{ background: TICKET_WORK_STATUS_DOT[work.status] }} />
  </>
  if (delegated) return (
    <span data-testid="ticket-work-card-dot" data-work-status={work.status}>
      <DelegatedTicketIdentity interactive={interactive} label={label} owner={work.owner}>
        {content}
      </DelegatedTicketIdentity>
    </span>
  )
  return (
    <span
      aria-label={label}
      className="relative inline-flex shrink-0"
      data-testid="ticket-work-card-dot"
      data-work-status={work.status}
      role="img"
      title={label}
    >
      {content}
    </span>
  )
}
