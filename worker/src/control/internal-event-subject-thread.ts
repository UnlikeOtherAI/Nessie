import { Prisma } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { CONVERSATION_TITLE_MAX_CHARS, type InternalEventName } from '@nessie/schemas'

/**
 * One thread per (trigger, subject) for a `per_subject` internal event whose
 * source keeps no mapping of its own (docs/standards/internal-events.md →
 * "Threads"): a conversation with the trigger's agent in its target channel,
 * opened by nobody, with metadata `{ internalEvent: { triggerId, event,
 * subjectKey } }`, over `agent_trigger_subject_threads`.
 *
 * Taken under a lock of its own (trigger, subject), after the source's locks
 * and before the thread's run slot: two fires for one new subject never both
 * create a thread, and neither can hit the mapping's primary key inside the
 * source's transaction — which would abort it, fact and all.
 */

/**
 * The (trigger, subject) lock: taken here, and — for an event with a wake
 * limit — before the limit is counted, so two fires for one subject neither
 * both open its thread nor both pass a limit one of them reaches.
 */
export const lockInternalEventSubject = async (
  tx: Prisma.TransactionClient,
  triggerId: string,
  subjectKey: string,
): Promise<void> => {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ie-subject:${triggerId}:${subjectKey}`}, 0))`,
  )
}

const clip = (title: string): string => {
  const trimmed = title.trim().replace(/\s+/g, ' ')
  return trimmed.length <= CONVERSATION_TITLE_MAX_CHARS ? trimmed : `${trimmed.slice(0, CONVERSATION_TITLE_MAX_CHARS - 1)}…`
}

export const ensureSubjectThread = async (
  tx: Prisma.TransactionClient,
  input: {
    triggerId: string
    event: InternalEventName
    subjectKey: string
    agentId: string
    channelId: string
    title: string
  },
): Promise<{ id: string; reused: boolean }> => {
  await lockInternalEventSubject(tx, input.triggerId, input.subjectKey)
  const title = clip(input.title) || clip(input.subjectKey)
  const receiptKey = {
    scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_TRIGGER_SUBJECT_THREAD,
    scopeId: input.triggerId,
    operationKey: input.subjectKey,
  }
  const mapped = await tx.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: receiptKey },
    select: { inputHash: true },
  })
  const mappedThread = mapped?.inputHash
    ? await tx.thread.findUnique({
      where: { id: mapped.inputHash },
      select: { id: true, agentId: true, channelId: true, title: true },
    })
    : null
  // Still the agent's conversation in the trigger's channel: the subject's thread.
  if (mappedThread && mappedThread.channelId === input.channelId && mappedThread.agentId === input.agentId) {
    if (mappedThread.title !== title) {
      await tx.thread.update({ where: { id: mappedThread.id }, data: { title } })
    }
    return { id: mappedThread.id, reused: true }
  }
  const thread = await tx.thread.create({
    data: {
      agentId: input.agentId,
      channelId: input.channelId,
      startedByUserId: null,
      title,
      metadata: { internalEvent: { triggerId: input.triggerId, event: input.event, subjectKey: input.subjectKey } },
    },
    select: { id: true },
  })
  // The channel moved (an edit) or the agent changed: the subject starts again here.
  await tx.operationReceipt.upsert({
    where: { scopeKind_scopeId_operationKey: receiptKey },
    create: { ...receiptKey, inputHash: thread.id },
    update: { inputHash: thread.id },
  })
  return { id: thread.id, reused: false }
}
