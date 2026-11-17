import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import {
  canUserReadDisclosureBasis,
  type LiveEntitlements,
  liveEntitlementsMatchReader,
  type DisclosureViewer,
  type DisclosureBasisReadFacts,
  type DisclosureGrantAbsence,
  type RunBasisReadFacts,
  type MailboxAuthorityDeps,
  partitionByDisclosure,
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  viewerSatisfiesBasis,
} from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import type { AgentVisibilityScope } from '@nessie/team-admin'

import { canUserReadRunBasis } from './run-disclosure.js'
import type { AgentPageSourceMailbox } from './agent-page-run-source-sql.js'

export type DisclosureAgentVisibilityScope = AgentVisibilityScope & {
  preparedViewer?: (basis?: readonly { scopeType: string; scopeId: string }[]) => Promise<DisclosureViewer>
  preparedGrantAbsence?: () => Promise<DisclosureGrantAbsence>
  preparedMailboxAuthority?: (source: AgentPageSourceMailbox) => Promise<MailboxAuthorityDeps['preparedRead']>
  /** The selected team: a channel of another team is unreadable whatever the viewer's membership. */
  sourceActor?: AuthorizedActionContext
  liveEntitlements?: LiveEntitlements
  teamId: string
  uoaIdentity: UoaSessionIdentity | undefined
}

/**
 * Agent ownership and ordinary channel visibility decide whether a person can
 * find a run. Provenance decides whether they can read what that run learned.
 */
export const filterReadableAgentRuns = async <TRun extends { id: string }>(
  prisma: PrismaClient,
  runs: readonly TRun[],
  visibility?: DisclosureAgentVisibilityScope,
  prepared?: Map<string, { owningTeamId: string | null; basisScopes: Array<{ scopeType: string; scopeId: string }>;
    agentId?: string | null; thread?: { channelId: string } }>,
): Promise<TRun[]> => {
  if (runs.length === 0) return []

  if (!visibility) {
    // A caller without a human viewer can only receive the public outcome.
    const results = await Promise.all(runs.map(async (run) => ({
      run,
      basis: await prisma.runBasisScope.findMany({
        where: { runId: run.id },
        select: { id: true },
        take: 1,
      }),
    })))
    return results.filter(({ basis }) => basis.length === 0).map(({ run }) => run)
  }

  const results = await Promise.all(runs.map(async (run) => {
    const proof = visibility.liveEntitlements
    const exact = !proof || liveEntitlementsMatchReader(proof, visibility.organizationId, visibility.userId)
    const known = exact ? prepared?.get(run.id) : undefined
    if (known && known.basisScopes.length === 0) return { run, readable: true }
    let readFacts: RunBasisReadFacts | undefined
    if (known && known.owningTeamId === visibility.teamId && visibility.preparedViewer) {
      const viewer = await visibility.preparedViewer(known.basisScopes)
      if (viewer.kind === 'user' && viewer.userId === visibility.userId && viewer.teamId === known.owningTeamId
        && viewerSatisfiesBasis(known.basisScopes, viewer)) return { run, readable: true }
      if (known.thread && known.agentId !== undefined) readFacts = {
        organizationId: visibility.organizationId, userId: visibility.userId, teamId: visibility.teamId,
        uoaMembershipVerified: visibility.liveEntitlements?.kind === 'uoa', runId: run.id,
        basis: known.basisScopes, source: { agentId: known.agentId, thread: known.thread },
        disclosure: { organizationId: visibility.organizationId, userId: visibility.userId,
          channelId: known.thread.channelId, owningTeamId: known.owningTeamId, viewer,
          grantAbsence: visibility.preparedGrantAbsence },
      }
    }
    return { readable: await canUserReadRunBasis(prisma, {
      organizationId: visibility.organizationId, sourceActor: visibility.sourceActor,
      liveEntitlements: visibility.liveEntitlements,
      runId: run.id,
      uoaIdentity: visibility.uoaIdentity,
      userId: visibility.userId,
      readFacts,
    }),
    run }
  }))
  return results.filter(({ readable }) => readable).map(({ run }) => run)
}

export type AgentMessageDisclosureCandidate = {
  owningTeamId?: string | null
  agentId: string | null
  basisScopes: Array<{ scopeId: string; scopeType: string }>
  disclosureSources: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
  id: string
  thread: { channelId: string }
}

