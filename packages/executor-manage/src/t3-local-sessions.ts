import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Executor, Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { captureActorAuthorityReference } from '@nessie/schemas'
import { T3LocalOrganizeRequestSchema, T3LocalSnapshotSchema, t3LocalSnapshotContents, T3ThreadOrganizeResultSchema,
  type T3LocalOrganizeRequest, type T3ThreadOrganizeResult, type AuthorizedActionContext,
  type T3SessionList, type T3SessionsReport, type T3SessionsRequest } from '@nessie/schemas'
import { storedDevSettingsSchema } from './dev-machine-state.js'
import { machineScope, machineViewer } from './dev-machines.js'
import { defaultDevSettings, evaluateDevAdmission } from './dev-admission.js'
import { decryptExecutorCommandJson, encryptExecutorCommandJson, executorCommandDigest } from './executor-command-codec.js'
import { lockExecutorConnection, type requireDaemonExecutor } from './executor-daemon-proof.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { clearT3Organize, deliverT3Organize, type prepareT3OrganizeDelivery } from './t3-organize-queue.js'
import { physicalT3OrganizePolicy } from './t3-session/dev-thread-organize.js'

type Client = Prisma.TransactionClient
type Machine = Awaited<ReturnType<typeof requireDaemonExecutor>>

// A current authorized viewer renews demand. An old opt-in or an open daemon
// connection alone never continues collecting private titles indefinitely.
const VIEW_LEASE_MS = 60_000
const leaseUntil = (now: Date) => new Date(now.getTime() + VIEW_LEASE_MS)
const wakeFeed = (db: Client, executorId: string) =>
  db.$executeRaw`SELECT nessie_executor_daemon_wake(${executorId}::uuid, 'heartbeat', false)`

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
  prepared?: Awaited<ReturnType<typeof prepareT3OrganizeDelivery>>,
): Promise<T3SessionsRequest | undefined> => {
  const feed = machine.t3SessionFeed
  if (!feed) return undefined
  const where = { executorId: machine.id }
  const allowed = discovery && encryption && feed.requestedUntil && feed.requestedUntil > now
    && machine.scopeKind === 'private' && !machine.removedAt
    && machine.pairingOwnerUserId === feed.ownerId && permitsSessions(machine, now)
    && await tx.executor.findFirst({ where: { id: machine.id,
      ...await executorInSelectedTeamWhere(tx, { organizationId: machine.organizationId, teamId: feed.teamId }) },
      select: { id: true } })
  const organize = await deliverT3Organize(tx, machine, feed, report, Boolean(allowed), now, encryption, prepared)
  const request = (digest?: string): T3SessionsRequest => ({
    key: feed.key, ...(digest ? { digest } : {}), ...(organize ? { organize } : {}),
  })
  if (machine.t3ConnectObservedAt && observedAt <= machine.t3ConnectObservedAt) {
    return allowed ? request(feed.digest ?? undefined) : undefined
  }
  if (allowed && encryption && report?.key === feed.key) {
    if (report.digest === feed.digest) return request(report.digest)
    if (report.snapshot && (executorCommandDigest(t3LocalSnapshotContents(report.snapshot)) === report.digest
      || executorCommandDigest(report.snapshot) === report.digest)) {
      const ciphertext = encryptExecutorCommandJson(encryption, { key: feed.key, snapshot: report.snapshot })
      await tx.executorT3SessionFeed.update({ where, data: { digest: report.digest, ciphertext } })
      return request(report.digest)
    }
  }
  if (feed.digest) await tx.executorT3SessionFeed.update({ where, data: { digest: null, ciphertext: null } })
  return allowed ? request() : undefined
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
      if (machine.t3SessionsServiceOnly) return false
      await tx.executorT3SessionFeed.deleteMany({ where: { executorId, NOT: scope } })
      const requestedUntil = leaseUntil(new Date())
      await tx.executorT3SessionFeed.upsert({
        where: { executorId },
        create: { ...scope, requestedUntil },
        update: { ...scope, requestedUntil },
      })
    } else {
      // Keep the opt-out across discovery and invalidate reports from the old lease.
      const disabled = { ...scope, requestedUntil: null, digest: null, ciphertext: null }
      await tx.executorT3SessionFeed.upsert({
        where: { executorId },
        create: disabled,
        update: { ...disabled, key: randomUUID(), ...clearT3Organize },
      })
    }
    await wakeFeed(tx, executorId)
    return true
  })
}

