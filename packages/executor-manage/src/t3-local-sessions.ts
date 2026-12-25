import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Executor, Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { captureActorAuthorityReference } from '@nessie/schemas'
import { T3LocalOrganizeRequestSchema, T3LocalSnapshotSchema, t3LocalSnapshotContents, T3ThreadOrganizeResultSchema,
  type T3LocalOrganizeRequest, type T3ThreadOrganizeResult, type AuthorizedActionContext,
  type T3SessionList, type T3SessionsReport, type T3SessionsRequest } from '@nessie/schemas'
import { storedDevSettingsSchema } from './dev-machine-state.js'
import { machineScope, machineViewer, machineViewers } from './dev-machines.js'
import { defaultDevSettings, evaluateDevAdmission } from './dev-admission.js'
import { decryptExecutorCommandJson, encryptExecutorCommandJson, executorCommandDigest } from './executor-command-codec.js'
import { lockExecutorConnection, type requireDaemonExecutor } from './executor-daemon-proof.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { cancelT3OrganizeTurns, clearT3Organize, deliverT3Organize,
  type prepareT3OrganizeDelivery } from './t3-organize-queue.js'
import { physicalT3OrganizePolicy } from './t3-session/dev-thread-organize.js'

type Client = Prisma.TransactionClient
type Machine = Awaited<ReturnType<typeof requireDaemonExecutor>>

// A current authorized viewer renews demand. An old opt-in or an open daemon
// connection alone never continues collecting private titles indefinitely.
const VIEW_LEASE_MS = 60_000
const SNAPSHOT_GRACE_MS = 45_000
const leaseUntil = (now: Date) => new Date(now.getTime() + VIEW_LEASE_MS)
const wakeFeed = (db: Client, executorId: string) =>
  db.$executeRaw`SELECT nessie_executor_daemon_wake(${executorId}::uuid, 'heartbeat', false)`

export const decryptFeed = (encryption: EncryptionKeyRingInput, ciphertext: string, key: string) => {
  try {
    const payload = decryptExecutorCommandJson(encryption, ciphertext)
    return payload.key === key ? T3LocalSnapshotSchema.safeParse(payload.snapshot).data : undefined
  } catch { return undefined }
}

// Listing does not consume a slot. The owner's pause, session hours and
// session switch apply both at receipt and whenever the list is opened.
export const permitsSessions = (machine: Pick<Executor, 'devSettings' | 'devPausedAt' | 'devPausedUntil'>, now: Date) => {
  const overrides = storedDevSettingsSchema.safeParse(machine.devSettings)
  return overrides.success && evaluateDevAdmission({
    settings: { ...defaultDevSettings(), ...overrides.data }, use: 'sessions', running: 0,
    hasAccess: true, ownsWork: true, platform: null, status: 'online', ownerPausedAt: null,
    pausedAt: machine.devPausedAt, pausedUntil: machine.devPausedUntil,
  }, now).available
}

