import type { PrismaClient } from '@prisma/client'
import { BoardIssueArrivedPayloadSchema, TaskEventOriginSchema, type TriggerTicketDispatchJobPayload } from '@nessie/schemas'

import { fireInternalEvent } from './internal-event-fire.js'
import type { InternalEventAuthorization } from './internal-event-hooks.js'

/** The source import and durable dispatch share a transaction; retries reuse the task's creation event. */
export const dispatchBoardIssueArrived = async (
  prisma: PrismaClient, job: TriggerTicketDispatchJobPayload, authorization: InternalEventAuthorization = {},
) => {
  const event = await prisma.taskEvent.findFirst({
    where: { id: job.taskEventId, eventType: 'created', task: { organizationId: job.organizationId } },
    select: { payload: true, taskId: true },
  })
  if (!event) return
  const payload = event.payload as Record<string, unknown>
  const origin = TaskEventOriginSchema.safeParse(payload['origin'])
  if (!origin.success || origin.data.kind !== 'source') return
  const parsed = BoardIssueArrivedPayloadSchema.safeParse({
    taskId: event.taskId, sourceId: origin.data.boardSourceId, createdAt: payload['providerCreatedAt'],
  })
  if (!parsed.success) return
  await prisma.$transaction(async (tx) => {
    await fireInternalEvent(tx, {
      event: 'board.issue_arrived', organizationId: job.organizationId,
      scope: { kind: 'board_source', ref: parsed.data.sourceId },
      subject: { key: event.taskId, label: 'Issue triage' },
      dedupeKey: event.taskId, payload: parsed.data, summary: parsed.data,
    }, authorization)
  })
}
