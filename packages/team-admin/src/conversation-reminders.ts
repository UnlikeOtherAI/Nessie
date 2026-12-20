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

type ReminderScope = Viewer & { threadId: string; agentId?: string; cursor?: string }

const PAGE_SIZE = 50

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

/** A live participant in the selected team; an authored DM thread stays with its author. */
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
  return Boolean(thread && (
    thread.channel.type !== 'dm'
    || thread.startedByUserId === null
    || thread.startedByUserId === scope.userId
  ))
}

export const listPendingConversationReminders = async (
  prisma: PrismaClient,
  scope: ReminderScope,
): Promise<{ reminders: PendingConversationReminder[]; nextCursor: string | null } | null> => {
  if (!(await canControlThread(prisma, scope))) return null
  const rows = await prisma.agentReminder.findMany({
    where: {
      threadId: scope.threadId,
      ...(scope.agentId ? { agentId: scope.agentId } : {}),
      workId: null,
      status: 'pending',
    },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    take: PAGE_SIZE + 1,
    ...(scope.cursor ? { cursor: { id: scope.cursor }, skip: 1 } : {}),
    select: { id: true, agentId: true, dueAt: true, note: true, createdByRunId: true },
  })
  const visible: PendingConversationReminder[] = []
  for (const row of rows.slice(0, PAGE_SIZE)) {
    if (await canReadOrigin(prisma, scope, row.createdByRunId)) {
      visible.push({ id: row.id, agentId: row.agentId, dueAt: row.dueAt, note: row.note })
    }
  }
  return {
    reminders: visible,
    nextCursor: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1]!.id : null,
  }
}

export const cancelPendingConversationReminder = async (
  prisma: PrismaClient,
  scope: ReminderScope & { reminderId: string },
): Promise<'cancelled' | 'not_found' | 'thread_not_found'> => {
  // Origin disclosure may refresh UOA authority. Do that outside the short
  // pending-row transaction, then require the same origin when updating.
  const before = await prisma.agentReminder.findFirst({
    where: {
      id: scope.reminderId,
      threadId: scope.threadId,
      ...(scope.agentId ? { agentId: scope.agentId } : {}),
      workId: null,
      status: 'pending',
    },
    select: { createdByRunId: true },
  })
  if (!before || !(await canReadOrigin(prisma, scope, before.createdByRunId))) return 'not_found'
  return prisma.$transaction(async (tx) => {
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
    if (!reminder || reminder.createdByRunId !== before.createdByRunId) return 'not_found'
    const changed = await tx.agentReminder.updateMany({
      where: {
        id: scope.reminderId, threadId: scope.threadId,
        ...(scope.agentId ? { agentId: scope.agentId } : {}),
        createdByRunId: before.createdByRunId,
        workId: null, status: 'pending',
      },
      data: { status: 'cancelled', cancelledReason: 'person' },
    })
    return changed.count === 1 ? 'cancelled' : 'not_found'
  })
}