// Called under the same connection lock as a verified, epoch-bound heartbeat.
// A transient omission keeps the last list briefly within the same opt-in.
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
  const delivery = await deliverT3Organize(tx, machine, feed, report, Boolean(allowed), now, encryption, prepared)
  const organize = delivery && 'command' in delivery ? delivery.command : undefined
  const request = (digest?: string): T3SessionsRequest => ({
    key: feed.key, ...(digest ? { digest } : {}), ...(organize ? { organize } : {}),
  })
  // The receipt's row was projected atomically. A snapshot taken before the
  // command on an older daemon cannot overwrite it on this heartbeat.
  if (delivery && 'receipt' in delivery) return allowed ? request(delivery.digest ?? undefined) : undefined
  if (machine.t3ConnectObservedAt && observedAt <= machine.t3ConnectObservedAt) {
    return allowed ? request(feed.digest ?? undefined) : undefined
  }
  if (allowed && encryption && report?.key === feed.key) {
    if (report.digest === feed.digest) {
      if (!feed.snapshotRefreshedAt || +feed.snapshotRefreshedAt < +now - SNAPSHOT_GRACE_MS / 2) {
        await tx.executorT3SessionFeed.update({ where, data: { snapshotRefreshedAt: now } })
      }
      return request(report.digest)
    }
    if (report.snapshot && (executorCommandDigest(t3LocalSnapshotContents(report.snapshot)) === report.digest
      || executorCommandDigest(report.snapshot) === report.digest)) {
      if (feed.ciphertext && report.snapshot.observedAt) {
        const current = decryptFeed(encryption, feed.ciphertext, feed.key)
        if (current?.observedAt && Date.parse(current.observedAt) > Date.parse(report.snapshot.observedAt)) {
          return request(feed.digest ?? undefined)
        }
      }
      const ciphertext = encryptExecutorCommandJson(encryption, { key: feed.key, snapshot: report.snapshot })
      await tx.executorT3SessionFeed.update({ where,
        data: { digest: report.digest, ciphertext, snapshotRefreshedAt: now, snapshotSequence: { increment: 1 } } })
      return request(report.digest)
    }
  }
  if (!allowed && feed.ciphertext) {
    await tx.executorT3SessionFeed.update({ where,
      data: { digest: null, ciphertext: null, snapshotRefreshedAt: null } })
  }
  if (allowed && !report) return request(feed.digest ?? undefined)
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
      const disabled = { ...scope, requestedUntil: null, digest: null, ciphertext: null, snapshotRefreshedAt: null }
      await cancelT3OrganizeTurns(tx, executorId)
      await tx.executorT3LocalBridgeExchange.deleteMany({ where: { executorId } })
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
      { t3SessionsServiceOnly: false },
    ] }) },
    include: { t3SessionFeed: true }, orderBy: [{ label: 'asc' }, { id: 'asc' }], take: 200 })
  const viewers = await machineViewers(db, actor, machines)
  const owned = machines.filter(machine => viewers.get(machine.id)?.owns)
  const lists = await Promise.all(owned.map(async machine => {
    let feed = machine.t3SessionFeed
    const available = executorTakesWork(machine, now) && permitsSessions(machine, now)
    const serviceOnly = machine.t3SessionsServiceOnly
    const observedAt = machine.t3ConnectObservedAt ?? machine.lastSeenAt
    const onlineFresh = Boolean(observedAt && observedAt >= executorHeartbeatCutoff(now))
    if (!feed && onlineFresh && available && !serviceOnly) {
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
      const refreshed = feed.snapshotRefreshedAt ?? observedAt
      if (feed.ciphertext && feed.requestedUntil && feed.requestedUntil > now && observedAt
        && observedAt >= executorHeartbeatCutoff(now) && refreshed
        && +refreshed >= +now - SNAPSHOT_GRACE_MS) {
        snapshot = decryptFeed(encryption, feed.ciphertext, feed.key) ?? null
        if (!snapshot) {
          const withdrawn = await db.executorT3SessionFeed.updateMany({
            where: { executorId: machine.id, key: feed.key, ciphertext: feed.ciphertext },
            data: { digest: null, ciphertext: null },
          })
          if (withdrawn.count) await wakeFeed(db, machine.id)
        }
      }
    }
    const sequence = snapshot ? feed?.snapshotSequence : undefined
    return { executorId: machine.id, label: machine.label, enabled, available, serviceOnly, snapshot,
      ...(snapshot && feed?.digest ? { snapshotRevision: feed.digest } : {}),
      ...(sequence === undefined ? {} : { snapshotSequence: sequence.toString() }) }
  }))
  return lists
}

export async function refreshT3OrganizeList(db: PrismaClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, original: T3SessionList, threadId: string) {
  const { teamId } = actor.tenant
  if (!teamId || actor.actor.actorType !== 'user') return undefined
  if (!original.enabled || !original.available || original.snapshot?.rows.some(row => row.id === threadId)) {
    return original
  }
  await db.executorT3SessionFeed.updateMany({ where: { executorId: original.executorId,
    ownerId: actor.actor.actorId, teamId, requestedUntil: { not: null } }, data: { digest: null } })
  await wakeFeed(db, original.executorId)
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    await delay(150)
    const [list] = await readT3SessionLists(db, encryption, actor, original.executorId)
    if (!list?.enabled || !list.available) return list
    if (list.snapshot && list.snapshotSequence !== original.snapshotSequence) return list
  }
  // A missed refresh supplies no evidence that the thread was removed.
  return { ...original, snapshot: null }
}

const QUEUE_LIMIT = 5
const QUEUE_WAIT_MS = 48_000
const activeSlot = (feed: { organizeId: string | null; organizeExpiresAt: Date | null } | null, now: Date) =>
  Boolean(feed?.organizeId && feed.organizeExpiresAt && feed.organizeExpiresAt > now)

