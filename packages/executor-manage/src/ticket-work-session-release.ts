import { Prisma } from '@prisma/client'
import { type ExecutorCodingSessionCloseReason } from '@nessie/schemas'

import { requestExecutorCodingSessionCloseForSessionsInTransaction } from './executor-coding-session-closes.js'
import { ticketWorkSessionOriginsOf, ticketWorkSessionOwner, ticketWorkStartReceiptsOf } from './ticket-work-session-origins.js'

/**
 * A ticket's coding sessions, closed by the platform
 * (docs/standards/ticket-work.md → "Teardown, limits and session closes are
 * the platform's"; docs/standards/ticket-work-machine-access.md).
 *
 * A close request is session-scoped, on **the session's own** machine and
 * named by its ticket's owner context under the policy it was started under
 * (`session_origins`), whichever machine the record holds now — so nothing
 * else of its author's is named, and a record handed to another machine
 * leaves nothing open on the first. A session from before origins were kept
 * closes on the record's machine, under its policy.
 *
 * A record that leaves the machine its sessions run on — unpinned, or pinned
 * to another (T5) — also forgets them (`releaseTicketWorkSessionsInTransaction`):
 * they leave `session_ids`, so a heartbeat of that machine wakes the record
 * for none of them and none of them counts as the ticket's own live session
 * wherever the work goes next. Their `session_origins` entries stay: the
 * heartbeat's cost intake charges a released session until its machine
 * reports it closed (`ticket-work-heartbeat-costs.ts`).
 */

type SessionRecord = {
  agentId: string
  executorId: string | null
  id: string
  policyId: string | null
  sessionIds: readonly string[]
  taskId: string
}

const closeSessions = async (
  tx: Prisma.TransactionClient,
  records: readonly SessionRecord[],
  reason: ExecutorCodingSessionCloseReason,
  requestedByUserId: string | null,
  release: boolean,
  keepExecutorId?: string | null,
): Promise<void> => {
  if (!records.length) return
  // Take the same row lock as a returning start before deciding even an empty set.
  // A caller may have read its work list before the Computer acknowledged that start.
  const ids = Prisma.join(records.map(({ id }) => Prisma.sql`${id}::uuid`))
  const current = await tx.$queryRaw<(SessionRecord & { sessionOrigins: Prisma.JsonValue })[]>(Prisma.sql`
    SELECT id, agent_id AS "agentId", task_id AS "taskId", policy_id AS "policyId",
      executor_id AS "executorId", session_ids AS "sessionIds", session_origins AS "sessionOrigins"
    FROM agent_ticket_work WHERE id IN (${ids}) ORDER BY id FOR NO KEY UPDATE`)
  for (const record of current) {
    const origins = ticketWorkSessionOriginsOf(record.sessionOrigins)
    const receipts = ticketWorkStartReceiptsOf(record.sessionOrigins)
    const pending = Object.keys(receipts).filter(id => !receipts[id]!.released)
    const leaving = [...new Set([...record.sessionIds, ...pending])].filter(id => !keepExecutorId
      || (origins[id]?.executorId ?? receipts[id]?.origin.executorId ?? record.executorId) !== keepExecutorId)
    for (const sessionId of leaving) {
      const origin = origins[sessionId] ?? receipts[sessionId]?.origin
      const executorId = origin?.executorId ?? record.executorId
      const owner = await ticketWorkSessionOwner(tx, origin, record)
      if (!executorId || !owner) continue
      await requestExecutorCodingSessionCloseForSessionsInTransaction(tx, {
        executorId, owner, reason, requestedByUserId, sessionIds: [sessionId],
      })
      if (receipts[sessionId]) {
        await tx.$executeRaw`UPDATE agent_ticket_work SET updated_at = now(),
          session_origins = jsonb_set(session_origins, ARRAY[${sessionId}, 'released']::text[], 'true')
          WHERE id = ${record.id}::uuid`
      }
    }
    if (release) await forgetTicketWorkSessionsInTransaction(tx, { sessionIds: leaving, workId: record.id })
  }
}

export const closeTicketWorkSessionsInTransaction = (
  tx: Prisma.TransactionClient, records: readonly SessionRecord[],
  reason: ExecutorCodingSessionCloseReason, requestedByUserId: string | null,
): Promise<void> => closeSessions(tx, records, reason, requestedByUserId, false)

/**
 * These sessions leave the record's live set: no report of them wakes it again, nor counts as its own.
 * Their origins stay, so what they go on costing until their close is confirmed is still charged.
 */
export const forgetTicketWorkSessionsInTransaction = async (
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  input: { sessionIds: readonly string[]; workId: string },
): Promise<void> => {
  for (const sessionId of new Set(input.sessionIds)) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE agent_ticket_work SET session_ids = array_remove(session_ids, ${sessionId}), updated_at = now()
      WHERE id = ${input.workId}::uuid`)
  }
}

/** Close the sessions these records started, each on its own machine, and forget them: each record is leaving it. */
export const releaseTicketWorkSessionsInTransaction = (
  tx: Prisma.TransactionClient, records: readonly SessionRecord[],
  reason: ExecutorCodingSessionCloseReason, requestedByUserId: string | null, keepExecutorId?: string | null,
): Promise<void> => closeSessions(tx, records, reason, requestedByUserId, true, keepExecutorId)
