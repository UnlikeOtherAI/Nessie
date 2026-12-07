import type { PrismaClient } from '@prisma/client'
import {
  resolveDisclosureViewer, resolveLiveEntitlementDecision, viewerSatisfiesBasis,
  type HumanAuthorityAdmission, type UoaAssuranceResolver,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { BasisScope, ConsumedSourceSink } from './disclosure-basis.js'
import { teamAudienceBeyondTeamReadable, teamAudienceRefusal } from './crm-write-disclosure.js'
import { emitWorkerAuditEvent } from './policy.js'

/*
 * Requester authority (docs/standards/disclosure-boundaries.md, "Requester
 * authority"). A write into a team-readable surface that has no disclosure
 * basis of its own may hold what the run read when the person whose own live
 * turn the run is serving is in that surface's audience and can, right now,
 * read every source. That person could have pasted it there by hand. What the
 * team already reads needs nobody; a run with nobody behind it releases nothing.
 * Who wrote the sources, how wide the audience is and what a model makes of the
 * request do not enter the decision.
 */

export type LiveRequester = { userId: string; messageId: string }

/**
 * The person whose own turn is open on this run (`openRunRequestedReads`: an
 * interactive human turn, read as that person, not a delegation), acting as
 * themselves and for no platform purpose. A schedule, a trigger, a policy
 * replay or a delegated child has none.
 */
export const liveRequesterOf = (
  sources: Pick<ConsumedSourceSink, 'requester'>, actorContext: AuthorizedActionContext,
): LiveRequester | null => {
  const asker = sources.requester()
  if (!asker || actorContext.actor.actorType !== 'user' || actorContext.actor.actorId !== asker.userId
    || actorContext.actionContext.purpose) return null
  return { userId: asker.userId, messageId: asker.messageId }
}

export type WriteRefusal = 'no_live_requester' | 'requester_unavailable' | 'requester_outside_audience'
  | 'requester_cannot_read'

export type WriteRelease =
  | { kind: 'team_common' }
  | { kind: 'released'; requesterUserId: string; scopes: BasisScope[] }
  | { kind: 'refused'; reason: WriteRefusal; scopes: BasisScope[]; requesterUserId: string | null }

export type WriteReleaseInput = {
  prisma: PrismaClient
  actorContext: AuthorizedActionContext
  sources: ConsumedSourceSink
  humanAuthorityAdmission?: HumanAuthorityAdmission
  uoaAssuranceResolver?: UoaAssuranceResolver
  /** The surface is read by every member of this team. */
  destination: { organizationId: string; teamId: string }
  /**
   * Whether a private conversation's own scope needs releasing. The Personal
   * Assistant's own conversation stays its owner's, as the private-conversation
   * gate leaves it, so its runs pass `false`.
   */
  releasesPrivateConversations: boolean
}

const keyOf = (scope: BasisScope) => `${scope.scopeType}:${scope.scopeId}`

export const resolveWriteRelease = async (input: WriteReleaseInput): Promise<WriteRelease> => {
  const { organizationId, teamId } = input.destination
  const beyond = await teamAudienceBeyondTeamReadable(input.prisma, input.sources, input.destination)
  const scopes = [...beyond.blocking, ...(input.releasesPrivateConversations ? beyond.privateConversation : [])]
  if (scopes.length === 0) return { kind: 'team_common' }
  const requester = liveRequesterOf(input.sources, input.actorContext)
  if (!requester) return { kind: 'refused', reason: 'no_live_requester', scopes, requesterUserId: null }
  const refused = (reason: WriteRefusal, unread = scopes): WriteRelease =>
    ({ kind: 'refused', reason, scopes: unread, requesterUserId: requester.userId })
  const scope = { organizationId, teamId, userId: requester.userId,
    uoaIdentity: input.actorContext.actionContext.uoaIdentity }
  const decision = input.humanAuthorityAdmission ? await input.humanAuthorityAdmission(scope)
    : await resolveLiveEntitlementDecision(input.prisma, scope, { assuranceResolver: input.uoaAssuranceResolver })
  if (decision.status !== 'allowed') return refused('requester_unavailable')
  const viewer = await resolveDisclosureViewer(input.prisma, organizationId, requester.userId,
    { liveEntitlements: decision.entitlements, teamId, requiredScopes: scopes })
  if (viewer.kind !== 'user') return refused('requester_unavailable')
  const reachable = new Set(viewer.scopes.map(keyOf))
  if (!reachable.has(`team:${teamId}`)) return refused('requester_outside_audience')
  if (!viewerSatisfiesBasis(scopes, viewer)) {
    return refused('requester_cannot_read', scopes.filter(source => !reachable.has(keyOf(source))))
  }
  return { kind: 'released', requesterUserId: requester.userId, scopes }
}

export type ReleasableWrite = Omit<WriteReleaseInput, 'sources'> & {
  sources: ConsumedSourceSink | undefined
  agentId: string
  runId: string
  toolName: string
  /** The surface, as the refusal names it ("the Outbox"), and what was not done ("nothing was prepared"). */
  surface: string
  outcome: string
}

const refusalText = (write: ReleasableWrite, release: Extract<WriteRelease, { kind: 'refused' }>): string => {
  if (release.reason === 'requester_unavailable') {
    return `Nessie could not check what the person asking may read right now, so ${write.outcome}.`
  }
  if (release.reason === 'requester_outside_audience') {
    return `The person asking is not a member of the team that reads ${write.surface}, so ${write.outcome}.`
  }
  return teamAudienceRefusal(release.scopes, write.surface, write.outcome, release.reason === 'requester_cannot_read'
    ? { instead: 'The person asking may not read it either.' } : {})
}

/** Refuses a write the run may not make, and records every release and refusal. */
export const assertWriteReleasable = async (write: ReleasableWrite): Promise<void> => {
  if (!write.sources) throw new Error(`This run keeps no record of what it read, so ${write.outcome}.`)
  const release = await resolveWriteRelease({ ...write, sources: write.sources })
  if (release.kind === 'team_common') return
  await emitWorkerAuditEvent(write.prisma, write.actorContext, {
    action: 'disclosure.write_release',
    metadata: { agentId: write.agentId, runId: write.runId, toolId: write.toolName,
      requesterUserId: release.requesterUserId, scopes: release.scopes },
    outcome: release.kind === 'released' ? 'success' : 'denied',
    ...(release.kind === 'refused' ? { reason: release.reason } : {}),
    resourceId: write.toolName,
    resourceType: 'tool',
    tenantOverride: write.destination,
  })
  if (release.kind === 'refused') throw new Error(refusalText(write, release))
}