export const readT3SessionLists = async (db: Client, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  executorId?: string, now = new Date()): Promise<T3SessionList[]> => {
  const { teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) return []
  const ownerId = actor.actor.actorId
  const machines = await db.executor.findMany({ where: { ...await privateComputers(db, actor),
    ...(executorId ? { id: executorId } : { OR: [
      { t3SessionFeed: { is: { teamId, ownerId } } },
      { t3ConnectHost: { not: null }, t3SessionsServiceOnly: false },
    ] }) },
    include: { t3SessionFeed: true }, orderBy: [{ label: 'asc' }, { id: 'asc' }], take: 200 })
  const lists: T3SessionList[] = []
  for (const machine of machines) {
    if (!(await machineViewer(db, actor, machine))?.owns) continue
    let feed = machine.t3SessionFeed
    const available = executorTakesWork(machine, now) && permitsSessions(machine, now)
    const serviceOnly = machine.t3SessionsServiceOnly
    const t3Detected = Boolean(machine.t3ConnectHost) && Boolean(machine.t3ConnectObservedAt)
      && machine.t3ConnectObservedAt! >= executorHeartbeatCutoff(now)
    if (!feed && t3Detected && available && !serviceOnly) {
      const requestedUntil = leaseUntil(now)
      try {
        feed = await db.executorT3SessionFeed.create({
          data: { executorId: machine.id, teamId, ownerId, requestedUntil },
        })
        await wakeFeed(db, machine.id)
      } catch {
        // A concurrent opt-out or creation won; re-read without overwriting it.
        feed = await db.executorT3SessionFeed.findUnique({ where: { executorId: machine.id } })
      }
    }
    const enabled = feed?.teamId === teamId && feed.ownerId === ownerId && feed.requestedUntil !== null
    let snapshot = null
    if (enabled && feed && available && !serviceOnly) {
      const renewBefore = new Date(now.getTime() + VIEW_LEASE_MS / 2)
      if (feed.requestedUntil && feed.requestedUntil <= renewBefore) {
        const renewed = await db.executorT3SessionFeed.updateMany({
          where: {
            executorId: machine.id,
            key: feed.key,
            requestedUntil: { not: null, lte: renewBefore },
          },
          data: { requestedUntil: leaseUntil(now) },
        })
        if (renewed.count && feed.requestedUntil <= now) await wakeFeed(db, machine.id)
      }
      if (feed.ciphertext && feed.requestedUntil && feed.requestedUntil > now && machine.t3ConnectObservedAt
        && machine.t3ConnectObservedAt >= executorHeartbeatCutoff(now)) {
        try {
          const payload = decryptExecutorCommandJson(encryption, feed.ciphertext)
          const parsed = T3LocalSnapshotSchema.safeParse(payload.snapshot)
          if (payload.key === feed.key && parsed.success) snapshot = parsed.data
        } catch { /* Absent from this response and replaced on the next heartbeat. */ }
        if (!snapshot) {
          const withdrawn = await db.executorT3SessionFeed.updateMany({
            where: { executorId: machine.id, key: feed.key, ciphertext: feed.ciphertext },
            data: { digest: null, ciphertext: null },
          })
          if (withdrawn.count) await wakeFeed(db, machine.id)
        }
      }
    }
    lists.push({ executorId: machine.id, label: machine.label, enabled, available, serviceOnly, snapshot,
      ...(snapshot && feed?.digest ? { snapshotRevision: feed.digest } : {}) })
  }
  return lists
}

