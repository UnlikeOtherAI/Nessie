import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import {
  canUserReadDisclosureBasis,
  partitionByDisclosure,
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  viewerSatisfiesBasis,
} from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import type { AgentVisibilityScope } from '@nessie/team-admin'

export type DisclosureAgentVisibilityScope = AgentVisibilityScope & {
  /** The selected team: a channel of another team is unreadable whatever the viewer's membership. */
  sourceActor?: AuthorizedActionContext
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
): Promise<TRun[]> => {
  if (runs.length === 0) return []

  const uniqueRunIds = [...new Set(runs.map((run) => run.id))]
  // Batch all run basis scope reads into one query instead of N per-run queries.
  const allBasis = await prisma.runBasisScope.findMany({
    where: { runId: { in: uniqueRunIds } },
    select: { runId: true, scopeType: true, scopeId: true },
  })
  const basisByRun = new Map<string, Array<{ scopeType: string; scopeId: string }>>()
  for (const row of allBasis) {
    const list = basisByRun.get(row.runId) ?? []
    list.push({ scopeType: row.scopeType, scopeId: row.scopeId })
    basisByRun.set(row.runId, list)
  }

  if (!visibility) {
    // A caller without a human viewer can only receive the public outcome.
    return runs.filter((run) => !basisByRun.has(run.id))
  }

  const runsWithBasis = [...basisByRun.keys()]
  if (runsWithBasis.length === 0) return [...runs]

  const runMeta = await prisma.run.findMany({
    where: { id: { in: runsWithBasis } },
    select: { id: true, agentId: true, thread: { select: { channelId: true } } },
  })
  const metaByRun = new Map(runMeta.map((row) => [row.id, row]))
  const allowedBasisRuns = new Set<string>()
  const checks = await Promise.all(runsWithBasis.map(async (runId) => {
    const meta = metaByRun.get(runId)
    const basis = basisByRun.get(runId)
    if (!meta?.thread || !basis) return null
    const ok = await canUserReadDisclosureBasis(prisma, {
      agentId: meta.agentId,
      basis,
      channelId: meta.thread.channelId,
      messageId: null,
      organizationId: visibility.organizationId,
      sourceActor: visibility.sourceActor,
      uoaIdentity: visibility.uoaIdentity,
      userId: visibility.userId,
    })
    return ok ? runId : null
  }))
  for (const runId of checks) {
    if (runId) allowedBasisRuns.add(runId)
  }

  return runs.filter((run) => !basisByRun.has(run.id) || allowedBasisRuns.has(run.id))
}

export type AgentMessageDisclosureCandidate = {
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

  return canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId,
    basis: message.basisScopes,
    channelId: message.thread.channelId,
    disclosureSources: message.disclosureSources,
    messageId: message.id,
    organizationId: visibility.organizationId, sourceActor: visibility.sourceActor,
    uoaIdentity: visibility.uoaIdentity,
    userId: visibility.userId,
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
    sourceActor: visibility.sourceActor, requiredScopes: messages.flatMap((message) => message.basisScopes),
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
      ...channelInTeamWhere(visibility.teamId, visibility.userId),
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
