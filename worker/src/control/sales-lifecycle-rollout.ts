import { setTimeout as delay } from 'node:timers/promises'
import { Prisma, type PrismaClient } from '@prisma/client'

export type LifecycleRolloutAction =
  | { op: 'batch'; limit: number }
  | { op: 'status' | 'rollback' }
  | { op: 'enable'; revision: string; evidence: string }

export async function salesLifecycleRollout(db: PrismaClient, team: string, action: LifecycleRolloutAction) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyRollout(db, team, action)
    } catch (error) {
      if (action.op !== 'batch' || attempt >= 4 || !(error instanceof Prisma.PrismaClientKnownRequestError)) throw error
      const transient = error.code === 'P2034' || (error.code === 'P2010' &&
        ['55P03', '40P01', '40001'].includes(String(error.meta?.code)))
      if (!transient) throw error
      await delay(100 * 2 ** attempt + Math.random() * 100)
    }
  }
}

async function applyRollout(db: PrismaClient, team: string, action: LifecycleRolloutAction) {
  return db.$transaction(async tx => {
    if (action.op === 'batch') {
      await tx.$queryRaw`SELECT phase FROM sales_lifecycle_backfill_batch(${team}::uuid, ${action.limit}::integer)`
    } else if (action.op === 'enable') {
      await tx.$queryRaw`SELECT sales_lifecycle_switch_reads(${team}::uuid, true, ${action.revision}::uuid, ${action.evidence}) IS NULL`
    } else if (action.op === 'rollback') {
      await tx.$queryRaw`SELECT sales_lifecycle_switch_reads(${team}::uuid, false, NULL, NULL) IS NULL`
    }
    const [status] = await tx.$queryRaw<Array<{
      pass: number; phase: string; revision: string | null; readyAt: Date | null; verification: string | null
    }>>`
      SELECT COALESCE(c.pass, 1) AS pass, COALESCE(c.phase, 'start') AS phase,
        c.revision, c.verification, t.sales_lifecycle_ready_at AS "readyAt"
      FROM teams t LEFT JOIN sales_lifecycle_checkpoints c ON c.team_id = t.id WHERE t.id = ${team}::uuid
    `
    if (!status) throw new Error('Unknown team')
    return status
  }, { timeout: 60_000 })
}
