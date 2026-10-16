import type { PersonalAssistantPresenceParticipant } from '../../../lib/api-client'

export const EMPTY_PERSONAL_ASSISTANT_PRESENCES: PersonalAssistantPresenceParticipant[] = []

export const personalAssistantPresenceKey = (
  agentId: string,
  principalUserId: string,
): string => `${agentId}:${principalUserId}`

/** Only the viewer's own system projection receives app-controlled copy. */
export const personalAssistantDisplayName = (
  presence: PersonalAssistantPresenceParticipant,
  viewerUserId: string | null | undefined,
  translatedOwnName: string,
): string => presence.principalUserId === viewerUserId
  ? translatedOwnName
  : presence.displayName

export const indexPersonalAssistantPresences = (
  presences: PersonalAssistantPresenceParticipant[],
): Map<string, PersonalAssistantPresenceParticipant> => new Map(
  presences.map((presence) => [
    personalAssistantPresenceKey(presence.agentId, presence.principalUserId),
    presence,
  ]),
)
