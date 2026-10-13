import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import {
  canUserReadDisclosureBasis,
  partitionByDisclosure,
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  viewerSatisfiesBasis,
  companyCanReadHistory, companyMessageHistoryWhere, resolveCompanyHistoryPolicy,
} from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { AgentVisibilityScope } from '@nessie/team-admin'

import { canUserReadRunBasis } from './run-disclosure.js'

export type DisclosureAgentVisibilityScope = AgentVisibilityScope & {
  /** The selected team: a channel of another team is unreadable whatever the viewer's membership. */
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

  const results = await Promise.all(runs.map(async (run) => ({
    readable: await canUserReadRunBasis(prisma, {
      organizationId: visibility.organizationId,
      runId: run.id,
      uoaIdentity: visibility.uoaIdentity,
      userId: visibility.userId,
    }),
    run,
  })))
  return results.filter(({ readable }) => readable).map(({ run }) => run)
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
  const source = await prisma.message.findUnique({ where: { id: message.id },
    select: { createdAt: true, thread: { select: { channel: { select: { organizationId: true } } } } } })
  if (!source || (visibility && source.thread.channel.organizationId !== visibility.organizationId)) return false
  const history = await resolveCompanyHistoryPolicy(prisma, source.thread.channel.organizationId)
  if (!companyCanReadHistory(history, source.createdAt)) return false
  if (message.basisScopes.length === 0) return true
  if (!visibility) return false

  return canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId,
    basis: message.basisScopes,
    channelId: message.thread.channelId,
    disclosureSources: message.disclosureSources,
    messageId: message.id,
    organizationId: visibility.organizationId,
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
  if (!visibility) {
    const readable = await Promise.all(messages.map(message => canReadAgentMessage(prisma, message)))
    return messages.filter((_message, index) => readable[index])
  }

  const history = await resolveCompanyHistoryPolicy(prisma, visibility.organizationId)
  const sources = await prisma.message.findMany({ where: { id: { in: messages.map(message => message.id) },
    thread: { channel: { organizationId: visibility.organizationId } }, ...companyMessageHistoryWhere(history) },
  select: { id: true } })
  const visibleSourceIds = new Set(sources.map(source => source.id))

  const viewer = await resolveDisclosureViewer(prisma, visibility.organizationId, visibility.userId, {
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
    visibleSourceIds.has(message.id) && readableChannelIds.has(message.thread.channelId))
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
    organizationId: visibility.organizationId,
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
