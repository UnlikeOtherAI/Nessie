import type { Prisma } from '@prisma/client'
import {
  closeTicketWorkSessionsInTransaction,
  endTicketWork,
  enqueueTicketWorkSweep,
  type TicketWorkMergeEvidence,
} from '@nessie/executor-manage'
import {
  TICKET_WORK_LIVE_STATUSES,
  TicketChangedStoredConfigSchema,
  type TicketEndOn,
} from '@nessie/schemas'

import { lockTicketForWork } from './ticket-work-lock.js'

/**
 * End work in the mutation that moves or archives its ticket, under the same
 * ticket lock as pickup and reassignment. Only configured end columns stop
 * work; Review is an ordinary workflow step. Session closes preserve each
 * session's own machine and owner context.
 */
export type TicketWorkTeardownWriter = Prisma.TransactionClient

/** Whether an `endOn` list ends the work in this column, of whatever board. */
const endsWorkIn = (endOn: readonly TicketEndOn[], column: { id: string; category: string }): boolean =>
  endOn.some((entry) => ('id' in entry ? entry.id === column.id : entry.category === column.category))

const liveRecords = (tx: TicketWorkTeardownWriter, taskId: string) =>
  tx.agentTicketWork.findMany({
    where: { taskId, status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
    select: {
      id: true,
      taskId: true,
      triggerId: true,
      agentId: true,
      status: true,
      executorId: true,
      policyId: true,
      sessionIds: true,
      trigger: { select: { config: true } },
    },
  })

export const applyTicketWorkColumnEntry = async (
  tx: TicketWorkTeardownWriter,
  input: {
    taskId: string
    toColumnId: string
    /** The move's `TaskEvent.by`: who the record's end names. */
    by?: string
    /** The move's `column_entered`, named on the rows it causes. */
    eventId?: string
    /** Set only by the repository-confirmed move, for the work whose PR merged. */
    mergedWork?: { workId: string; evidence: TicketWorkMergeEvidence }
  },
): Promise<void> => {
  await lockTicketForWork(tx, input.taskId)
  const records = await liveRecords(tx, input.taskId)
  if (records.length === 0) return
  const column = await tx.boardColumn.findUnique({
    where: { id: input.toColumnId },
    select: { id: true, category: true },
  })
  if (!column) return
  const cause = input.eventId ? { causeEventId: input.eventId } : {}
  let freed = false
  for (const record of records) {
    // A trigger deleted without ending its records first, or one whose
    // configuration no longer parses, says nothing about where work ends.
    const config = TicketChangedStoredConfigSchema.safeParse(record.trigger?.config)
    // Work-unit writers must survive every review column, including a
    // legacy trigger's configured end column. Ending the work at Done lets
    // reconciliation archive the original T3 session before releasing it.
    const workflowWriter = await tx.devTicketWriter.findFirst({ where: {
      taskId: input.taskId, workId: record.id, workUnitId: { not: null }, releasedAt: null,
    }, select: { id: true } })
    if (workflowWriter ? column.category === 'done' : config.success && endsWorkIn(config.data.endOn, column)) {
      const status = column.category === 'done' ? 'done' : 'cancelled'
      const mergeEvidence = status === 'done' && record.id === input.mergedWork?.workId
        ? input.mergedWork.evidence : undefined
      await closeTicketWorkSessionsInTransaction(tx, [record], 'ticket_left_flow', personOf(input.by))
      await endTicketWork(tx, {
        work: record,
        status,
        reason: mergeEvidence ? 'merged' : 'left_flow',
        news: 'post',
        ...(mergeEvidence ? { mergeEvidence } : {}),
        by: input.by ?? 'system',
        ...cause,
      })
      freed = true
      continue
    }

  }
  if (freed) await enqueueTicketWorkSweep(tx)
}

/** A close request names who asked for it: a person's move names them, anything else nobody. */
const personOf = (by: string | undefined): string | null =>
  by && by !== 'system' && !by.includes(':') ? by : null

/**
 * The ticket left every column — archived, by a person, a board source or
 * the agent's own `ticket_transition` to cancelled or failed. Archived work
 * belongs to no column, so no `column_entered` is written and no end column
 * can match it; its live work ends here instead, `cancelled` with
 * `left_flow`, in the same transaction. Nothing wakes the agent: its ticket
 * is gone from the board.
 */
export const applyTicketWorkLeftBoard = async (
  tx: TicketWorkTeardownWriter,
  input: { taskId: string; by?: string },
): Promise<void> => {
  await lockTicketForWork(tx, input.taskId)
  const records = await liveRecords(tx, input.taskId)
  for (const record of records) {
    await closeTicketWorkSessionsInTransaction(tx, [record], 'ticket_left_flow', personOf(input.by))
    await endTicketWork(tx, { work: record, status: 'cancelled', reason: 'left_flow', by: input.by ?? 'system',
      news: 'post' })
  }
  if (records.length > 0) await enqueueTicketWorkSweep(tx)
}

/** Reassignment releases the former agent's work atomically with the ticket.
 * Its next pending run can report but cannot keep driving a computer.
 * `news`: one ticket reassigned is news under its card; a board source removed
 * with all its tickets is a bulk teardown and quiet (`endTicketWork`).
 */
export const applyTicketWorkAssignment = async (
  tx: TicketWorkTeardownWriter,
  input: { taskId: string; assigneeAgentId: string | null; by: string; news: 'post' | 'quiet' },
): Promise<void> => {
  await lockTicketForWork(tx, input.taskId)
  const records = await liveRecords(tx, input.taskId)
  for (const record of records) {
    if (record.agentId === input.assigneeAgentId) continue
    await closeTicketWorkSessionsInTransaction(tx, [record], 'ticket_left_flow', personOf(input.by))
    await endTicketWork(tx, { work: record, status: 'cancelled', reason: 'left_flow', by: input.by, news: input.news })
  }
}
