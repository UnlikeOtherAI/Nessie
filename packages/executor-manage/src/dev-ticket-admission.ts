import type { Prisma } from '@prisma/client'
import type { DevAdmissionReason } from '@nessie/schemas'

export const recordDevAdmission = async (tx: Prisma.TransactionClient, taskId: string,
  reason: DevAdmissionReason | 'no_machine' | null) => {
  await tx.taskEvent.create({ data: { taskId, eventType: reason ? 'dev_start_refused' : 'dev_start_admitted',
    createdAt: new Date(), payload: { reason } } })
}

export async function lockedDevPlacement(tx: Prisma.TransactionClient, taskId: string) {
  // Placement writes lock the ticket, including the first write when no placement row exists yet.
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR SHARE`
  return tx.devTicketPlacement.findUnique({ where: { taskId } })
}
