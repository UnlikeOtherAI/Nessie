import { faRobot } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsConversationSummary } from '@nessie/schemas'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { ProviderMark } from './ProviderMark'
import { customerName } from './provider-names'
import { queueRowOwner } from './queue-row-owner'

const dateLabel = (value: string | null): string =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : ''

const queueDateLabel = (value: string | null): string => {
  if (!value) return ''
  const date = new Date(value)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) {
    return new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(date)
  }
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) {
    return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(-1, 'day')
  }
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(date)
}

/** Who answers this conversation: a person, the agent working on it, or nobody. */
const OwnerSlot = ({ conversation }: { conversation: CommsConversationSummary }) => {
  const { t } = useTranslation('comms')
  const owner = queueRowOwner(conversation)
  // Who has it is what the row is read for, so it keeps its words and the
  // channel's name gives way first.
  const slot = 'min-w-0 max-w-[70%] shrink-0 truncate'
  if (owner.kind === 'person') return <span className={slot}>{owner.name}</span>
  if (owner.kind === 'unassigned') return <span className={slot}>{t('reader.unassigned')}</span>
  const needsHelp = owner.kind === 'agent_needs_help'
  return (
    <span
      className={`flex min-w-0 max-w-[70%] shrink-0 items-center gap-1 ${needsHelp ? 'text-[color:var(--warning-text)]' : ''}`}
      data-testid="queue-row-agent"
    >
      <FontAwesomeIcon aria-hidden className="shrink-0 text-[11px]" icon={faRobot} />
      <span className="truncate">{needsHelp ? t('queue.agentNeedsHelp', { agent: owner.name }) : owner.name}</span>
    </span>
  )
}

/** One conversation in the Inbox: the customer, what it is about, where it came in, who has it. */
export const CommsQueueRow = ({ conversation, endpointLabel, queryString, selected }: {
  conversation: CommsConversationSummary
  endpointLabel?: string
  queryString: string
  selected: boolean
}) => {
  const { t } = useTranslation('comms')
  const target = `/comms/conversations/${encodeURIComponent(conversation.id)}${queryString ? `?${queryString}` : ''}`
  const name = customerName(t, conversation.provider, conversation.customerLabel)
  return (
    <Link
      aria-current={selected ? 'page' : undefined}
      className={`block border-b border-[color:var(--sep)] px-3 py-3 hover:bg-[color:var(--overlay)] ${selected ? 'bg-[color:var(--overlay)]' : ''}`}
      to={target}
    >
      <div className="flex items-start gap-2">
        <CustomerIdentityTile name={name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className="truncate text-sm font-semibold text-[color:var(--tx)]">{name}</span>
            <time
              className="shrink-0 text-xs text-[color:var(--tx3)]"
              dateTime={conversation.latestMessageAt ?? undefined}
              title={dateLabel(conversation.latestMessageAt)}
            >
              {queueDateLabel(conversation.latestMessageAt)}
            </time>
          </div>
          <div className="mt-1 truncate text-sm text-[color:var(--tx)]">{conversation.topic}</div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[color:var(--tx3)]">
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <ProviderMark provider={conversation.provider} size={12} />
              <span className="truncate">{endpointLabel ?? t('queue.accountUnavailable')}</span>
            </span>
            <OwnerSlot conversation={conversation} />
          </div>
        </div>
      </div>
    </Link>
  )
}
