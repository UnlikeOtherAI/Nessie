import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { cancelUnexecutedRun } from '../../src/run/execute/lifecycle.js'
import type { RunAdmission } from '../../src/run/execute/queued-run-admission.js'

/** Exercise the same transaction as the run job after a recheck refuses a wake. */
export const cancelRefusedWake = async (prisma: PrismaClient, runId: string, admission: RunAdmission) => {
  assert.ok(typeof admission === 'object', 'the recheck requested delivery settlement')
  const task = await prisma.task.findFirstOrThrow({ where: { runId }, select: { id: true } })
  return cancelUnexecutedRun(prisma, { runId, taskId: task.id, refusedWake: admission }, null)
}
