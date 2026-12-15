import { Prisma, type PrismaClient } from '@prisma/client'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { devPauseManagerCurrent } from './dev-machines.js'

import { liveDevThreadStates } from './dev-machine-state.js'

type Target = { id: string; taskId: string; organizationId: string; instanceId: string
  threadId: string; turnKey: string | null }
export type DevThreadInterrupt = (target: Target, key: string) => Promise<{ status: string }>

/** Pausing, signed host reports and launch receipts all drain the same durable pending work.
 * Claim before remote I/O. A worker crash expires the claim, retaining the same remote request key. */
export async function interruptPausedDevThreads(db: PrismaClient, executorId: string, interrupt: DevThreadInterrupt,
  admission?: HumanAuthorityAdmission, clock = () => new Date()) {
  const machine = await db.executor.findUnique({ where: { id: executorId },
    select: { organizationId: true, devPausedAt: true, devPausedUntil: true, devPausedBy: true } })
  if (!machine?.devPausedAt || machine.devPausedUntil && machine.devPausedUntil <= clock()) return
  const at = machine.devPausedAt
  const stamp = machine.devPausedBy
  const actor = AuthorizedActionContextSchema.safeParse(stamp && typeof stamp === 'object' && !Array.isArray(stamp)
    ? stamp.origin : null)
  if (!actor.success || !actor.data.tenant.teamId || !stamp || typeof stamp !== 'object' || Array.isArray(stamp)) return
  const teamId = actor.data.tenant.teamId
  const retryBefore = new Date(+clock() - 60_000)
  for (;;) {
    const now = clock()
    const rows = await db.$queryRaw<Array<Omit<Target, 'threadId'> & { threadId: string | null }>>`
      WITH target AS (
        SELECT l.id, e.instance_id FROM dev_thread_links l JOIN dev_environments e ON e.id = l.environment_id
        JOIN executors m ON m.id = e.machine_id
        WHERE m.id = ${executorId}::uuid AND m.dev_paused_at = ${at}
          AND (m.dev_paused_until IS NULL OR m.dev_paused_until > ${now})
          AND e.team_id = ${teamId}::uuid AND e.instance_id IS NOT NULL
          AND l.state IN (${Prisma.join(liveDevThreadStates)})
          AND l.pause_delivered_at IS DISTINCT FROM ${at}::timestamp
          AND (l.pause_attempt_at IS NULL OR l.pause_attempt_at < ${retryBefore})
        ORDER BY l.id FOR UPDATE OF l SKIP LOCKED LIMIT 4
      ) UPDATE dev_thread_links l SET pause_attempt_at = ${now}
        FROM target WHERE l.id = target.id RETURNING l.id, l.task_id AS "taskId", l.organization_id AS "organizationId",
        target.instance_id AS "instanceId", l.thread_id AS "threadId", l.turn_key AS "turnKey"`
    if (!rows.length) return
    const authority = await prepareSavedActorAuthority(db, { organizationId: machine.organizationId, teamId,
      userId: actor.data.actor.actorId, origin: stamp.origin }, admission, undefined, { fresh: true })
    const canDeliver = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM executors WHERE id = ${executorId}::uuid FOR SHARE`
      const current = await tx.executor.findUnique({ where: { id: executorId }, select: { devPausedBy: true } })
      const saved = current?.devPausedBy
      return !!authority.actorContext && !!saved && typeof saved === 'object' && !Array.isArray(saved)
        && (await authority.consume(tx, saved.origin)).status === 'allowed'
        && await devPauseManagerCurrent(tx, authority.actorContext, { executorId, createdAt: at }, clock())
    })
    await Promise.all(rows.map(async row => {
      const where = { id: row.id, pauseAttemptAt: now, turnKey: row.turnKey }
      try {
        if (!canDeliver || !row.threadId) throw new Error('Interrupt awaits authority or a launch receipt.')
        const key = [row.id, 'pause', +at, row.turnKey ?? row.id].join('/')
        const result = await interrupt({ ...row, threadId: row.threadId }, key)
        await db.devThreadLink.updateMany({ where, data: { pauseDeliveredAt: at,
          ...(result.status === 'interrupt_requested' ? {} : { state: result.status === 'failed' ? 'failed' : 'idle' }),
        } })
      } catch {
        const eventType = 'dev_interrupt_pending'
        await db.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM dev_thread_links WHERE id = ${row.id}::uuid FOR UPDATE`
          if (!await tx.taskEvent.count({ where: { taskId: row.taskId, eventType, createdAt: { gte: at },
            payload: { path: ['sessionId'], equals: row.id } } })) {
            await tx.taskEvent.create({ data: { taskId: row.taskId, eventType, payload: { sessionId: row.id } } })
          }
        })
      }
    }))
  }
}
