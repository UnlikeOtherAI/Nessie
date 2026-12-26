import { FamDisc } from '@nessie/family-ui'
import { IdentityTile } from '../../components/primitives/IdentityTile'
import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { UserAvatar } from '../../components/shared/UserAvatar'
import type { UserRecord } from '../../lib/api-client'
import { HelperPortrait, WHOLE_FAMILY } from '../shell'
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

/**
 * A chat's picture: the whole family for the family chat, the other person or
 * the helper for a one-to-one chat, and up to two of the people in it for a
 * group chat, the second over the first's corner.
 */
export const FamilyChatPicture = ({ chat, name, size = 40, token }: {
  chat: FamilyChat
  name: string
  size?: number
  token: string | null
}) => {
  if (chat.kind === 'family') return <FamDisc person={WHOLE_FAMILY} size="large" />
  // Each person's assistant is the family's Nessie, drawn as the family draws her.
  if (chat.personalAssistant) return <HelperPortrait helper="nessie" label={name} size={size} />
  const pictures = [
    ...chat.people.map((user) => ({ id: `person:${user.id}`, node: (px: number) => <FamilyPersonPicture size={px} token={token} user={user} /> })),
    ...chat.helpers.map((agent) => ({ id: `helper:${agent.id}`, node: (px: number) => <AgentAvatar agent={agent} size={px} token={token} /> })),
  ]
  if (pictures.length === 0) {
    return (
      <IdentityTile background="var(--family-soft)" color="var(--family-muted)"
        fallback={{ kind: 'initials', text: name.slice(0, 1).toUpperCase() }} imageUrl={null} label={name} size={size} />
    )
  }
  if (chat.kind !== 'group' || pictures.length === 1) return pictures[0]!.node(size)
  const small = Math.round(size * 0.64)
  return (
    <span aria-hidden className="family-chat-pictures" style={{ height: size, width: size }}>
      <span className="family-chat-picture-back">{pictures[0]!.node(small)}</span>
      <span className="family-chat-picture-front">{pictures[1]!.node(small)}</span>
    </span>
  )
}
