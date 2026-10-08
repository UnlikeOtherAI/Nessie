import type { Prisma, PrismaClient } from '@prisma/client'
import { resolvePrivateTicketWorkAuthority, type PrivateTicketWorkAuthority } from '@nessie/runtime'
import type { FrozenTicketCommentPublication } from '@nessie/schemas'

import { assertTicketPublicationBasis, ticketPublicationBasisHash, ticketPublicationHash,
  ticketPublicationRefused } from './ticket-publication-content.js'

/** Pin the canonical source/home board, never an optional display placement. */
export const loadTicketPublicationDestination = async (
  prisma: PrismaClient | Prisma.TransactionClient, authority: PrivateTicketWorkAuthority,
  options: { confirmedReplay?: true } = {},
) => {
  const link = await prisma.taskExternalLink.findFirst({
    where: { taskId: authority.taskId, task: { organizationId: authority.organizationId,
      projectId: authority.projectId, ...(!options.confirmedReplay ? { archivedAt: null } : {}) } },
    include: { source: { include: { connection: true } }, task: { select: { title: true, boardId: true } } },
  })
  if (!link || link.source.organizationId !== authority.organizationId
    || link.source.projectId !== authority.projectId || link.source.boardId !== authority.boardId
    || link.source.provider !== 'linear' || link.source.connection.organizationId !== authority.organizationId
    || link.source.connection.provider !== 'linear'
    || (!options.confirmedReplay && (link.source.writeMode !== 'read_write'
      || link.source.healthState !== 'active' || link.source.connection.status !== 'active'))) {
    throw ticketPublicationRefused()
  }
  if (link.task.boardId ? link.task.boardId !== authority.boardId
    : !await prisma.board.count({ where: {
      id: authority.boardId, projectId: authority.projectId, isDefault: true } })) {
    throw ticketPublicationRefused()
  }
  const connection = link.source.connection
  const destinationHash = ticketPublicationHash({
    sourceId: link.sourceId, externalId: link.externalId, boardId: authority.boardId,
    projectId: authority.projectId, organizationId: authority.organizationId, teamId: authority.teamId,
    container: link.source.container, containerKey: link.source.containerKey,
    connectionId: connection.id, ownerUserId: connection.ownerUserId,
    provider: connection.provider, externalAccountId: connection.externalAccountId,
    externalTenantId: connection.externalTenantId,
  })
  return { link, destinationHash }
}

/** Used for preview, approval, consumption and each external effect. */
export const assertLiveTicketPublication = async (
  prisma: PrismaClient | Prisma.TransactionClient, draft: FrozenTicketCommentPublication,
  input: { runId?: string; mode?: 'read' | 'mutate' | 'resume' } = {},
): Promise<PrivateTicketWorkAuthority> => {
  const runId = input.runId ?? draft.runId
  if (runId !== draft.runId) {
    const continuation = await prisma.run.findFirst({
      where: { id: runId, continuationOfRunId: draft.runId, agentId: draft.agentId,
        ticketWorkId: draft.ticketWorkId, threadId: draft.threadId }, select: { id: true },
    })
    if (!continuation) throw ticketPublicationRefused()
  }
  const authority = await resolvePrivateTicketWorkAuthority(prisma, {
    organizationId: draft.organizationId, agentId: draft.agentId, runId,
    threadId: draft.threadId, ticketWorkId: draft.ticketWorkId, taskId: draft.ticketId,
    mode: input.mode ?? 'mutate',
  })
  if (!authority || authority.ownerUserId !== draft.ownerUserId || authority.teamId !== draft.teamId
    || authority.projectId !== draft.projectId || authority.boardId !== draft.boardId
    || authority.triggerId !== draft.triggerId) throw ticketPublicationRefused()
  assertTicketPublicationBasis(authority, draft.basis, draft.privateSources)
  if (ticketPublicationBasisHash(draft.basis, draft.privateSources) !== draft.basisHash) {
    throw ticketPublicationRefused()
  }
  const destination = await loadTicketPublicationDestination(prisma, authority)
  if (destination.destinationHash !== draft.destinationHash || destination.link.sourceId !== draft.sourceId
    || destination.link.externalId !== draft.externalIssueId
    || destination.link.source.connectionId !== draft.connectionId) throw ticketPublicationRefused()
  return authority
}
