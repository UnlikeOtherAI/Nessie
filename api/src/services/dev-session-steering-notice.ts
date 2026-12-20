import type { PrismaClient } from '@prisma/client'

export type SteeringNoticeInput = {
  organizationId: string
  teamId?: string | null
  executorId: string
  sessionId: string
  source: 't3' | 'codex' | 'claude' | 'terminal'
  steeredByUserId: string
  message: string
  admittedLinkId?: string | null
  requestKey?: string
  provider?: string | null
  model?: string | null
}

const MAX_EXCERPT_CHARS = 800

/**
 * Records a silent system notice in the launching agent's Nessie conversation
 * thread(s) when a human steers a coding session directly. No run is enqueued,
 * so the agent does not respond now — it sees the steering in its context on
 * its next wake.
 */
export const recordAgentSteeringNotice = async (
  prisma: Pick<PrismaClient, 'devThreadLink' | 'agentTicketWork' | 'run' | 'message'>,
  input: SteeringNoticeInput,
): Promise<{ notifiedThreads: number }> => {
  const targetThreads = new Map<string, { agentId: string; sessionTitle?: string }>()

  // 1. T3 sessions launched by an agent through DevThreadLink.
  if (input.source === 't3') {
    const links = await prisma.devThreadLink.findMany({
      where: {
        organizationId: input.organizationId,
        ...(input.teamId ? { teamId: input.teamId } : {}),
        ...(input.admittedLinkId ? { id: input.admittedLinkId } : { threadId: input.sessionId }),
      },
      select: { agentId: true, runId: true, taskId: true, title: true },
      take: 20,
    })
    for (const link of links) {
      const run = await prisma.run.findUnique({
        where: { id: link.runId },
        select: { threadId: true },
      })
      if (run?.threadId) {
        targetThreads.set(run.threadId, { agentId: link.agentId, sessionTitle: link.title })
      }
      const works = await prisma.agentTicketWork.findMany({
        where: { organizationId: input.organizationId, taskId: link.taskId, agentId: link.agentId },
        select: { threadId: true, agentId: true },
        take: 10,
      })
      for (const work of works) {
        targetThreads.set(work.threadId, { agentId: work.agentId, sessionTitle: link.title })
      }
    }
  }

  // 2. Native or unlinked sessions attached to AgentTicketWork.sessionIds.
  // Skip when the caller already verified an exact admittedLinkId so steering
  // notices never cross into unrelated tickets sharing a raw session ID.
  if (!input.admittedLinkId) {
    const works = await prisma.agentTicketWork.findMany({
      where: {
        organizationId: input.organizationId,
        ...(input.teamId ? { task: { teamId: input.teamId } } : {}),
        sessionIds: { has: input.sessionId },
      },
      select: { threadId: true, agentId: true },
      take: 20,
    })
    for (const work of works) {
      if (!targetThreads.has(work.threadId)) {
        targetThreads.set(work.threadId, { agentId: work.agentId })
      }
    }
  }

  if (targetThreads.size === 0) return { notifiedThreads: 0 }

  const trimmed = input.message.trim()
  const excerpt = trimmed.length > MAX_EXCERPT_CHARS
    ? `${trimmed.slice(0, MAX_EXCERPT_CHARS)}…`
    : trimmed
  const modelNote = input.provider || input.model
    ? ` using ${[input.provider, input.model].filter(Boolean).join(' / ')}`
    : ''

  let notifiedThreads = 0
  for (const [threadId, target] of targetThreads) {
    const label = target.sessionTitle ? `"${target.sessionTitle}" (${input.sessionId})` : input.sessionId
    const content = `[Steering notice — do not reply] The user steered coding session ${label}${modelNote}:\n\n${excerpt}`
    const data = {
      threadId,
      role: 'system' as const,
      content,
      metadata: {
        kind: 'coding_session_steered',
        silent: true,
        source: input.source,
        executorId: input.executorId,
        sessionId: input.sessionId,
        agentId: target.agentId,
        steeredByUserId: input.steeredByUserId,
        ...(input.provider ? { provider: input.provider } : {}),
        ...(input.model ? { model: input.model } : {}),
      },
    }
    if (input.requestKey) {
      // T3 reuses its receipt on retry. Use the same operation identity for each silent notice.
      // The unique (threadId, clientMessageId) index also covers concurrent deliveries and
      // retries after some, but not all, of the destination threads have been written.
      const clientMessageId = 'dev-steer:' + input.requestKey
      await prisma.message.createMany({ data: [{ ...data, clientMessageId }], skipDuplicates: true })
    } else {
      await prisma.message.create({ data })
    }
    notifiedThreads += 1
  }

  return { notifiedThreads }
}
