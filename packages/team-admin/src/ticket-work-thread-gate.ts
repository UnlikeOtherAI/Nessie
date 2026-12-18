import type { PrismaClient } from '@prisma/client'
import {
  parseTaskId,
  TICKET_WORK_LIVE_STATUSES,
  TicketChangedStoredConfigSchema,
  ticketWorkThreadMessageOutcome,
  type TicketWorkThreadGate,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import type { LiveEntitlements } from '@nessie/runtime'

import { buildViewerThreadWhere } from './agent-conversations.js'
import { canPostInTicketWorkThread, findTicketWorkThread, ticketWorkThreadTitle } from './ticket-work-thread.js'
import { canReadPrivateTicketWorkThread } from './ticket-work-thread-read.js'

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

/**
 * `GET /api/v1/tasks/threads/:threadId/ticket-work`. `undefined` when the viewer may
 * not open the thread at all (the route answers as for any unknown thread);
 * null for a thread that is not a work thread.
 */
export const loadTicketWorkThreadGate = async (
  prisma: PrismaClient,
  input: {
    threadId: string; organizationId: string; teamId: string; userId: string
    /** When addressed from a room, a separately readable thread in another room is still a mismatch. */
    channelId?: string
    isOrganizationAdmin?: boolean; uoaIdentity?: UoaSessionIdentity
    /** The request's live entitlements, which a UOA-bound organisation's board check needs. */
    liveEntitlements?: LiveEntitlements
  },
): Promise<TicketWorkThreadGate | null | undefined> => {
  const visible = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
      ...(input.channelId ? { channelId: input.channelId } : {}),
    },
    select: { id: true },
  })
  if (!visible) return undefined
  const work = await findTicketWorkThread(prisma, input.threadId)
  if (!work || work.organizationId !== input.organizationId) return null
  const task = await prisma.task.findUnique({
    where: { id: work.taskId },
    select: { organizationId: true, projectId: true, externalLink: { select: { externalKey: true } }, title: true },
  })
  if (!await canReadPrivateTicketWorkThread(prisma, { ...input, work, task })) return undefined
  // The record a message would wake — the live one, else the newest — as the
  // dispatcher picks it (`ticketWorkThreadMessageOutcome`).
  const trigger = { select: { config: true, enabled: true, status: true } } as const
  const record = await prisma.agentTicketWork.findFirst({
    where: { threadId: input.threadId, status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
    select: { status: true, trigger },
  }) ?? await prisma.agentTicketWork.findFirst({
    where: { threadId: input.threadId },
    orderBy: { startedAt: 'desc' },
    select: { status: true, trigger },
  })
  const config = TicketChangedStoredConfigSchema.safeParse(record?.trigger?.config)
  return {
    taskId: parseTaskId(work.taskId),
    projectId: work.projectId,
    taskTitle: ticketWorkThreadTitle({ externalLink: task?.externalLink ?? null, title: task?.title ?? null }),
    viewerCanPost: await canPostInTicketWorkThread(prisma, {
      thread: work,
      userId: input.userId,
      ...(input.isOrganizationAdmin === undefined ? {} : { isOrganizationAdmin: input.isOrganizationAdmin }),
      ...(input.liveEntitlements ? { liveEntitlements: input.liveEntitlements } : {}),
    }),
    // A deleted trigger wakes nobody, the way a disabled one does not.
    messageOutcome: record?.trigger
      ? ticketWorkThreadMessageOutcome({
          workStatus: record.status,
          trigger: record.trigger,
          followKinds: config.success ? config.data.follow.kinds : null,
        })
      : record && LIVE.has(record.status) ? 'trigger_disabled' : 'work_ended',
  }
}
