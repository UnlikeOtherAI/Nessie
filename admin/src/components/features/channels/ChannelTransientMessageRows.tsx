import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentIdentity } from '../../../lib/agent-identity'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'
import type { PresenceView } from '../../../providers/PresenceProvider'
import { Pill } from '../../primitives/Pill'
import { UserAvatar, type AvatarSources } from '../../shared/UserAvatar'
import type { OptimisticMessage } from './channel-feed'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { StatusBadge } from './ChannelMessageRow'
import { MessageMarkdown } from '../../shared/MessageMarkdown'

type OptimisticMessageRowProps = {
  entry: OptimisticMessage
  getPresence: (userId: string | null | undefined) => PresenceView | null
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  renderContent: (text: string) => ReactNode
  token: string | null
}

export const OptimisticMessageRow = ({
  entry,
  getPresence,
  meAvatar,
  meDisplayName,
  meUserId,
  renderContent,
  token,
}: OptimisticMessageRowProps) => {
  const { t } = useTranslation('channels')
  return (
    <article className="admin-msg-row relative py-1" data-author="me" data-testid="optimistic-message">
      <UserAvatar
        avatarAttachmentId={meAvatar.avatarAttachmentId}
        avatarUrl={meAvatar.avatarUrl}
        displayName={meDisplayName}
        size={36}
        token={token}
        userId={meUserId}
      />
      <div className="admin-msg-main min-w-0 flex-1">
        <div className="admin-msg-head flex items-baseline gap-2">
          <span className="text-sm font-bold text-[var(--tx)]">{meDisplayName}</span>
          <StatusBadge presence={getPresence(meUserId)} />
          {entry.status === 'failed' ? (
            <Pill className="font-semibold" radius="chip" size="sm" tone="danger" uppercase={false}>
              {t('messageFeed.failed')}
            </Pill>
          ) : (
            <span
              className="inline-flex items-center gap-1 text-xs text-[color:var(--tx3)]"
              title={t('messageFeed.sending')}
            >
              {t('messageFeed.sendingShort')}
              <span className="streaming-dot" />
            </span>
          )}
        </div>
        <div className="admin-msg-body mt-0.5">
          <MessageMarkdown renderInlineText={renderContent}>{entry.content}</MessageMarkdown>
        </div>
      </div>
    </article>
  )
}

type StreamingMessageRowProps = {
  agent: AgentIdentity | null
  displayName: string | null
  entry: PendingStreamMessage
  isDedicatedAgentConversation: boolean
  renderContent: (text: string) => ReactNode
  token: string | null
}

export const StreamingMessageRow = ({
  agent,
  displayName,
  entry,
  isDedicatedAgentConversation,
  renderContent,
  token,
}: StreamingMessageRowProps) => {
  const { t } = useTranslation('channels')
  return (
    <article className="admin-msg-row relative py-1" data-author="agent" data-testid="streaming-message">
      <AgentAvatar agent={agent} token={token} />
      <div className="admin-msg-main min-w-0 flex-1">
        <div className="admin-msg-head flex items-baseline gap-2">
          <span className="text-sm font-bold text-[var(--tx)]">{displayName}</span>
          <span
            className={[
              'inline-flex items-center rounded',
              'bg-[var(--accent-soft)] px-2 py-0.5',
              'text-[11px] font-semibold text-[var(--thinking)]',
            ].join(' ')}
          >
            {isDedicatedAgentConversation ? t('messageFeed.thinking') : t('messageFeed.running')}
          </span>
        </div>
        <div className="admin-msg-body mt-0.5 border-l-2 border-[var(--accent)] pl-3">
          <MessageMarkdown renderInlineText={renderContent}>
            {entry.content
              ? entry.content
              : isDedicatedAgentConversation
                ? t('messageFeed.namedThinking', { name: displayName })
                : t('messageFeed.thinkingPlaceholder')}
          </MessageMarkdown>
          <span className="streaming-dot" />
        </div>
      </div>
    </article>
  )
}
