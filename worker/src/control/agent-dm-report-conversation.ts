import type { Prisma } from '@prisma/client'
import {
  ensureBoundConversation, loadAgentDirectRoom, type AgentDirectRoom, type BoundSource,
} from '@nessie/team-admin/agent-source-conversation'

type Place = { channelId: string; threadId: string }

/**
 * Where a source with no trigger of its own reports in a person's DM with an
 * agent (docs/plans/2026-12-17-agent-conversation-organisation.md → D5): the
 * conversation bound to it there (`ensureBoundConversation`). `home` is where
 * the caller reported before, the DM's General thread; it stays the answer
 * outside an agent's one-person DM with this person, and when that DM or the
 * source can take no conversation now (a lapsed DM, an archived project).
 */
export const reportConversationInDm = async (
  tx: Prisma.TransactionClient,
  input: {
    home: Place
    agentId: string
    userId: string
    source: BoundSource
    /** A structural check of the source against the room, beyond its kind (its team). */
    admits?: (room: AgentDirectRoom) => Promise<boolean>
  },
): Promise<Place> => {
  const room = await loadAgentDirectRoom(tx, input.home.channelId)
  if (!room || room.agentId !== input.agentId || room.personUserId !== input.userId) return input.home
  if (input.admits && !await input.admits(room)) return input.home
  const bound = await ensureBoundConversation(tx, {
    channelId: room.channelId, agentId: room.agentId, personUserId: room.personUserId, ...input.source,
  })
  return bound.outcome === 'conversation' ? { channelId: room.channelId, threadId: bound.threadId } : input.home
}

/**
 * A workflow's conversation: one per installation. Nothing crosses teams, so a
 * workflow of another team than the DM's keeps the General thread.
 * The caller finds an earlier receipt or run by its deterministic id first, so
 * a step retried after a move finishes where it started.
 */
export const workflowReportConversation = async (
  tx: Prisma.TransactionClient,
  input: { home: Place; agentId: string; userId: string; workflowRunId: string },
): Promise<Place> => {
  const run = await tx.workflowRunV2.findUnique({
    where: { id: input.workflowRunId }, select: { installationId: true },
  })
  if (!run) return input.home
  return reportConversationInDm(tx, {
    home: input.home, agentId: input.agentId, userId: input.userId,
    source: { kind: 'workflow', workflowInstallationId: run.installationId },
    admits: async (room) => await tx.workflowInstallationV2.count({ where: { id: run.installationId,
      revision: { definition: { organizationId: room.organizationId, teamId: room.teamId } } } }) > 0,
  })
}