export async function organizeT3SessionOnComputer(db: PrismaClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, executorId: string, threadId: string, input: T3LocalOrganizeRequest['input'],
): Promise<T3ThreadOrganizeResult> {
  const { teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) return { ok: false, code: 'gone' }
  const ownerId = actor.actor.actorId
  const id = randomUUID()
  const deadline = new Date(Date.now() + QUEUE_WAIT_MS)
  const queued = await db.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    const now = new Date()
    const machine = await tx.executor.findFirst({ where: { ...await privateComputers(tx, actor), id: executorId },
      include: { t3SessionFeed: true } })
    if (!machine || !(await machineViewer(tx, actor, machine))?.owns) return 'gone' as const
    if (!executorTakesWork(machine, now) || !permitsSessions(machine, now)) return 'not_sent' as const
    const feed = machine.t3SessionFeed
    if (!feed || feed.teamId !== teamId || feed.ownerId !== ownerId || !feed.requestedUntil
      || feed.requestedUntil <= now) return 'not_sent' as const
    await tx.executorT3OrganizeTurn.deleteMany({ where: { executorId, expiresAt: { lte: now } } })
    const waiting = await tx.executorT3OrganizeTurn.count({ where: { executorId, cancelled: false } })
    if (waiting >= QUEUE_LIMIT) return 'busy' as const
    return tx.executorT3OrganizeTurn.create({ data: { id, executorId, feedKey: feed.key, expiresAt: deadline } })
  })
  if (typeof queued === 'string') return { ok: false, code: queued }
  const where = { executorId, ownerId, teamId, key: queued.feedKey, organizeId: id }
  const admit = () => db.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    const now = new Date()
    const feed = await tx.executorT3SessionFeed.findUnique({ where: { executorId } })
    if (activeSlot(feed, now)) return false
    const head = await tx.executorT3OrganizeTurn.findFirst({ where: { executorId, cancelled: false,
      expiresAt: { gt: now } }, orderBy: { position: 'asc' } })
    if (head?.id !== id || !feed || feed.key !== queued.feedKey || !feed.requestedUntil
      || feed.requestedUntil <= now) return false
    const machine = await tx.executor.findFirst({ where: { ...await privateComputers(tx, actor), id: executorId } })
    if (!machine || !(await machineViewer(tx, actor, machine))?.owns) return 'gone' as const
    if (!executorTakesWork(machine, now) || !permitsSessions(machine, now)) return 'not_sent' as const
    if (!feed.ciphertext) { await wakeFeed(tx, executorId); return false }
    const snapshot = decryptFeed(encryption, feed.ciphertext, feed.key)
    if (!snapshot) return 'not_sent' as const
    if (!snapshot.rows.some(row => row.id === threadId)) return 'gone' as const
    if (!snapshot.supportsOrganize) return 'organize_unsupported' as const
    const { links } = await physicalT3OrganizePolicy(tx, { executorId, threadId,
      environmentId: snapshot.environmentId, connectHost: machine.t3ConnectHost }, { lock: true })
    if (links.length) return 'denied' as const
    const expiresAt = new Date(Math.min(+deadline, +now + 25_000))
    const command = T3LocalOrganizeRequestSchema.parse({
      id, environmentId: snapshot.environmentId, threadId, input, expiresAt: expiresAt.toISOString(),
    })
    await tx.executorT3SessionFeed.update({ where: { executorId }, data: {
      organizeId: id, organizeExpiresAt: expiresAt, organizeRequest: encryptExecutorCommandJson(encryption, { command,
        origin: actor.actionContext.uoaIdentity ? captureActorAuthorityReference(actor) : null }),
      organizeResult: null,
    } })
    await wakeFeed(tx, executorId)
    return expiresAt
  })
  try {
    let admitted: Date | false = false
    while (Date.now() < +(admitted || deadline)) {
      const turn = await db.executorT3OrganizeTurn.findUnique({ where: { id } })
      if (!turn || turn.cancelled) return { ok: false, code: turn?.sentAt ? 'unknown' : 'not_sent' }
      if (admitted) {
        const reply = await db.executorT3SessionFeed.findFirst({ where, select: { organizeResult: true } })
        if (!reply) return { ok: false, code: turn.sentAt ? 'unknown' : 'not_sent' }
        if (reply.organizeResult) {
          return T3ThreadOrganizeResultSchema.parse(decryptExecutorCommandJson(encryption, reply.organizeResult))
        }
      } else {
        const now = new Date()
        const [feed, head] = await Promise.all([
          db.executorT3SessionFeed.findUnique({ where: { executorId },
            select: { key: true, requestedUntil: true, organizeId: true, organizeExpiresAt: true } }),
          db.executorT3OrganizeTurn.findFirst({ where: { executorId, cancelled: false,
            expiresAt: { gt: now } }, orderBy: { position: 'asc' }, select: { id: true } }),
        ])
        if (!feed?.requestedUntil || feed.key !== queued.feedKey || feed.requestedUntil <= now) {
          return { ok: false, code: 'not_sent' }
        }
        // Idle waiters neither decrypt the catalog nor contend for the connection or ticket locks.
        if (head?.id === id && !activeSlot(feed, now)) {
          const next = await admit()
          if (typeof next === 'string') return { ok: false, code: next }
          admitted = next
        }
      }
      await delay(125)
    }
    const turn = await db.executorT3OrganizeTurn.findUnique({ where: { id }, select: { sentAt: true } })
    return { ok: false, code: turn?.sentAt ? 'unknown' : 'not_sent' }
  } finally {
    await db.$transaction(async tx => {
      await lockExecutorConnection(tx, executorId)
      await tx.executorT3SessionFeed.updateMany({ where, data: clearT3Organize })
      await tx.executorT3OrganizeTurn.deleteMany({ where: { id } })
    })
  }
}
