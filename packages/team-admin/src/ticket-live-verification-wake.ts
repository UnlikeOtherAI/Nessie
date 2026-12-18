import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { AGENT_REMINDER_NOTE_MAX_CHARS, CHECK_BACK_IN_MINUTES } from '@nessie/schemas'

import { setAgentReminder } from './agent-reminders.js'
import type { readTicketVerification } from './ticket-live-verification-state.js'

/** A standalone ticket can wake its known writer in that agent's existing project room. */
export async function wakeStandaloneVerification(prisma: PrismaClient, tx: Prisma.TransactionClient,
  ticket: NonNullable<Awaited<ReturnType<typeof readTicketVerification>>>, teamId: string, detail: string) {
  const origin = ticket.authority?.wakeOrigin
  if (!origin || origin.teamId !== teamId || origin.organizationId !== ticket.organizationId) return
  const task = await tx.task.findUnique({ where: { id: ticket.id }, select: { assigneeAgentId: true, agentId: true,
    run: { select: { threadId: true } } } })
  const agentId = ticket.authority?.tester?.writerAgentId ?? task?.assigneeAgentId ?? task?.agentId
  if (!agentId) return
  const channel: Prisma.ChannelWhereInput = {
    projectId: ticket.projectId,
    organizationId: ticket.organizationId,
    deletedAt: null,
    archivedAt: null,
    systemChannelType: null,
    AND: [channelInTeamWhere(teamId, null)],
    agentBindings: { some: { agentId, principalUserId: null } },
  }
  const original = task?.run?.threadId && await tx.thread.findFirst({
    where: { id: task.run.threadId, channel },
    select: { id: true },
  })
  const thread = original || await tx.thread.findFirst({
    where: { channel: { ...channel, visibility: 'public' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  if (!thread) return
  await setAgentReminder(prisma, { agentId, threadId: thread.id, runId: null, workId: null,
    minutes: CHECK_BACK_IN_MINUTES.min, authorizationOrigin: { kind: 'human', origin },
    note: `Live verification failed for ticket ${ticket.id}. ${detail}`.slice(0, AGENT_REMINDER_NOTE_MAX_CHARS),
  }, tx)
}