/** A private feed carries at most one short-lived command, fenced by its opt-in key.
 * The signed heartbeat answers with the exact row observed on that machine.
 */
export async function organizeT3SessionOnComputer(db: PrismaClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, executorId: string, threadId: string, input: T3LocalOrganizeRequest['input'],
): Promise<T3ThreadOrganizeResult> {
  const { teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) return { ok: false, code: 'gone' }
  const ownerId = actor.actor.actorId
  const id = randomUUID()
  const slotDeadline = Date.now() + 3_000
  const admit = () => db.$transaction(async tx => {
    const now = new Date()
    const expiresAt = new Date(+now + 25_000)
    await lockExecutorConnection(tx, executorId)
    const machine = await tx.executor.findFirst({ where: { ...await privateComputers(tx, actor), id: executorId },
      include: { t3SessionFeed: true } })
    if (!machine || !(await machineViewer(tx, actor, machine))?.owns) return { ok: false, code: 'gone' } as const
    if (!executorTakesWork(machine, now) || !permitsSessions(machine, now)) return { ok: false, code: 'offline' } as const
    const feed = machine.t3SessionFeed
    if (!feed || feed.teamId !== teamId || feed.ownerId !== ownerId || !feed.requestedUntil
      || feed.requestedUntil <= now || !feed.ciphertext) return { ok: false, code: 'gone' } as const
    const payload = decryptExecutorCommandJson(encryption, feed.ciphertext)
    const snapshot = T3LocalSnapshotSchema.safeParse(payload.snapshot)
    if (payload.key !== feed.key || !snapshot.success || !snapshot.data.rows.some(row => row.id === threadId)) {
      return { ok: false, code: 'gone' } as const
    }
    if (!snapshot.data.supportsOrganize) return { ok: false, code: 'organize_unsupported' } as const
    const { links } = await physicalT3OrganizePolicy(tx, { executorId, threadId,
      environmentId: snapshot.data.environmentId, connectHost: machine.t3ConnectHost }, { lock: true })
    if (links.length) return { ok: false, code: 'denied' } as const
    if (feed.organizeId && feed.organizeExpiresAt && feed.organizeExpiresAt > now) {
      return { ok: false, code: 'busy' } as const
    }
    const command = T3LocalOrganizeRequestSchema.parse({
      id, environmentId: snapshot.data.environmentId, threadId, input, expiresAt: expiresAt.toISOString(),
    })
    await tx.executorT3SessionFeed.update({ where: { executorId }, data: {
      organizeId: id, organizeExpiresAt: expiresAt, organizeRequest: encryptExecutorCommandJson(encryption, { command,
        origin: actor.actionContext.uoaIdentity ? captureActorAuthorityReference(actor) : null }),
      organizeResult: null,
    } })
    await wakeFeed(tx, executorId)
    return { key: feed.key, expiresAt }
  })
  let admitted = await admit()
  while ('ok' in admitted && admitted.code === 'busy' && Date.now() < slotDeadline) {
    await delay(250)
    admitted = await admit()
  }
  if ('ok' in admitted) return { ok: false, code: admitted.code! }
  const where = { executorId, ownerId, teamId, key: admitted.key, organizeId: id }
  while (Date.now() < +admitted.expiresAt) {
    const reply = await db.executorT3SessionFeed.findFirst({ where, select: { organizeResult: true } })
    if (!reply) break
    if (reply.organizeResult) {
      const parsed = T3ThreadOrganizeResultSchema.safeParse(
        decryptExecutorCommandJson(encryption, reply.organizeResult),
      )
      if (parsed.success) {
        const consumed = await db.executorT3SessionFeed.updateMany({ where: { ...where,
          organizeResult: reply.organizeResult }, data: clearT3Organize })
        if (consumed.count) return parsed.data
      }
      break
    }
    await delay(250)
  }
  await db.executorT3SessionFeed.updateMany({ where, data: clearT3Organize })
  return { ok: false, code: 'unknown' }
}
