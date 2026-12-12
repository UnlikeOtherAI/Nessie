import type { BoardSourceWriteMode, PrismaClient } from '@prisma/client'

import { externalTenantKeyFor } from './board-source-identity.js'
import {
  resolveOutboundAssignee,
  type BoardSourceWriteBack,
  type BoardSourceWriteBackError,
} from './board-source-writeback.js'

type WriteBackActor = NonNullable<Parameters<BoardSourceWriteBack['apply']>[0]['actor']>

/**
 * A private worker answers to its owner, so the provider issue it works shows
 * that owner. Nothing is written when the worker is not private, the source is
 * read-only, the owner has no linked provider account, or the provider already
 * shows them: the local assignment never depends on the provider.
 */
export const handProviderIssueToWorkerOwner = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    organizationId: string
    agentId: string
    remoteAssigneeExternalId: string | null
    source: Parameters<typeof externalTenantKeyFor>[0] & { organizationId: string; writeMode: BoardSourceWriteMode }
    actor: WriteBackActor
  },
  writeBack: BoardSourceWriteBack,
): Promise<{ ok: true } | BoardSourceWriteBackError | null> => {
  if (input.source.writeMode === 'read_only') return null
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, visibility: 'private', deletedAt: null },
    select: { ownerUserId: true },
  })
  if (!agent?.ownerUserId) return null
  const owner = await resolveOutboundAssignee(prisma, {
    organizationId: input.source.organizationId,
    provider: input.source.provider,
    externalTenantKey: externalTenantKeyFor(input.source),
    userId: agent.ownerUserId,
    agentId: null,
    displayName: null,
  })
  if (typeof owner !== 'string' || owner === input.remoteAssigneeExternalId) return null
  return writeBack.apply({ taskId: input.taskId, change: { assigneeExternalUserId: owner }, actor: input.actor })
}
