import type { Prisma, PrismaClient } from '@prisma/client'
import type { RunStatus } from '@nessie/schemas'
import { captureRunLearningEvidence } from '../learning-run-evidence.js'

export const writeRunStatusWithLearning = async (
  prisma: PrismaClient,
  input: { runId: string; status: RunStatus; token: string | null; data: Prisma.RunUpdateManyMutationInput },
): Promise<number> => prisma.$transaction(async (tx) => {
  let count: number
  if (input.token === null) {
    await tx.run.update({ where: { id: input.runId }, data: input.data })
    count = 1
  } else {
    const result = await tx.run.updateMany({ where: { id: input.runId, executorToken: input.token }, data: input.data })
    count = result.count
  }
  if (count === 1) await captureRunLearningEvidence(tx, { runId: input.runId, status: input.status })
  return count
})
