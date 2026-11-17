import { IdentityTile } from '../../components/primitives/IdentityTile'
import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { UserAvatar } from '../../components/shared/UserAvatar'
import type { AgentRecord, UserRecord } from '../../lib/api-client'
import { familyAsset } from '../shell'
import type { FamilyChat } from './chat-list'

/** A person's picture, from their record. */
export const FamilyPersonPicture = ({ size, token, user }: {
  size: number
  token: string | null
  user: UserRecord
}) => (
  <UserAvatar avatarAttachmentId={user.avatarAttachmentId ?? undefined} avatarUrl={user.avatarUrl ?? undefined}
    displayName={user.displayName} size={size} token={token} userId={user.id} />
)

const Helper = ({ agent, size, token }: { agent: AgentRecord; size: number; token: string | null }) => (
  <AgentAvatar agent={agent} size={size} token={token} />
)

/**
 * A chat's picture: the family's mark for the family chat, the other person or
 * the helper for a one-to-one chat, and up to two of the people in it for a
 * group chat, the second over the first's corner.
 */
export const FamilyChatPicture = ({ assistant, chat, name, size = 44, token }: {
  assistant: AgentRecord | null
  chat: FamilyChat
  name: string
  size?: number
  token: string | null
}) => {
  if (chat.kind === 'family') {
    return (
      <IdentityTile background="var(--family-loch)" color="var(--family-ink)" fit="contain"
        fallback={{ kind: 'initials', text: name.slice(0, 1).toUpperCase() }}
        imageUrl={familyAsset('logo/mark.png')} label={name} size={size} />
    )
  }
  if (chat.personalAssistant && assistant) return <Helper agent={{ ...assistant, name }} size={size} token={token} />
  const pictures = [
    ...chat.people.map((user) => ({ id: `person:${user.id}`, node: (px: number) => <FamilyPersonPicture size={px} token={token} user={user} /> })),
    ...chat.helpers.map((agent) => ({ id: `helper:${agent.id}`, node: (px: number) => <Helper agent={agent} size={px} token={token} /> })),
  ]
  if (pictures.length === 0) {
    return (
      <IdentityTile background="var(--family-soft)" color="var(--family-muted)"
        fallback={{ kind: 'initials', text: name.slice(0, 1).toUpperCase() }} imageUrl={null} label={name} size={size} />
    )
  }
  if (chat.kind !== 'group' || pictures.length === 1) return pictures[0]!.node(size)
  const small = Math.round(size * 0.72)
  return (
    <span aria-hidden className="family-chat-pictures" style={{ height: size, width: size }}>
      <span className="family-chat-picture-back">{pictures[0]!.node(small)}</span>
      <span className="family-chat-picture-front">{pictures[1]!.node(small)}</span>
    </span>
  )
}
