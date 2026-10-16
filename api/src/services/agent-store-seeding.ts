import { selectedTeamIdOf } from '@nessie/db'
import { filingForKind } from '@nessie/memory'
import { attributionFromActorContext } from '@nessie/runtime'
import { AgentStoreMemoryKindSchema, privateAgentHomeKey, type AuthorizedActionContext } from '@nessie/schemas'
import { AgentStoreError, AGENT_STORE_INSTALL_MEMORY_ORIGIN } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import type { CaptureConfig } from '@nessie/memory'
import type { createThoughtService } from './thoughts.js'

/**
 * Published memory is a new agent's own learning, never a read of its source.
 * The installer's omission choice is durable; retry cannot override it. A
 * failed write leaves the install intact and the origin reports what landed.
 */
export const seedAgentStoreMemories = async (
  deps: {
    prisma: PrismaClient
    thoughtService: ReturnType<typeof createThoughtService> | null
    messageMemoryCaptureConfig: CaptureConfig | null
  },
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<void> => {
  const { prisma } = deps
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
  if (!install.includeLearned || !deps.thoughtService) return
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
  const model = deps.messageMemoryCaptureConfig?.modelClient
  // Exactly one embedding batch; unavailable embedding leaves ordinary
  // unembedded thoughts that the indexing path can repair later.
  const vectors = model && pending.length > 0
    ? await model.embedMany(pending.map((item) => item.preparedText), { usage: attribution }).catch(() => [])
    : []
  for (const [index, item] of pending.entries()) {
    const kind = AgentStoreMemoryKindSchema.parse(item.memoryKind)
    try {
      await deps.thoughtService.capture({
        ...filingForKind(kind),
        agentId, audienceId, audienceType, content: item.preparedText,
        embedding: vectors[index] ?? null,
        inferenceAttribution: attribution,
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
