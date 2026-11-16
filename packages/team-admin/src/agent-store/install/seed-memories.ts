import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext, type LedgerAttribution } from '@nessie/runtime'
import {
  AgentStoreMemoryKindSchema,
  privateAgentHomeKey,
  type AgentStoreMemoryKind,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { AgentStoreError } from '../errors.js'
import { AGENT_STORE_INSTALL_MEMORY_ORIGIN } from '../publish/origin.js'

/**
 * One published memory as the new agent's own thought, before it is filed by
 * kind. The caller's writer files it (`filingForKind`) and captures it through
 * the ordinary thought writer of its process: the API's thought service, or
 * the worker's `captureThought` with the run's capture configuration.
 */
export type AgentStoreSeedThought = {
  agentId: string
  audienceId: string
  audienceType: 'channel' | 'team'
  channelId?: string
  content: string
  embedding: number[] | null
  inferenceAttribution: LedgerAttribution
  kind: AgentStoreMemoryKind
  metadata: Record<string, unknown>
  organizationId: string
  ownerId: string
  ownerType: 'agent'
  privateToAgentId: string
  skipExtraction: true
  teamId: string
  visibility: 'channel' | 'team'
}

export type AgentStoreMemorySeedDeps = {
  /** The process's thought writer; null where none is configured, which loads nothing. */
  capture: ((thought: AgentStoreSeedThought) => Promise<unknown>) | null
  /** One embedding batch; null or a failure leaves unembedded thoughts the indexer repairs. */
  embedMany: ((texts: string[], attribution: LedgerAttribution) => Promise<number[][]>) | null
}

/**
 * Published memory is a new agent's own learning, never a read of its source.
 * The installer's omission choice is durable; retry cannot override it. A
 * failed write leaves the install intact and the origin reports what landed.
 *
 * The one post-install step: `POST /api/agent-store/listings/:slug/install`,
 * its Load the rest retry and the `agent_store_hire` tool all call this.
 */
export const seedAgentStoreMemories = async (
  prisma: PrismaClient,
  deps: AgentStoreMemorySeedDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<void> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  const install = await prisma.agentListingInstall.findFirst({
    where: { agentId, installedByUserId: actor.actor.actorId, organizationId: actor.tenant.organizationId, teamId },
    select: { includeLearned: true, listingId: true, versionId: true },
  })
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, deletedAt: null, organizationId: actor.tenant.organizationId, teamId,
      ownerUserId: actor.actor.actorId },
    select: { visibility: true },
  })
  if (actor.actor.actorType !== 'user' || !install || !agent) {
    throw new AgentStoreError('AGENT_NOT_FOUND', 'Agent not found')
  }
  const capture = deps.capture
  if (!install.includeLearned || !capture) return
  const audienceType = agent.visibility === 'private' ? 'channel' : 'team'
  const home = audienceType === 'channel' ? await prisma.channel.findFirst({
    where: {
      dmKey: privateAgentHomeKey({ agentId, organizationId: actor.tenant.organizationId,
        ownerUserId: actor.actor.actorId }),
      deletedAt: null, organizationId: actor.tenant.organizationId, teamId, type: 'dm', visibility: 'private',
    },
    select: { id: true },
  }) : null
  const audienceId = audienceType === 'channel' ? home?.id : teamId
  if (!audienceId) return
  const [items, filed] = await Promise.all([
    prisma.agentListingItem.findMany({
      where: { versionId: install.versionId, kind: 'memory', included: true },
      select: { id: true, preparedText: true, memoryKind: true }, orderBy: { position: 'asc' },
    }),
    // Forgotten seeds also count as filed: Load the rest must never resurrect
    // a memory the owner has deliberately forgotten.
    prisma.thought.findMany({
      where: { ownerType: 'agent', ownerId: agentId, teamId,
        metadata: { path: ['memory_origin'], equals: AGENT_STORE_INSTALL_MEMORY_ORIGIN } },
      select: { metadata: true },
    }),
  ])
  const loaded = new Set(filed.flatMap((thought) => {
    const metadata = thought.metadata as { store?: { itemId?: string } } | null
    return metadata?.store?.itemId ? [metadata.store.itemId] : []
  }))
  const pending = items.filter((item) => !loaded.has(item.id))
  const attribution = attributionFromActorContext(actor, { systemComponent: 'agent-store', agentId })
  // Exactly one embedding batch; unavailable embedding leaves ordinary
  // unembedded thoughts that the indexing path can repair later.
  const vectors = deps.embedMany && pending.length > 0
    ? await deps.embedMany(pending.map((item) => item.preparedText), attribution).catch(() => [])
    : []
  for (const [index, item] of pending.entries()) {
    const kind = AgentStoreMemoryKindSchema.parse(item.memoryKind)
    try {
      await capture({
        agentId, audienceId, audienceType, content: item.preparedText,
        embedding: vectors[index] ?? null,
        inferenceAttribution: attribution,
        kind,
        metadata: {
          memory_origin: AGENT_STORE_INSTALL_MEMORY_ORIGIN, kind,
          store: { listingId: install.listingId, versionId: install.versionId, itemId: item.id },
          remember_admission: 'pending', remember_agent_id: agentId, remember_asker_id: actor.actor.actorId,
        },
        organizationId: actor.tenant.organizationId,
        ownerId: agentId, ownerType: 'agent', privateToAgentId: agentId,
        skipExtraction: true, teamId, visibility: audienceType,
        ...(audienceType === 'channel' ? { channelId: audienceId } : {}),
      })
    } catch {
      // The next explicit retry loads this item. Concurrent retries may both
      // reach capture; the source-item unique index keeps exactly one row.
      continue
    }
  }
}
