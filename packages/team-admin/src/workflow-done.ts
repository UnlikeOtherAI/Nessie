import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canActorEditProjectBoards } from './resource-authority.js'

export type WorkflowMovePolicy = {
  overruleUncheckedEvals?: boolean
  overruleReason?: string
  afterMove?: (tx: Prisma.TransactionClient) => Promise<void>
}

export class WorkflowMoveBlocked extends Error {
  constructor(readonly code: 'UNCHECKED_EVALS' | 'BOARD_CHANGED' | 'PERMISSION_REQUIRED',
    readonly uncheckedEvals: { id: string; title: string }[] = []) {
    super(code)
  }
}

/** Called inside the board move transaction after taking the ticket lock.
 * No authority to bypass delivery policy, provider or hierarchy checks. */
export async function guardWorkflowMove(tx: Prisma.TransactionClient, input: {
  taskId: string; actorId: string | null; actorContext?: AuthorizedActionContext; columnId: string
  organizationId: string; projectId: string; homeBoardId?: string; category: string; policy: WorkflowMovePolicy
}) {
  if (!input.actorContext || !input.actorId || input.actorContext.actor.actorType !== 'user'
    || input.actorContext.actor.actorId !== input.actorId ||
    !await canActorEditProjectBoards(tx, input.actorContext, input.projectId))
    throw new WorkflowMoveBlocked('PERMISSION_REQUIRED')
  const [target] = await tx.$queryRaw<{ category: string; boardId: string }[]>`
    SELECT category, board_id AS "boardId" FROM board_columns WHERE id = ${input.columnId}::uuid
      AND organization_id = ${input.organizationId}::uuid FOR SHARE`
  if (!target || target.category !== input.category || input.homeBoardId !== target.boardId)
    throw new WorkflowMoveBlocked('BOARD_CHANGED')
  if (target.category !== 'done') return
  const unchecked = await tx.$queryRaw<{ id: string; title: string }[]>`
    SELECT id, title FROM task_evals WHERE task_id = ${input.taskId}::uuid
      AND checked_at IS NULL ORDER BY sequence FOR UPDATE`
  if (!unchecked.length) return
  if (input.policy.overruleUncheckedEvals !== true || !input.policy.overruleReason?.trim())
    throw new WorkflowMoveBlocked('UNCHECKED_EVALS', unchecked)
  const body = ['Unchecked Evals', ...unchecked.map(e => '- ' + e.title), '', input.policy.overruleReason].join('\n')
  return tx.taskComment.create({ data: {
    taskId: input.taskId, organizationId: input.organizationId, authorUserId: input.actorId, body,
  }, select: { id: true } })
}
