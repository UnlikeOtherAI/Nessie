import type {
  AgentRecord, PersonalAssistantPresenceParticipant, ThreadMessageRecord, UserRecord,
} from '../../../lib/api-client'
import type { AvatarSources } from '../../shared/UserAvatar'

/** Who is in the conversation, as the rows and drawers project them. */

// The channel drawer accepts this union so a PA presence stays a participant
// projection instead of being coerced into the private AgentRecord surface.
export type ChannelAgentParticipant = AgentRecord | PersonalAssistantPresenceParticipant

export type MessageUserIdentity = {
  avatarAvailable?: boolean
  avatarAttachmentId?: string | null
  avatarUrl?: string | null
  displayName: string | null
  id: string
}

/** Embedded author presence is distinct from an optimistic row without metadata. */
export const messageUserIdentity = (
  message: Pick<ThreadMessageRecord, 'role' | 'userId' | 'author'>,
  meUserId: string,
  meAvatar: AvatarSources,
  fallbackName: string,
): MessageUserIdentity | null => {
  if (message.role !== 'user' || !message.userId) return null
  if (message.author) return { ...message.author, id: message.userId }
  return { ...(message.userId === meUserId ? meAvatar : {}), displayName: fallbackName, id: message.userId }
}

/** A selected drawer stays on the same person while admitted author presentation refreshes. */
export const currentMessageUserIdentity = (
  target: MessageUserIdentity,
  messages: readonly ThreadMessageRecord[],
): MessageUserIdentity => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user' && message.userId === target.id && message.author?.id === target.id) {
      return { ...message.author, id: target.id }
    }
  }
  return target
}

/** Canonical historical identities cannot be replaced by an older directory projection. */
export const messageUserDetails = (target: MessageUserIdentity, users: UserRecord[]) => {
  const fullUser = users.find((entry) => entry.id === target.id)
  const useDirectory = target.avatarAvailable === undefined && target.displayName !== null
  return {
    ...target,
    activeStatus: fullUser?.activeStatus,
    avatarAttachmentId: useDirectory
      ? fullUser?.avatarAttachmentId ?? target.avatarAttachmentId : target.avatarAttachmentId,
    avatarUrl: useDirectory ? fullUser?.avatarUrl ?? target.avatarUrl : target.avatarUrl,
    email: useDirectory ? fullUser?.email : undefined,
    role: useDirectory ? fullUser?.role : undefined,
    displayName: useDirectory ? fullUser?.displayName ?? target.displayName : target.displayName,
  }
}
