import type { PrismaClient } from '@prisma/client'
import {
  DEV_SECTION_SCOPE, requiresDirectDisclosureAccess,
  resolveDisclosureViewer, resolveLiveEntitlementDecision, viewerSatisfiesBasis,
  type HumanAuthorityAdmission, type UoaAssuranceResolver,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { BasisScope, ConsumedSourceSink } from './disclosure-basis.js'
import { teamAudienceBeyondTeamReadable, teamAudienceRefusal } from './team-audience.js'
import { emitWorkerAuditEvent } from './policy.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { RunContext } from './types.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import type { DelegatedDraftRequester } from '../delegation/chat-requester.js'

/*
 * Requester authority (docs/standards/disclosure-boundaries/requester-authority.md).
 * A write into a team-readable surface that has no disclosure
 * basis of its own may hold what the run read when the person whose own live
 * turn the run is serving is in that surface's audience and can, right now,
 * read every source. That person could have pasted it there by hand. What the
 * team already reads needs nobody; a run with nobody behind it releases nothing.
 * A message into another room keeps its stamp and is shared into that room on
 * the same decision (`send_message`, `message-delivery.ts`).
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
  | 'requester_cannot_read' | 'exact_space_restricted' | 'dev_section_restricted'

export type WriteRelease =
  | { kind: 'team_common' }
  | { kind: 'released'; requesterUserId: string; scopes: BasisScope[] }
  | { kind: 'refused'; reason: WriteRefusal; scopes: BasisScope[]; requesterUserId: string | null }

/**
 * Who reads the surface: every member of the team, everyone who reads that
 * project of it (`projectId`), or everyone who reads that room of it
 * (`channelId`: the whole team for an ordinary public channel, its members
 * for any other).
 */
export type WriteDestination = { organizationId: string; teamId: string; projectId?: string; channelId?: string }

/** What the run read, and what the call itself is about to read, with the person whose turn is open. */
export type ReleasableSources = Pick<ConsumedSourceSink, 'list' | 'privateConversationSources' | 'requester'>

export type WriteReleaseInput = {
  prisma: PrismaClient
  actorContext: AuthorizedActionContext
  sources: ReleasableSources
  humanAuthorityAdmission?: HumanAuthorityAdmission
  uoaAssuranceResolver?: UoaAssuranceResolver
  destination: WriteDestination
  /** A verified chat assignment, only for preparing or revising a reviewed Outbox draft. */
  draftRequester?: DelegatedDraftRequester | null
  /**
   * Whether a private conversation's own scope needs releasing. On a surface
   * with no basis of its own the Personal Assistant's own conversation stays
   * its owner's, as the private-conversation gate leaves it, so its runs pass
   * `false`. A message into another room keeps that scope in its stamp, so a
   * share of it always passes `true`.
   */
  releasesPrivateConversations: boolean
}

const keyOf = (scope: BasisScope) => `${scope.scopeType}:${scope.scopeId}`

/**
 * The room scope a person must hold to read the destination room: none when
 * every member of the team reads it (the same team-readable test as a source,
 * `teamAudienceBeyondTeamReadable`), its own channel scope otherwise, which a
 * disclosure viewer holds only through membership.
 */
const roomAudience = async (prisma: PrismaClient, destination: WriteDestination): Promise<BasisScope[]> => {
  if (!destination.channelId) return []
  const room: BasisScope = { scopeType: 'channel', scopeId: destination.channelId }
  return (await teamAudienceBeyondTeamReadable(prisma,
    { list: () => [room], privateConversationSources: () => [] }, destination)).blocking
}

export const resolveWriteRelease = async (input: WriteReleaseInput): Promise<WriteRelease> => {
  const { organizationId, teamId, projectId } = input.destination
  const beyond = await teamAudienceBeyondTeamReadable(input.prisma, input.sources, input.destination)
  const scopes = [...beyond.blocking, ...(input.releasesPrivateConversations ? beyond.privateConversation : [])]
  if (scopes.length === 0 && !input.draftRequester) return { kind: 'team_common' }
  const requester = liveRequesterOf(input.sources, input.actorContext) ?? input.draftRequester
  if (scopes.some(requiresDirectDisclosureAccess)) {
    const reason = scopes.some(scope => scope.scopeType === DEV_SECTION_SCOPE)
      ? 'dev_section_restricted' : 'exact_space_restricted'
    return { kind: 'refused', reason, scopes, requesterUserId: requester?.userId ?? null }
  }
  if (!requester) return { kind: 'refused', reason: 'no_live_requester', scopes, requesterUserId: null }
  const refused = (reason: WriteRefusal, unread = scopes): WriteRelease =>
    ({ kind: 'refused', reason, scopes: unread, requesterUserId: requester.userId })
  const scope = { organizationId, teamId, userId: requester.userId,
    uoaIdentity: input.actorContext.actionContext.uoaIdentity }
  const decision = input.humanAuthorityAdmission ? await input.humanAuthorityAdmission(scope)
    : await resolveLiveEntitlementDecision(input.prisma, scope, { assuranceResolver: input.uoaAssuranceResolver })
  if (decision.status !== 'allowed') return refused('requester_unavailable')
  const audience = [{ scopeType: 'team', scopeId: teamId },
    ...(projectId ? [{ scopeType: 'project', scopeId: projectId }] : []),
    ...await roomAudience(input.prisma, input.destination)]
  const viewer = await resolveDisclosureViewer(input.prisma, organizationId, requester.userId,
    { liveEntitlements: decision.entitlements, teamId, requiredScopes: [...audience, ...scopes] })
  if (viewer.kind !== 'user') return refused('requester_unavailable')
  const reachable = new Set(viewer.scopes.map(keyOf))
  if (!audience.every(member => reachable.has(keyOf(member)))) return refused('requester_outside_audience')
  if (!viewerSatisfiesBasis(scopes, viewer)) {
    return refused('requester_cannot_read', scopes.filter(source => !reachable.has(keyOf(source))))
  }
  return { kind: 'released', requesterUserId: requester.userId, scopes }
}

/** How a refusal names the surface and who reads it (`teamAudienceRefusal`). */
export type WriteWording = {
  /** The surface ("the Outbox") and what was not done ("nothing was prepared"). */
  surface: string
  outcome: string
  /** Who reads the surface, when not the channel's team ("Everyone who reads this table's project"). */
  readers?: string
  /** What a person can do instead, when the run has nobody asking. */
  instead?: string
}

/** A write's release input with the run and tool it is recorded against. */
export type AuditedWrite = WriteReleaseInput & { agentId: string; runId: string; toolName: string }

export type ReleasableWrite = Omit<AuditedWrite, 'sources'> & WriteWording & {
  sources: ReleasableSources | undefined
}

const refusalText = (write: ReleasableWrite, release: Extract<WriteRelease, { kind: 'refused' }>): string => {
  if (release.reason === 'dev_section_restricted') {
    return `Build details require Dev access for each reader, so ${write.outcome}.`
  }
  if (release.reason === 'requester_unavailable') {
    return `Nessie could not check what the person asking may read right now, so ${write.outcome}.`
  }
  if (release.reason === 'requester_outside_audience') {
    return `The person asking cannot read ${write.surface}, so ${write.outcome}.`
  }
  return teamAudienceRefusal(release.scopes, write.surface, write.outcome, {
    ...(write.readers ? { readers: write.readers } : {}),
    ...(release.reason === 'requester_cannot_read' ? { instead: 'The person asking may not read it either.' }
      : write.instead ? { instead: write.instead } : {}),
  })
}

/**
 * `resolveWriteRelease`, recording every release and refusal. A surface that
 * keeps the run's basis when nothing is released (a message into another
 * room stays stamped) reads the answer; every other one refuses through
 * `assertWriteReleasable`.
 */
export const releaseWrite = async (write: AuditedWrite): Promise<WriteRelease> => {
  const release = await resolveWriteRelease(write)
  if (release.kind === 'team_common') return release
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
  return release
}

/** Refuses a write the run may not make, and records every release and refusal. */
export const assertWriteReleasable = async (write: ReleasableWrite): Promise<void> => {
  if (!write.sources) throw new Error(`This run keeps no record of what it read, so ${write.outcome}.`)
  const release = await releaseWrite({ ...write, sources: write.sources })
  if (release.kind === 'refused') throw new Error(refusalText(write, release))
}

/**
 * `assertWriteReleasable` for a builtin tool's own call: the run's sources,
 * its person and its team unless the destination names another, and its
 * agent kind for the Personal Assistant's own conversation.
 */
export const assertRunWriteReleasable = (
  context: BuiltinToolRuntimeContext, write: WriteWording & {
    toolName: string
    destination?: Partial<WriteDestination>
    draftRequester?: WriteReleaseInput['draftRequester']
    /** The run's sources with what the call reads itself; the run's own by default. */
    sources?: ReleasableSources
  },
): Promise<void> => assertWriteReleasable({
  prisma: context.prisma, actorContext: context.actorContext, sources: write.sources ?? context.consumedSources,
  humanAuthorityAdmission: context.humanAuthorityAdmission, uoaAssuranceResolver: context.uoaAssuranceResolver,
  destination: { organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
    ...write.destination },
  releasesPrivateConversations: context.agentKind === 'shared',
  draftRequester: write.draftRequester,
  agentId: context.agentId, runId: context.run.id, toolName: write.toolName,
  surface: write.surface, outcome: write.outcome,
  ...(write.readers ? { readers: write.readers } : {}), ...(write.instead ? { instead: write.instead } : {}),
})

/**
 * Whether the person whose live turn this is, in the run's team, can read
 * right now every source the run consumed beyond the team's own material
 * (private conversations included). The pre-dispatch gate asks it once per
 * call that a private source would otherwise close
 * (`blocksPrivateConversationWrite`); the handler's own destination check
 * still decides the write.
 */
export const requesterReadsEverySource = async (
  input: Omit<WriteReleaseInput, 'releasesPrivateConversations'>,
): Promise<boolean> =>
  (await resolveWriteRelease({ ...input, releasesPrivateConversations: true })).kind !== 'refused'

/** `requesterReadsEverySource` for the pre-dispatch gate, asked only when a shared agent read private conversation. */
export const gateRequesterReads = async (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext,
): Promise<boolean> => context.agent.agentKind === 'shared'
  && context.consumedSources.privateConversationSources().length > 0
  && requesterReadsEverySource({ prisma, actorContext, sources: context.consumedSources,
    humanAuthorityAdmission: context.humanAuthorityAdmission, uoaAssuranceResolver: context.uoaAssuranceResolver,
    destination: { organizationId: context.channel.organizationId,
      teamId: context.channel.owningTeamId ?? actorContext.tenant.teamId ?? '' } })
