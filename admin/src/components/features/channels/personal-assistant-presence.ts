import type { PersonalAssistantPresenceParticipant } from '../../../lib/api-client'

export const personalAssistantPresenceKey = (
  agentId: string,
  principalUserId: string,
): string => `${agentId}:${principalUserId}`

/** Own PA keeps product copy; an unnamed peer PA receives the same generic label. */
export const personalAssistantDisplayName = (
  presence: PersonalAssistantPresenceParticipant,
  viewerUserId: string | null | undefined,
  translatedOwnName: string,
): string => presence.principalUserId === viewerUserId
  ? translatedOwnName
  : presence.displayName ?? translatedOwnName

export const indexPersonalAssistantPresences = (
  presences: PersonalAssistantPresenceParticipant[],
): Map<string, PersonalAssistantPresenceParticipant> => new Map(
  presences.map((presence) => [
    personalAssistantPresenceKey(presence.agentId, presence.principalUserId),
    presence,
  ]),
)