export const canReadAgentMessage = async (
  prisma: PrismaClient,
  message: AgentMessageDisclosureCandidate,
  visibility?: DisclosureAgentVisibilityScope,
): Promise<boolean> => {
  if (message.basisScopes.length === 0) return true
  if (!visibility) return false

  const proof = visibility.liveEntitlements
  let readFacts: DisclosureBasisReadFacts | undefined
  if ((!proof || liveEntitlementsMatchReader(proof, visibility.organizationId, visibility.userId))
    && message.owningTeamId === visibility.teamId && visibility.preparedViewer) {
    const viewer = await visibility.preparedViewer(message.basisScopes)
    if (viewer.kind === 'user' && viewer.userId === visibility.userId && viewer.teamId === message.owningTeamId
      && viewerSatisfiesBasis(message.basisScopes, viewer)) return true
    // Material-scoped channel membership proves direct reach, but is incomplete
    // for a message grant addressed to another channel this person belongs to.
    // With any live candidate (or no absence proof), use the single endpoint's
    // canonical live viewer for this message, including its grant audiences.
    const absence = await visibility.preparedGrantAbsence?.()
    const covered = absence?.organizationId === visibility.organizationId && absence.subjects.some(subject =>
      subject.messageId === message.id && subject.agentId === message.agentId
      && subject.channelId === message.thread.channelId)
    if (absence && covered && !absence.anyLiveGrant) readFacts = {
      organizationId: visibility.organizationId, userId: visibility.userId,
      channelId: message.thread.channelId, owningTeamId: message.owningTeamId, viewer,
      grantAbsence: async () => absence,
    }
  }

  return canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId,
    basis: message.basisScopes,
    channelId: message.thread.channelId,
    disclosureSources: message.disclosureSources,
    messageId: message.id,
    organizationId: visibility.organizationId, sourceActor: visibility.sourceActor,
      liveEntitlements: visibility.liveEntitlements,
    uoaIdentity: visibility.uoaIdentity,
    userId: visibility.userId,
    readFacts,
  })
}

/**
 * Resolves live disclosure for one bounded history scan. The runtime's batched
 * grant accessor is grouped by destination channel because a grant's audience
 * is channel-specific; no row receives its own grant round trip.
 */
export const filterReadableAgentMessages = async <TMessage extends AgentMessageDisclosureCandidate>(
  prisma: PrismaClient,
  messages: readonly TMessage[],
  visibility?: DisclosureAgentVisibilityScope,
): Promise<TMessage[]> => {
  if (messages.length === 0) return []
  if (!visibility) return messages.filter((message) => message.basisScopes.length === 0)

  const viewer = await resolveDisclosureViewer(prisma, visibility.organizationId, visibility.userId, {
    sourceActor: visibility.sourceActor,
      liveEntitlements: visibility.liveEntitlements, requiredScopes: messages.flatMap((message) => message.basisScopes),
    teamId: visibility.teamId ?? null,
    uoaIdentity: visibility.uoaIdentity,
  })
  if (viewer.kind !== 'user') return []

  const memberChannelIds = new Set(viewer.scopes
    .filter((scope) => scope.scopeType === 'channel')
    .map((scope) => scope.scopeId))
  // The team first: a channel outside the selected team is unreadable here
  // whatever the viewer's membership of it; inside it, membership or a public
  // channel decides.
  const teamChannels = await prisma.channel.findMany({
    where: {
      id: { in: [...new Set(messages.map((message) => message.thread.channelId))] },
      organizationId: visibility.organizationId,
      ...channelInTeamWhere(visibility.teamId),
    },
    select: { id: true, visibility: true },
  })
  const readableChannelIds = new Set(teamChannels
    .filter((channel) => memberChannelIds.has(channel.id) || channel.visibility === 'public')
    .map((channel) => channel.id))
  const channelReadable = messages.filter((message) =>
    readableChannelIds.has(message.thread.channelId))
  if (channelReadable.length === 0) return []

  const provisional = partitionByDisclosure(channelReadable, viewer)
  if (provisional.withheld.length === 0) return [...channelReadable]

  const grantsByMessage = await resolveGrantedScopeKeysForMessages(prisma, {
    // The accessor's per-subject destination support keeps this one batch even
    // when an agent's history spans many channels.
    channelId: provisional.withheld[0]?.thread.channelId ?? '',
    messages: provisional.withheld.map((message) => ({
      agentId: message.agentId,
      basis: message.basisScopes,
      destinationChannelId: message.thread.channelId,
      disclosureSources: message.disclosureSources,
      messageId: message.id,
    })),
    organizationId: visibility.organizationId, sourceActor: visibility.sourceActor,
    viewerChannelIds: viewer.scopes
      .filter((scope) => scope.scopeType === 'channel')
      .map((scope) => scope.scopeId),
    viewerUserId: viewer.userId,
  })

  const withheldIds = new Set(provisional.withheld.map((message) => message.id))
  return channelReadable.filter((message) =>
    !withheldIds.has(message.id)
    || viewerSatisfiesBasis(message.basisScopes, viewer, grantsByMessage.get(message.id) ?? new Set<string>()),
  )
}
