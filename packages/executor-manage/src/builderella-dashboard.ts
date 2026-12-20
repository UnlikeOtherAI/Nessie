import { setTimeout as delay } from 'node:timers/promises'
import type { Executor, Prisma, PrismaClient } from '@prisma/client'
import {
  BuilderellaHostSchema, BuilderellaRequestSchema, type AuthorizedActionContext,
  type BuilderellaReport, type BuilderellaDispatch, type BuilderellaComputer,
} from '@nessie/schemas'
import { machineScope, machineViewer } from './dev-machines.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { lockExecutorConnection } from './executor-daemon-proof.js'

type Db = Prisma.TransactionClient

export function currentBuilderella(machine: Pick<Executor, 'id' | 'label' | 'scopeKind' | 'pairingOwnerUserId'
  | 'builderellaHost' | 'builderellaObservedAt' | 'lastSeenAt' | 'ownerPausedAt' | 'removedAt' | 'status'
  | 'devPausedAt' | 'devPausedUntil'>, userId: string, now: Date): BuilderellaComputer | null {
  if (machine.scopeKind !== 'private' || machine.pairingOwnerUserId !== userId || !executorTakesWork(machine, now)
    || !machine.builderellaObservedAt || machine.builderellaObservedAt < executorHeartbeatCutoff(now)
    || machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)) return null
  const parsed = BuilderellaHostSchema.safeParse(machine.builderellaHost)
  return parsed.success ? { ...parsed.data, executorId: machine.id, label: machine.label } : null
}

// The grant to view another person's Computer never exposes its local dashboard.
async function eligible(db: Db, actor: AuthorizedActionContext, id?: string) {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return []
  const rows = await db.executor.findMany({ where: {
    ...await machineScope(db, actor), ...(id && { id }), pairingOwnerUserId: actor.actor.actorId,
    scopeKind: 'private', status: 'online', builderellaObservedAt: { gte: executorHeartbeatCutoff(new Date()) },
  }, orderBy: [{ label: 'asc' }, { id: 'asc' }] })
  const result = []
  for (const machine of rows) {
    const host = currentBuilderella(machine, actor.actor.actorId, new Date())
    if (host && (await machineViewer(db, actor, machine))?.owns) {
      result.push({ host, epoch: machine.activeConnectionEpoch })
    }
  }
  return result
}

export async function readBuilderellaComputers(db: Db, actor: AuthorizedActionContext) {
  return (await eligible(db, actor)).map(item => item.host)
}

// Called under the connection lock, only for a fresh, verified, private report.
// Delivery is at most once. In particular, never replay an administrative write
// if the connection drops between local dispatch and the next signed response.
export async function exchangeBuilderella(
  db: Db, executorId: string, epoch: bigint, report: BuilderellaReport, now: Date,
) {
  const { fleetId, publicKey, reply } = report
  const where = { executorId, epoch, fleetId, publicKey, expiresAt: { gt: now } }
  if (reply) await db.builderellaExchange.updateMany({
    where: { ...where, id: reply.id, delivered: true, response: null }, data: { response: reply.payload },
  })
  const pending = await db.builderellaExchange.findMany({
    where: { ...where, delivered: false }, orderBy: { expiresAt: 'asc' }, take: 8,
    select: { id: true, request: true },
  })
  if (pending.length) await db.builderellaExchange.updateMany({
    where: { id: { in: pending.map(row => row.id) } }, data: { delivered: true },
  })
  return pending.map(row => BuilderellaRequestSchema.parse(row.request))
}

export async function dispatchBuilderella(
  db: PrismaClient, actor: AuthorizedActionContext, input: BuilderellaDispatch,
) {
  const { executorId, ...request } = input
  const { id, publicKey, fleetId, expiresAt } = request
  const target = async (tx: Db) => {
    const [match] = await eligible(tx, actor, executorId)
    return match?.host.publicKey === publicKey && match.host.fleetId === fleetId ? match.epoch : null
  }
  const epoch = await db.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    const connection = await target(tx)
    const now = Date.now()
    if (connection === null || expiresAt <= now || expiresAt > now + 45_000) return null
    await tx.builderellaExchange.deleteMany({ where: { expiresAt: { lte: new Date(now) } } })
    if (await tx.builderellaExchange.count({ where: { executorId } }) >= 24) return null
    const inserted = await tx.builderellaExchange.createMany({ data: [{
      id, executorId, epoch: connection, publicKey, fleetId, request, expiresAt: new Date(expiresAt),
    }], skipDuplicates: true })
    if (!inserted.count) return null
    const wake = JSON.stringify({ executorId, topics: ['heartbeat'], viewer: false })
    await tx.$queryRaw`SELECT pg_notify('nessie_executor_daemon_wake', ${wake})::text`
    return connection
  })
  if (epoch === null) return null
  try {
    const until = Math.min(expiresAt, Date.now() + 22_000)
    while (Date.now() < until) {
      await delay(200)
      const row = await db.builderellaExchange.findUnique({ where: { id }, select: { response: true } })
      if (!row) break
      if (row.response) return await target(db) === epoch ? { id, payload: row.response } : null
    }
    return null
  } finally {
    await db.builderellaExchange.deleteMany({ where: { id, executorId, epoch, publicKey } })
  }
}
