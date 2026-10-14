import { userDisplayLabel } from '../../../lib/user-display-label'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAgentIdentity } from '../../../providers/AgentIdentityProvider'
import { ChannelMessageBody } from './ChannelMessageBody'
import { formatClock, getDisplayName } from './channel-feed'

/** The existing chat payload renderer inside another owning surface. Cards keep their original authority. */
export const ProjectedThreadMessage = ({ message }: { message: ThreadMessageRecord }) => {
  const { me, token } = useAuthSession()
  const agent = useAgentIdentity(message.agentId)
  const name = getDisplayName(message, userDisplayLabel(me?.user.displayName), agent)
  return <article data-agent-message={message.id} className="min-w-0">
    <div className="flex items-baseline gap-2 text-xs text-[color:var(--tx3)]">
      <span>{name}</span><time dateTime={message.createdAt}>{formatClock(message.createdAt)}</time>
    </div>
    <ChannelMessageBody canDelete={false} canEdit={false} editingContent="" isEditingMessage={false}
      isExternalAgentConversation={false} meUserId={me?.user.id ?? ''} message={message}
      onAddReaction={() => undefined} onCancelEdit={() => undefined} onChangeEditingContent={() => undefined}
      onConfirmDelete={() => undefined} onStartEdit={() => undefined} onSubmitEdit={() => undefined}
      readOnly renderContent={(text) => text} resolveReactorName={() => ''} token={token} updatePending={false} />
  </article>
}
