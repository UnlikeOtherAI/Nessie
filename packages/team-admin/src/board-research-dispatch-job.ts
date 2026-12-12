import { enqueueQueueJob } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { BOARD_RESEARCH_DISPATCH_TOPIC } from '@nessie/schemas'

/** An event wake for canonical board selection, never a second backlog or polling loop. */
export const enqueueBoardResearchDispatch = async (
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  input: { organizationId: string; triggerId: string; causeId: string },
): Promise<void> => {
  await enqueueQueueJob(tx, { topic: BOARD_RESEARCH_DISPATCH_TOPIC,
    idempotencyKey: `${BOARD_RESEARCH_DISPATCH_TOPIC}:${input.triggerId}:${input.causeId}`,
    payload: { organizationId: input.organizationId, triggerId: input.triggerId } })
}
