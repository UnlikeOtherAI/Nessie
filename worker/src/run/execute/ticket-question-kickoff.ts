import { lockThreadRunSlot, ticketQuestionIsPending, withdrawTicketKickoffEvents } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { kickoffMetadata } from '../../control/ticket-work-run.js'

type QuestionRun = { runId: string; agentId: string; threadId: string; messageId: string; workId: string }

/** A kickoff may have received a Run immediately and spent its whole wait in run.execute. */
export const revalidateClaimedTicketQuestions = (prisma: PrismaClient, input: QuestionRun) =>
  prisma.$transaction(async tx => {
    await lockThreadRunSlot(tx, input)
    // The executor claim updates this row. A redelivery must never refund a
    // question an executor has already started answering.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM runs WHERE id = ${input.runId}::uuid AND status = 'pending'
        AND agent_id = ${input.agentId}::uuid AND thread_id = ${input.threadId}::uuid
        AND trigger_message_id = ${input.messageId}::uuid AND ticket_work_id = ${input.workId}::uuid
        AND principal_user_id IS NULL AND continuation_of_run_id IS NULL AND delegation_root_run_id IS NULL
      FOR UPDATE`
    if (!locked.length) return 'unchanged'
    const message = await tx.message.findFirst({
      where: { id: input.messageId, threadId: input.threadId, role: 'system' },
      select: { content: true, metadata: true },
    })
    const kickoff = message && kickoffMetadata(message.metadata)
    if (!message || !kickoff || kickoff.workId !== input.workId) return 'unchanged'
    const questions = kickoff.events.filter(event => event.reason === 'reminder' && event.session)
    if (!questions.length) return 'unchanged'
    const work = await tx.agentTicketWork.findFirstOrThrow({
      where: { id: input.workId, threadId: input.threadId, agentId: input.agentId },
      select: { id: true, agentId: true, executorId: true, lastObservedTurn: true, organizationId: true,
        policyId: true, sessionIds: true, sessionOrigins: true, status: true, taskId: true },
    })
    const withdrawn = []
    for (const event of questions) {
      if (event.session && !await ticketQuestionIsPending(tx, work, event.session)) withdrawn.push(event)
    }
    if (!withdrawn.length) return 'unchanged'
    const remaining = await withdrawTicketKickoffEvents(tx, { workId: input.workId, threadId: input.threadId,
      messageId: input.messageId, content: message.content, kickoff, withdrawn, claimedRunId: input.runId })
    if (remaining) return 'updated'
    await tx.run.update({ where: { id: input.runId }, data: { status: 'cancelled', finishedAt: new Date() } })
    await tx.task.updateMany({ where: { runId: input.runId }, data: { status: 'cancelled' } })
    return 'cancelled'
  })
