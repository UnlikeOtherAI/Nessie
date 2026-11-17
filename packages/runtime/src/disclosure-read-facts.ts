import type { DisclosureViewer } from './disclosure-predicate.js'
import type { LiveEntitlements } from './uoa-live-entitlements.js'

export type DisclosureReadSubject = { agentId: string | null; channelId: string; messageId: string | null }
export type DisclosureGrantAbsence = { organizationId: string; subjects: readonly DisclosureReadSubject[];
  anyLiveGrant: boolean }

/** Server-only, request-local facts; neither an execution receipt nor permission to grant material. */
export type DisclosureBasisReadFacts = {
  organizationId: string; userId: string; channelId: string; owningTeamId: string | null
  viewer: DisclosureViewer
  grantAbsence?: () => Promise<DisclosureGrantAbsence>
}

export const exactDisclosureReadFacts = (input: { organizationId: string; userId: string; channelId: string;
  liveEntitlements?: LiveEntitlements; readFacts?: DisclosureBasisReadFacts }): DisclosureBasisReadFacts | null => {
  const facts = input.readFacts
  return facts?.organizationId === input.organizationId && facts.userId === input.userId
    && facts.channelId === input.channelId && input.liveEntitlements
    && input.liveEntitlements.kind !== 'denied'
    && input.liveEntitlements.organizationId === input.organizationId && input.liveEntitlements.userId === input.userId
    && facts.viewer.kind === 'user' && facts.viewer.userId === input.userId
    && facts.viewer.teamId === facts.owningTeamId
    && (input.liveEntitlements.kind !== 'uoa' || !facts.owningTeamId
      || input.liveEntitlements.teamIds.includes(facts.owningTeamId)) ? facts : null
}

export const disclosureGrantAbsent = (facts: DisclosureGrantAbsence,
  input: DisclosureReadSubject & { organizationId: string }): boolean =>
  !facts.anyLiveGrant && facts.organizationId === input.organizationId && facts.subjects.some(subject =>
    subject.agentId === input.agentId && subject.channelId === input.channelId && subject.messageId === input.messageId)
