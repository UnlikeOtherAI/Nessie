import { createHash, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { taskSetJson } from '@nessie/team-admin'
import { RunFencedError } from '../run/execute/lifecycle.js'
import { TaskSetBlocked } from './state.js'
import type { TaskSetClaim } from './processor.js'

export type StoredTaskSetStep = {
  id: string
  sequence: number
  inputHash: string
  result: unknown
  createdAt: string
  completedAt: string | null
}

export const readTaskSetSteps = (value: unknown): StoredTaskSetStep[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is StoredTaskSetStep =>
      Boolean(entry) && typeof entry === 'object'
      && typeof (entry as Record<string, unknown>).sequence === 'number'
      && typeof (entry as Record<string, unknown>).inputHash === 'string')
    : []

export const assertTaskSetFence = async (
  tx: Prisma.TransactionClient, claim: TaskSetClaim, fence: string,
): Promise<void> => {
  // The no-op UPDATE locks the run as well as checking the fence, so takeover
  // cannot pass between validation and a journal/result commit.
  const owned = await tx.run.updateMany({
    where: { id: claim.attempt.runId, executorToken: fence, status: 'running' },
    data: { executorHeartbeatAt: new Date() },
  })
  if (owned.count !== 1) throw new RunFencedError(claim.attempt.runId)
}

/** Completed steps replay without calling a processor or search again. */
export const taskSetJournalStep = async <T>(input: {
  prisma: PrismaClient; claim: TaskSetClaim; fence: string; sequence: number;
  request: unknown; recoverable: boolean; execute: () => Promise<T>;
}): Promise<T> => {
  const inputHash = createHash('sha256').update(JSON.stringify(input.request)).digest('hex')
  const previous = await input.prisma.$transaction(async (tx) => {
    await assertTaskSetFence(tx, input.claim, input.fence)
    const attempt = await tx.taskSetAttempt.findUniqueOrThrow({
      where: { id: input.claim.attempt.id },
      select: { steps: true },
    })
    const steps = readTaskSetSteps(attempt.steps)
    const row = steps.find((step) => step.sequence === input.sequence)
    if (row && row.inputHash !== inputHash) throw new TaskSetBlocked('processor_checkpoint_changed')
    if (row) return row
    const next: StoredTaskSetStep = {
      id: randomUUID(),
      sequence: input.sequence,
      inputHash,
      result: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    }
    await tx.taskSetAttempt.update({
      where: { id: input.claim.attempt.id },
      data: { steps: [...steps, next] as unknown as Prisma.InputJsonValue },
    })
    return null
  })
  if (previous?.completedAt) return previous.result as T
  if (previous && !input.recoverable) throw new TaskSetBlocked('processor_outcome_unknown')
  const result = await input.execute()
  await input.prisma.$transaction(async (tx) => {
    await assertTaskSetFence(tx, input.claim, input.fence)
    const attempt = await tx.taskSetAttempt.findUniqueOrThrow({
      where: { id: input.claim.attempt.id },
      select: { steps: true },
    })
    const steps = readTaskSetSteps(attempt.steps).map((step) =>
      step.sequence === input.sequence
        ? { ...step, result: taskSetJson(result), completedAt: new Date().toISOString() }
        : step)
    await tx.taskSetAttempt.update({
      where: { id: input.claim.attempt.id },
      data: { steps: steps as unknown as Prisma.InputJsonValue },
    })
  })
  return result
}
