import type { Executor, Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { T3LocalSnapshotSchema, type AuthorizedActionContext,
  type T3SessionList, type T3SessionsReport, type T3SessionsRequest } from '@nessie/schemas'
import { storedDevSettingsSchema } from './dev-machine-state.js'
import { machineScope, machineViewer } from './dev-machines.js'
import { defaultDevSettings, evaluateDevAdmission } from './dev-admission.js'
import { decryptExecutorCommandJson, encryptExecutorCommandJson, executorCommandDigest } from './executor-command-codec.js'
import { lockExecutorConnection, type requireDaemonExecutor } from './executor-daemon-proof.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

type Client = Prisma.TransactionClient
type Machine = Awaited<ReturnType<typeof requireDaemonExecutor>>

// Listing does not consume a slot. The owner's pause, session hours and
// session switch apply both at receipt and whenever the list is opened.
const permitsSessions = (machine: Pick<Executor, 'devSettings' | 'devPausedAt' | 'devPausedUntil'>, now: Date) => {
  const overrides = storedDevSettingsSchema.safeParse(machine.devSettings)
  return overrides.success && evaluateDevAdmission({
    settings: { ...defaultDevSettings(), ...overrides.data }, use: 'sessions', running: 0,
    hasAccess: true, ownsWork: true, platform: null, status: 'online', ownerPausedAt: null,
    pausedAt: machine.devPausedAt, pausedUntil: machine.devPausedUntil,
  }, now).available
}

// Called under the same connection lock as a verified, epoch-bound heartbeat.
// An omission, pause or superseded opt-in cannot keep a previous list alive.
export const receiveT3SessionList = async (tx: Client, machine: Machine, discovery: boolean,
  report: T3SessionsReport | undefined, observedAt: Date, now: Date, encryption?: EncryptionKeyRingInput,
): Promise<T3SessionsRequest | undefined> => {
  const feed = machine.t3SessionFeed
  if (!feed || (machine.t3ConnectObservedAt && observedAt <= machine.t3ConnectObservedAt)) return undefined
  const where = { executorId: machine.id }
  const allowed = discovery && encryption && machine.scopeKind === 'private' && !machine.removedAt
    && machine.pairingOwnerUserId === feed.ownerId && permitsSessions(machine, now)
    && await tx.executor.findFirst({ where: { id: machine.id,
      ...await executorInSelectedTeamWhere(tx, { organizationId: machine.organizationId, teamId: feed.teamId }) },
      select: { id: true } })
  if (allowed && encryption && report?.key === feed.key) {
    if (report.digest === feed.digest) return { key: feed.key, digest: report.digest }
    if (report.snapshot && executorCommandDigest(report.snapshot) === report.digest) {
      const ciphertext = encryptExecutorCommandJson(encryption, { key: feed.key, snapshot: report.snapshot })
      await tx.executorT3SessionFeed.update({ where, data: { digest: report.digest, ciphertext } })
      return { key: feed.key, digest: report.digest }
    }
  }
  if (feed.digest) await tx.executorT3SessionFeed.update({ where, data: { digest: null, ciphertext: null } })
  return allowed ? { key: feed.key } : undefined
}

const privateComputers = async (db: Client, actor: AuthorizedActionContext): Promise<Prisma.ExecutorWhereInput> => ({
  ...await machineScope(db, actor), pairingOwnerUserId: actor.actor.actorId, scopeKind: 'private',
  status: { notIn: ['pending_pairing', 'revoked'] },
})

export const setT3SessionList = async (db: PrismaClient, actor: AuthorizedActionContext,
  executorId: string, enabled: boolean) => {
  const { teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) return false
  return db.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    const machine = await tx.executor.findFirst({ where: { ...await privateComputers(tx, actor), id: executorId } })
    if (!machine || !(await machineViewer(tx, actor, machine))?.owns) return false
    const scope = { executorId, teamId, ownerId: actor.actor.actorId }
    if (enabled) {
      await tx.executorT3SessionFeed.deleteMany({ where: { executorId, NOT: scope } })
      await tx.executorT3SessionFeed.upsert({ where: { executorId }, create: scope, update: {} })
    } else {
      await tx.executorT3SessionFeed.deleteMany({ where: scope })
    }
    await tx.$executeRaw`SELECT nessie_executor_daemon_wake(${executorId}::uuid, 'heartbeat', false)`
    return true
  })
}

export const readT3SessionLists = async (db: Client, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  executorId?: string, now = new Date()): Promise<T3SessionList[]> => {
  const { teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) return []
  const ownerId = actor.actor.actorId
  const machines = await db.executor.findMany({ where: { ...await privateComputers(db, actor),
    ...(executorId ? { id: executorId } : { t3SessionFeed: { is: { teamId, ownerId } } }) },
    include: { t3SessionFeed: true }, orderBy: [{ label: 'asc' }, { id: 'asc' }], take: 200 })
  const lists: T3SessionList[] = []
  for (const machine of machines) {
    if (!(await machineViewer(db, actor, machine))?.owns) continue
    const feed = machine.t3SessionFeed
    const enabled = feed?.teamId === teamId && feed.ownerId === ownerId
    const available = executorTakesWork(machine, now) && permitsSessions(machine, now)
    let snapshot = null
    if (enabled && available && feed.ciphertext && machine.t3ConnectObservedAt
      && machine.t3ConnectObservedAt >= executorHeartbeatCutoff(now)) {
      const payload = decryptExecutorCommandJson(encryption, feed.ciphertext)
      if (payload.key === feed.key) snapshot = T3LocalSnapshotSchema.parse(payload.snapshot)
    }
    lists.push({ executorId: machine.id, label: machine.label, enabled, available, snapshot })
  }
  return lists
}
