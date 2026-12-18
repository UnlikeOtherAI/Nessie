import { Prisma } from '@prisma/client'

import { lockLiveAgent } from './agent-source-transaction.js'

/**
 * What a piece of ticket work's card and news are decided and written from:
 * its ticket and its work record, each read once under its row lock
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "The card").
 * Who may read the ticket, what the message is stamped with and the words it
 * shows all come from this one read, so a ticket moved meanwhile can never be
 * admitted under its old project and named by its new one.
 */

type Tx = Prisma.TransactionClient

export type CardTicket = {
  id: string
  projectId: string | null
  boardId: string | null
  title: string | null
  externalKey: string | null
}

export type CardWorkRow = {
  id: string
  organizationId: string
  agentId: string
  taskId: string
  projectId: string
  startedByUserId: string | null
  status: string
  awaitingAnswerAt: Date | null
  stuckAt: Date | null
  pullRequestUrl: string | null
}

export type LockedTicketWork = { task: CardTicket; work: CardWorkRow }

/**
 * Locks the ticket's row, then the work's, both `FOR SHARE`, and reads them.
 * The order is every ticket writer's: a move (`moveProjectTaskToColumn`,
 * `rehomeLinearTask`) and a teardown (`ticket-work-teardown.ts`) take the
 * ticket's row lock (`lockTicketForWork`) before they end or park its work,
 * so this waits behind them, or they behind it, and never the two each
 * behind the other. The agent's row comes before both (`lockLiveAgent`): the
 * card and its news name the agent, and deleting it takes the agent first and
 * its work after. Null when the work, its ticket or its agent is gone. The
 * caller holds the card's advisory lock (`lockTicketWorkCard`), which no ticket
 * writer takes.
 */
export const lockTicketWorkRows = async (
  tx: Tx,
  input: { organizationId: string; workId: string },
): Promise<LockedTicketWork | null> => {
  // A record's ticket and agent never change, so they are read before any lock.
  const ref = await tx.agentTicketWork.findFirst({
    where: { id: input.workId, organizationId: input.organizationId },
    select: { agentId: true, taskId: true },
  })
  if (!ref || !await lockLiveAgent(tx, ref.agentId)) return null
  const [task] = await tx.$queryRaw<Array<Omit<CardTicket, 'externalKey'>>>(Prisma.sql`
    SELECT t.id::text AS id, t.project_id::text AS "projectId", t.board_id::text AS "boardId", t.title
    FROM tasks t WHERE t.id = ${ref.taskId}::uuid AND t.organization_id = ${input.organizationId}::uuid
    FOR SHARE`)
  if (!task) return null
  const [work] = await tx.$queryRaw<CardWorkRow[]>(Prisma.sql`
    SELECT w.id::text AS id, w.organization_id::text AS "organizationId", w.agent_id::text AS "agentId",
      w.task_id::text AS "taskId", w.project_id::text AS "projectId",
      w.started_by_user_id::text AS "startedByUserId", w.status, w.awaiting_answer_at AS "awaitingAnswerAt",
      w.stuck_at AS "stuckAt", w.pull_request_url AS "pullRequestUrl"
    FROM agent_ticket_work w WHERE w.id = ${input.workId}::uuid FOR SHARE`)
  if (!work) return null
  // The provider key is the ticket's link, written with the ticket under its lock.
  const link = await tx.taskExternalLink.findUnique({ where: { taskId: task.id }, select: { externalKey: true } })
  return { task: { ...task, externalKey: link?.externalKey ?? null }, work }
}
