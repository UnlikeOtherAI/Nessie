import { LifecycleStageMark } from './LifecycleStageMark'
import { faRobot } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { ArrowDownLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { CommsConversation } from '../../../facades/comms/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import { CommsDeliveryTicks } from './CommsDeliveryTicks'
import { CommsProviderMark } from './CommsProviderMark'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { formatWaitShort, fullDateLabel, queueDateLabel, unreadBadgeLabel } from './inbox-format'
import { latestMessagePreview } from './latest-preview'
import { lifecycleStageTone } from './lifecycle-stage'
import { customerName } from './provider-names'
import { queueRowOwner } from './queue-row-owner'
import { userDisplayLabel } from '../../../lib/user-display-label'

/**
 * One Inbox row (docs/plans/2026-09-28-comms/inbox.md §2), laid out as
 * Respond.io's: the customer's picture with the network's badge; their name
 * and when the conversation last moved; what was last said, with an arrow when
 * the customer said it, and how many of their messages this person has not
 * read; then the contact's lifecycle stage, an email's subject, how long a
 * reply has waited and who holds it — a person, or the channel's agent
 * answering or asking for help. The whole row is one link.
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
  const assigneeName = userDisplayLabel(conversation.assignedUserLabel)
  const latest = conversation.latestMessage
  const inbound = latest?.kind === 'inbound'
  const unread = conversation.unreadCount > 0
  const stage = conversation.lifecycle
  const params = new URLSearchParams(queryString)
  if (conversation.senderIdentityId) params.set('sender', conversation.senderIdentityId)
  else params.delete('sender')
  const target = `/comms/conversations/${encodeURIComponent(conversation.id)}${params.size ? `?${params}` : ''}`
  const latestAt = conversation.latestMessageAt
  return (
    <Link
      aria-current={selected ? 'page' : undefined}
      className="comms-queue-row flex gap-3 border-b border-[color:var(--sep)] px-3 py-2"
      data-unread={unread ? 'true' : undefined}
      to={target}
    >
      <span className="relative mt-0.5 h-9 w-9 shrink-0">
        <CustomerIdentityTile
          name={name}
          pictureUrl={conversation.pictureUrl}
          seed={conversation.customerSeed}
          size={36}
        />
        <span className="comms-provider-badge" title={t(`providers.${conversation.provider}`)}>
          <CommsProviderMark provider={conversation.provider} size={9} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2 leading-5">
          <span className={`comms-queue-row-name min-w-0 flex-1 truncate text-sm text-[color:var(--tx)] ${
            unread ? 'font-bold' : 'font-semibold'}`}
          >
            {name}
          </span>
          <time
            className="shrink-0 text-xs text-[color:var(--tx3)]"
            dateTime={latestAt ?? undefined}
            title={latestAt ? fullDateLabel(latestAt, i18n.language) : undefined}
          >
            {queueDateLabel(latestAt, i18n.language, new Date(now))}
          </time>
        </span>
        <span className="flex min-w-0 items-center gap-2 text-[13px] leading-[18px]">
          <span
            className={`comms-queue-row-preview flex min-w-0 flex-1 items-center gap-1 ${
              unread ? 'font-semibold text-[color:var(--tx)]' : 'text-[color:var(--tx2)]'}`}
          >
            {latest ? (
              <>
                {conversation.latestDelivery ? (
                  <CommsDeliveryTicks
                    delivery={conversation.latestDelivery} provider={conversation.provider} sentAt={latest.occurredAt}
                  />
                ) : null}
                {inbound ? (
                  <span className="shrink-0" title={t('dashboard.inbox.customerWroteLast')}>
                    <ArrowDownLeft aria-hidden="true" className="h-3.5 w-3.5 text-[color:var(--warning-text)]" strokeWidth={2} />
                    <span className="sr-only">{t('dashboard.inbox.customerWroteLast')}</span>
                  </span>
                ) : <span className="sr-only">{t('dashboard.inbox.replied')}</span>}
                <span className="min-w-0 truncate">{latestMessagePreview(t, latest)}</span>
              </>
            ) : <span className="min-w-0 truncate">{conversation.topic}</span>}
          </span>
          {unread ? (
            <span className="comms-unread-badge" title={t('queue.unread', { count: conversation.unreadCount })}>
              <span aria-hidden="true">{unreadBadgeLabel(conversation.unreadCount)}</span>
              <span className="sr-only">{t('queue.unread', { count: conversation.unreadCount })}</span>
            </span>
          ) : null}
        </span>
        <span className="mt-1 flex h-[18px] min-w-0 items-center gap-2">
          {stage ? (
            <span
              className="comms-stage-pill inline-flex min-w-0 max-w-[55%] shrink-0 items-center gap-1"
              data-stage-tone={lifecycleStageTone(stage.key)}
              style={stage.color ? { color: stage.color, backgroundColor: `color-mix(in srgb, ${stage.color} 14%, transparent)` } : undefined}
              title={t('queue.stageTitle', { stage: stage.label })}
            >
              <LifecycleStageMark stage={stage} size={14} /> <span className="truncate">{stage.label}</span>
            </span>
          ) : null}
          {/* An email's subject says what the name does not; a chat's topic is its first words again. */}
          {conversation.provider === 'email' ? (
            <span className="comms-topic-pill min-w-0 truncate">{conversation.conversationCount && conversation.conversationCount > 1
                ? t('sender.conversations', { count: conversation.conversationCount }) : conversation.topic}</span>
          ) : null}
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
            <span className="ml-auto shrink-0" title={t('reader.assignedTo', { name: assigneeName })}>
              <UserAvatar
                avatarAvailable={conversation.assignedUserLabel !== null}
                displayName={conversation.assignedUserLabel}
                presenceRingWidth={1.5}
                showPresence
                size={18}
                token={token}
                userId={conversation.assignedUserId}
              />
              <span className="sr-only">{t('reader.assignedTo', { name: assigneeName })}</span>
            </span>
          ) : null}
        </span>
      </span>
    </Link>
  )
}
