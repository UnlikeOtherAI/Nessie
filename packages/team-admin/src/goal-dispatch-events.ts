import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import type { AuthorizedActionContext, GoalMetadata, GoalOwner } from '@nessie/schemas'

export const GOAL_DISPATCH_TOPIC = 'goal.dispatch'
export const enqueueGoalDispatch = (tx: Prisma.TransactionClient, input: {
  owner: GoalOwner; metadata: GoalMetadata; actorContext: AuthorizedActionContext;
  sourceRunId: string; wakeEventId?: string
}) => enqueueQueueJob(tx, {
  topic: GOAL_DISPATCH_TOPIC,
  idempotencyKey: `goal:wake:${input.owner.kind}:${input.owner.id}:${input.metadata.revisions.at(-1)!.revision}:${input.metadata.cursor}:${input.wakeEventId ?? input.sourceRunId}`,
  maxAttempts: 10,
  payload: { owner: input.owner, revision: input.metadata.revisions.at(-1)!.revision,
    cursor: input.metadata.cursor, actorContext: input.actorContext, sourceRunId: input.sourceRunId },
})
