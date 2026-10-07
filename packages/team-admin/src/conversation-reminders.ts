import type { Prisma, PrismaClient } from '@prisma/client'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { buildDisclosureReadableThreadWhere } from './agent-record.js'

type Viewer = {
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
}

type ReminderScope = Viewer & { threadId: string; agentId?: string }

export type PendingConversationReminder = {
  id: string
  agentId: string
  dueAt: Date
  note: string
}

/** A reminder's note is derived from its creating run, not just its room. */
const canReadOrigin = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: Viewer,
  runId: string | null,
): Promise<boolean> => runId !== null && canUserReadRunDerivedRecord(prisma, {
  organizationId: viewer.organizationId,
  runId,
  uoaIdentity: viewer.uoaIdentity,
  userId: viewer.userId,
})

/** A live participant in the selected team; a private DM stays with its author. */
const canControlThread = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  scope: ReminderScope,
): Promise<boolean> => {
  const viewerWhere = buildDisclosureReadableThreadWhere(scope)
  const thread = await prisma.thread.findFirst({
    where: {
      id: scope.threadId,
      AND: [viewerWhere, { channel: { members: { some: { userId: scope.userId } } } }],
    },
    select: { startedByUserId: true, channel: { select: { type: true } } },
  })
  return Boolean(thread && (thread.channel.type !== 'dm' || thread.startedByUserId === scope.userId))
}

export const listPendingConversationReminders = async (
  prisma: PrismaClient,
  scope: ReminderScope,
): Promise<PendingConversationReminder[] | null> => {
  if (!(await canControlThread(prisma, scope))) return null
  const rows = await prisma.agentReminder.findMany({
    where: {
      threadId: scope.threadId,
      ...(scope.agentId ? { agentId: scope.agentId } : {}),
      workId: null,
      status: 'pending',
    },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    select: { id: true, agentId: true, dueAt: true, note: true, createdByRunId: true },
  })
  const visible: PendingConversationReminder[] = []
  for (const row of rows) {
    if (await canReadOrigin(prisma, scope, row.createdByRunId)) {
      visible.push({ id: row.id, agentId: row.agentId, dueAt: row.dueAt, note: row.note })
    }
  }
  return visible
}

export const cancelPendingConversationReminder = async (
  prisma: PrismaClient,
  scope: ReminderScope & { reminderId: string },
): Promise<'cancelled' | 'not_found' | 'thread_not_found'> => prisma.$transaction(async (tx) => {
  if (!(await canControlThread(tx, scope))) return 'thread_not_found'
  const reminder = await tx.agentReminder.findFirst({
    where: {
      id: scope.reminderId,
      threadId: scope.threadId,
      ...(scope.agentId ? { agentId: scope.agentId } : {}),
      workId: null,
      status: 'pending',
    },
    select: { createdByRunId: true },
  })
  if (!reminder || !(await canReadOrigin(tx, scope, reminder.createdByRunId))) return 'not_found'
  const changed = await tx.agentReminder.updateMany({
    where: { id: scope.reminderId, threadId: scope.threadId, workId: null, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'person' },
  })
  return changed.count === 1 ? 'cancelled' : 'not_found'
})
