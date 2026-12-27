import { channelInTeamSql, projectOwningTeamId } from '@nessie/db'
import type { MessageEnvelopePublisher } from '@nessie/runtime'
import { parseChannelId, parseThreadId, readTicketProgress } from '@nessie/schemas'
import { repositoryFeedbackEventWhere } from '@nessie/team-admin'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'

export const TICKET_PROGRESS_REFRESH_TOPIC = 'ticket-progress.refresh'
const refresh = z.object({ eventId: z.string().uuid() })

/** Only the live pointer moves. Its id, conversation, replies, grants and read state stay put.
 * Use the journal clock, never the delivery clock: a delayed job must not jump over newer chat. */
export const refreshTicketProgress = async (
  prisma: PrismaClient, publisher: MessageEnvelopePublisher, payload: unknown,
): Promise<void> => {
  const { eventId } = refresh.parse(payload)
  const event = await prisma.taskEvent.findUnique({ where: { id: eventId }, select: {
    taskId: true, createdAt: true, task: { select: { organizationId: true, projectId: true } },
  } })
  const projectId = event?.task.projectId
  if (!event || !projectId) return
  const teamId = await projectOwningTeamId(prisma, projectId)
  if (!teamId || !await prisma.taskEvent.findFirst({ where: {
    id: eventId, ...repositoryFeedbackEventWhere(projectId, teamId),
  }, select: { id: true } })) return
  const rows = await prisma.$queryRaw<Array<{ id: string; threadId: string; channelId: string; metadata: unknown }>>`
    SELECT DISTINCT ON (m.thread_id, m.agent_id)
      m.id, m.thread_id AS "threadId", c.id AS "channelId", m.metadata
    FROM messages m
    JOIN threads t ON t.id = m.thread_id
    JOIN channels c ON c.id = t.channel_id
    JOIN projects home ON home.id = c.project_id
    WHERE m.role = 'assistant' AND m.root_message_id IS NULL AND m.deleted_at IS NULL
      AND m.metadata ? 'ticketWorkStarted'
      AND m.metadata #>> '{ticketWorkStarted,taskId}' = ${event.taskId}
      AND c.organization_id = ${event.task.organizationId}::uuid
      AND c.deleted_at IS NULL AND c.archived_at IS NULL AND home.archived_at IS NULL AND home.deleted_at IS NULL
      AND ${channelInTeamSql(Prisma.sql`c`, teamId, null)}
      AND (c.project_id = ${projectId}::uuid OR EXISTS (
        SELECT 1 FROM message_basis_scopes b WHERE b.message_id = m.id
          AND b.scope_type = 'project' AND b.scope_id = ${projectId}::uuid))
      AND (m.metadata #>> '{ticketWorkStarted,workId}' IS NULL OR NOT EXISTS (
        SELECT 1 FROM agent_conversation_bindings a WHERE a.channel_id = c.id AND a.agent_id = m.agent_id
          AND a.kind = 'project' AND a.project_id = ${projectId}::uuid AND a.thread_id <> t.id))
    ORDER BY m.thread_id, m.agent_id, m.created_at DESC, m.id DESC`
  // Timestamp precision in the transcript is milliseconds. Break a same-tick tie after the preceding message.
  const position = new Date(event.createdAt.getTime() + 1)
  for (const row of rows) {
    const pointer = readTicketProgress(row.metadata)
    if (!pointer || pointer.taskId !== event.taskId) continue
    const key = `ticket-progress:${eventId}:${row.id}`
    if (await prisma.realtimeEvent.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) continue
    const moved = await prisma.message.updateMany({
      where: { id: row.id, threadId: row.threadId, deletedAt: null, createdAt: { lte: position },
        metadata: { equals: row.metadata as Prisma.InputJsonObject },
        thread: { channel: { deletedAt: null, archivedAt: null } } },
      data: { createdAt: position },
    })
    if (!moved.count) continue
    await publisher.publishWs([{ kind: 'channel', channelId: parseChannelId(row.channelId) }], {
      event: 'message.updated', idempotencyKey: key,
      data: { messageId: row.id, threadId: parseThreadId(row.threadId),
        restricted: true, editedAt: position.toISOString() },
    })
  }
}
