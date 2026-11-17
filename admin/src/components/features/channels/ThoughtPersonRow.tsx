import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDisplayUsers } from '../../../facades/users/display'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { useAgentIdentity } from '../../../providers/AgentIdentityProvider'

type ThoughtPersonRowProps = {
  /** Beside the name: the jump to a chat message. */
  action?: ReactNode
  authorUserId: string | null
  authorAgentId?: string | null
  /** The words; null while the full log has not been read, when the fixed line stands in. */
  content: string | null
  /** Not read yet: the frame is dashed, like the bubble's. */
  pending?: boolean
  /** Under the words: whether the run has read it yet, or never did. */
  status?: ReactNode
  token: string | null
}

const AVATAR_SIZE = 24

/**
 * A person in a run's thought process: what somebody wrote to the run, with
 * their picture and name, so anyone reading the record can see who turned it.
 * A chat message the run read and a thought steer look the same here; only the
 * actions differ.
 */
export const ThoughtPersonRow = ({
  action, authorAgentId, authorUserId, content, pending = false, status, token,
}: ThoughtPersonRowProps) => {
  const { t } = useTranslation('channels')
  const me = useOptionalAuthSession()?.me ?? null
  // The directory the composers' mention gate reads; the viewer is answered
  // from their own session, which every surface already holds.
  const { data: users = [] } = useDisplayUsers()
  const agent = useAgentIdentity(authorAgentId)
  const person = authorUserId && me?.user.id === authorUserId
    ? me.user
    : users.find((user) => user.id === authorUserId) ?? null
  const name = authorAgentId ? agent?.name ?? t('steering.thought.agentAuthor') : person?.displayName ?? t('reactions.someone')
  return (
    <div
      className={[
        'mt-3 flex items-start gap-2.5 rounded-lg border px-3 py-2',
        pending ? 'border-dashed border-[color:var(--border-strong)]' : 'border-[color:var(--sep)] bg-[var(--panel-soft)]',
      ].join(' ')}
      data-pending={pending ? 'true' : undefined}
      data-testid="thought-person-row"
    >
      {authorAgentId ? (
        <AgentAvatar agentId={authorAgentId} size={AVATAR_SIZE} token={token} />
      ) : <UserAvatar
        avatarAttachmentId={person?.avatarAttachmentId ?? undefined}
        avatarUrl={person?.avatarUrl ?? undefined}
        displayName={name}
        size={AVATAR_SIZE}
        token={token}
        userId={authorUserId ?? undefined}
      />}
      <div className="min-w-0 flex-1">
        <div className="flex min-h-6 items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-semibold text-[var(--tx)]">{name}</span>
          {action}
        </div>
        {content === null ? (
          <p className="text-sm italic leading-6 text-[color:var(--tx3)]">{t('thinking.readingMessages')}</p>
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-[var(--tx)]">{content}</p>
        )}
        {status ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[color:var(--tx3)]">
            {status}
          </div>
        ) : null}
      </div>
    </div>
  )
}
