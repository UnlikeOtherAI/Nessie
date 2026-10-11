import { faRobot } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { CommsConversation } from '../../../facades/comms/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import { CommsDeliveryTicks } from './CommsDeliveryTicks'
import { CommsProviderMark } from './CommsProviderMark'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { formatWaitShort, fullDateLabel, queueDateLabel } from './inbox-format'
import { customerName } from './provider-names'
import { queueRowOwner } from './queue-row-owner'

/**
 * One Inbox row (docs/plans/2026-09-28-comms/inbox.md §2): who, what they last
 * said and which way, the matter, how long a reply has waited and who holds
 * it — a person, or the channel's agent answering or asking for help. The
 * whole row is one link to the conversation.
 */
export const CommsQueueRow = ({ conversation, now, queryString, selected }: {
  conversation: CommsConversation
  now: number
  queryString: string
  selected: boolean
}) => {
  const { t, i18n } = useTranslation('comms')
  const { token } = useAuthSession()
  // A Facebook or Instagram customer Meta could not name is "Facebook
  // customer", never a Page-scoped id.
  const name = customerName(t, conversation.provider, conversation.customerLabel)
  const owner = queueRowOwner(conversation)
  const latest = conversation.latestMessage
  const inbound = latest?.kind === 'inbound'
  const directionLabel = inbound ? t('dashboard.inbox.customerWroteLast') : t('dashboard.inbox.replied')
  const Arrow = inbound ? ArrowDownLeft : ArrowUpRight
  const target = `/comms/conversations/${encodeURIComponent(conversation.id)}${queryString ? `?${queryString}` : ''}`
  const latestAt = conversation.latestMessageAt
  return (
    <Link
      aria-current={selected ? 'page' : undefined}
      className="comms-queue-row flex gap-3 border-b border-[color:var(--sep)] px-3 py-2"
      to={target}
    >
      <span className="relative mt-0.5 h-9 w-9 shrink-0">
        <CustomerIdentityTile name={name} seed={conversation.customerSeed} size={36} />
        <span className="comms-provider-badge" title={t(`providers.${conversation.provider}`)}>
          <CommsProviderMark provider={conversation.provider} size={9} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2 leading-5">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)]">{name}</span>
          <time
            className="shrink-0 text-xs text-[color:var(--tx3)]"
            dateTime={latestAt ?? undefined}
            title={latestAt ? fullDateLabel(latestAt, i18n.language) : undefined}
          >
            {queueDateLabel(latestAt, i18n.language)}
          </time>
        </span>
        <span className="flex min-w-0 items-center gap-1 text-[13px] leading-[18px] text-[color:var(--tx2)]">
          {latest ? (
            <>
              <span className="shrink-0" title={directionLabel}>
                <Arrow
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 ${inbound ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--accent)]'}`}
                  strokeWidth={2}
                />
                <span className="sr-only">{directionLabel}</span>
              </span>
              {conversation.latestDelivery ? (
                <CommsDeliveryTicks
                  delivery={conversation.latestDelivery} provider={conversation.provider} sentAt={latest.occurredAt}
                />
              ) : null}
              <span className="min-w-0 truncate">{latest.preview}</span>
            </>
          ) : <span className="min-w-0 truncate">{conversation.topic}</span>}
        </span>
        <span className="mt-1 flex h-[18px] min-w-0 items-center gap-2">
          <span className="comms-topic-pill min-w-0 truncate">{conversation.topic}</span>
          {conversation.oldestNeedsReplyAt ? (
            <span
              className="shrink-0 text-xs font-medium tabular-nums text-[color:var(--warning-text)]"
              title={t('dashboard.inbox.waiting', { date: fullDateLabel(conversation.oldestNeedsReplyAt, i18n.language) })}
            >
              {formatWaitShort(conversation.oldestNeedsReplyAt, now, i18n.language)}
            </span>
          ) : null}
          {owner.kind === 'agent' || owner.kind === 'agent_needs_help' ? (
            <span
              className={`ml-auto flex min-w-0 max-w-[55%] shrink-0 items-center gap-1 text-xs ${
                owner.kind === 'agent_needs_help' ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}`}
              data-testid="queue-row-agent"
            >
              <FontAwesomeIcon aria-hidden className="shrink-0 text-[11px]" icon={faRobot} />
              <span className="truncate">
                {owner.kind === 'agent_needs_help' ? t('queue.agentNeedsHelp', { agent: owner.name }) : owner.name}
              </span>
            </span>
          ) : conversation.assignedUserId ? (
            <span className="ml-auto shrink-0" title={t('reader.assignedTo', { name: conversation.assignedUserLabel ?? '' })}>
              <UserAvatar
                displayName={conversation.assignedUserLabel ?? ''}
                size={18}
                token={token}
                userId={conversation.assignedUserId}
              />
              <span className="sr-only">{t('reader.assignedTo', { name: conversation.assignedUserLabel ?? '' })}</span>
            </span>
          ) : null}
        </span>
      </span>
    </Link>
  )
}
