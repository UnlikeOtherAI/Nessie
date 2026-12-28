import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { gunzip } from 'node:zlib'
import type { DevThreadLink, Executor, Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  T3LocalBridgeReplySchema,
  T3LocalBridgeRequestSchema,
  type AuthorizedActionContext,
  type T3LocalBridgeOperation,
  type T3LocalBridgeReply,
  type T3LocalBridgeReport,
  type T3LocalBridgeRequest,
} from '@nessie/schemas'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { lockExecutorConnection } from './executor-daemon-proof.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { decryptFeed, permitsSessions } from './t3-local-sessions.js'
import { matchPhysicalT3Links, readPhysicalT3Links } from './t3-session/dev-thread-organize.js'
import { machineScope, machineViewer } from './dev-machines.js'

const decompress = promisify(gunzip)
const MAX_ACTIVE_EXCHANGES = 24
const REQUEST_TTL_MS = 25_000
const WAIT_TIMEOUT_MS = 22_000
// A bounded read can spend 30 seconds on the computer, after the request
// heartbeat and local authorization, and needs another heartbeat to reply.
const SNAPSHOT_REQUEST_TTL_MS = 50_000
const SNAPSHOT_WAIT_TIMEOUT_MS = 45_000
const POLL_INTERVALS_MS = [20, 30, 50, 80] as const
const MAX_DECOMPRESSED_BYTES = 12 * 1024 * 1024

type Db = Prisma.TransactionClient

export type T3LocalBridgeCallResult<T = unknown> =
  | { ok: true; status: number; data: T; environmentId: string; canControl: boolean }
  | { ok: false; status: number; code: string; error: string }

export function isT3LocalBridgeReady(
  machine: Pick<
    Executor,
    | 'scopeKind'
    | 'pairingOwnerUserId'
    | 'removedAt'
    | 'status'
    | 'lastSeenAt'
    | 'ownerPausedAt'
    | 't3SessionsServiceOnly'
    | 't3LocalBridgeObservedAt'
    | 't3LocalBridgeEnvironmentId'
  >,
  userId: string,
  now: Date,
): string | null {
  if (
    machine.scopeKind !== 'private'
    || machine.pairingOwnerUserId !== userId
    || machine.t3SessionsServiceOnly
    || !executorTakesWork(machine, now)
    || !machine.t3LocalBridgeObservedAt
    || machine.t3LocalBridgeObservedAt < executorHeartbeatCutoff(now)
    || !machine.t3LocalBridgeEnvironmentId
  ) {
    return null
  }
  return machine.t3LocalBridgeEnvironmentId
}

async function eligibleBridgeTarget(
  db: Db,
  actor: AuthorizedActionContext,
  executorId: string,
  now: Date,
) {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return null
  const machine = await db.executor.findFirst({
    where: {
      ...await machineScope(db, actor),
      id: executorId,
      pairingOwnerUserId: actor.actor.actorId,
      scopeKind: 'private',
      t3SessionFeed: { is: {
        teamId: actor.tenant.teamId, ownerId: actor.actor.actorId, requestedUntil: { gt: now },
      } },
      status: { notIn: ['pending_pairing', 'revoked'] },
    },
    include: { t3SessionFeed: true },
  })
  if (!machine || !permitsSessions(machine, now) || !(await machineViewer(db, actor, machine))?.owns) return null
  const environmentId = isT3LocalBridgeReady(machine, actor.actor.actorId, now)
  if (!environmentId || !machine.t3SessionFeed?.ciphertext) return null
  return { feed: machine.t3SessionFeed, epoch: machine.activeConnectionEpoch, environmentId,
    connectHost: machine.t3ConnectHost }
}

export async function readT3LocalBridgeStatus(
  db: Db,
  actor: AuthorizedActionContext,
  executorId: string,
  now = new Date(),
): Promise<{ ready: boolean; environmentId: string | null }> {
  const target = await eligibleBridgeTarget(db, actor, executorId, now)
  return target
    ? { ready: true, environmentId: target.environmentId }
    : { ready: false, environmentId: null }
}

export async function exchangeT3LocalBridge(
  tx: Db,
  executorId: string,
  epoch: bigint,
  report: T3LocalBridgeReport,
  encryption: EncryptionKeyRingInput,
  now: Date,
): Promise<T3LocalBridgeRequest[]> {
  const where = { executorId, epoch, expiresAt: { gt: now } }
  if (report.reply) {
    const ciphertext = encryptExecutorCommandJson(encryption, report.reply)
    await tx.executorT3LocalBridgeExchange.updateMany({
      where: { ...where, id: report.reply.id, delivered: true, responseCiphertext: null },
      data: { responseCiphertext: ciphertext },
    })
  }
  if (!report.ready || !report.environmentId) return []
  const pending = await tx.executorT3LocalBridgeExchange.findMany({
    where: { ...where, delivered: false },
    orderBy: { expiresAt: 'asc' },
    take: 8,
    select: { id: true, requestCiphertext: true },
  })
  if (!pending.length) return []
  await tx.executorT3LocalBridgeExchange.updateMany({
    where: { id: { in: pending.map(row => row.id) } },
    data: { delivered: true },
  })
  const requests: T3LocalBridgeRequest[] = []
  for (const row of pending) {
    try {
      const parsed = T3LocalBridgeRequestSchema.safeParse(decryptExecutorCommandJson(encryption, row.requestCiphertext))
      if (parsed.success && parsed.data.id === row.id && parsed.data.environmentId === report.environmentId) {
        requests.push(parsed.data)
      }
    } catch { /* ignore undecryptable expired/stale row */ }
  }
  return requests
}

export async function handleT3LocalBridgeHeartbeat(
  tx: Db,
  executor: { id: string; activeConnectionEpoch: bigint; t3LocalBridgeObservedAt: Date | null },
  report: T3LocalBridgeReport | undefined,
  allowed: boolean,
  observedAt: Date,
  encryption: EncryptionKeyRingInput | undefined,
  now: Date,
): Promise<{
  requests: T3LocalBridgeRequest[]
  update: { t3LocalBridgeObservedAt?: Date; t3LocalBridgeEnvironmentId?: string | null }
}> {
  const newer = !executor.t3LocalBridgeObservedAt || observedAt > executor.t3LocalBridgeObservedAt
  const active = allowed && newer && encryption ? report : undefined
  const requests = active && encryption
    ? await exchangeT3LocalBridge(tx, executor.id, executor.activeConnectionEpoch, active, encryption, now)
    : []
  const update = newer && (active || executor.t3LocalBridgeObservedAt)
    ? {
        t3LocalBridgeObservedAt: observedAt,
        t3LocalBridgeEnvironmentId: active?.ready && active.environmentId ? active.environmentId : null,
      }
    : {}
  return { requests, update }
}

async function decodeBridgeReply<T>(
  reply: T3LocalBridgeReply,
  environmentId: string,
  canControl: boolean,
): Promise<T3LocalBridgeCallResult<T>> {
  if (!reply.ok) {
    return reply
  }
  const inflated = await decompress(Buffer.from(reply.payloadGzip, 'base64url'), {
    maxOutputLength: MAX_DECOMPRESSED_BYTES,
  })
  const parsed = JSON.parse(inflated.toString('utf8')) as T
  return { ok: true, status: reply.status ?? 200, data: parsed, environmentId, canControl }
}

/**
 * Executes a local T3 Code operation through the pairing owner's paired Nessie Computer.
 * No separate Dev environment OAuth link or extra permission is required as long as the
 * actor owns the online private computer in the selected team.
 */
export async function callT3LocalBridge<T = unknown>(
  db: PrismaClient,
  encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext,
  executorId: string,
  canRead: (tx: Db, link: DevThreadLink) => Promise<boolean>,
  operation: T3LocalBridgeOperation,
): Promise<T3LocalBridgeCallResult<T>> {
  const id = randomUUID()
  const nowMs = Date.now()
  const snapshot = operation.kind === 'bounded_snapshot'
  const expiresAt = new Date(nowMs + (snapshot ? SNAPSHOT_REQUEST_TTL_MS : REQUEST_TTL_MS))
  const threadId = operation.kind === 'dispatch' ? operation.command.threadId : operation.threadId
  const access = async (tx: Db, target: NonNullable<Awaited<ReturnType<typeof eligibleBridgeTarget>>>) => {
    const snapshot = target.feed.ciphertext && decryptFeed(encryption, target.feed.ciphertext, target.feed.key)
    if (!snapshot || snapshot.environmentId !== target.environmentId
      || !snapshot.rows.some(row => row.id === threadId)) return false
    const records = await readPhysicalT3Links(tx, [threadId])
    const links = matchPhysicalT3Links(records, {
      executorId, threadId, environmentId: target.environmentId, connectHost: target.connectHost,
    })
    for (const link of links) {
      if (link.organizationId !== actor.tenant.organizationId || link.teamId !== actor.tenant.teamId
        || !await canRead(tx, link)) return false
    }
    // Coordinated writers accept steering through their ticket, including
    // when the owner can also see the physical session on their computer.
    const writers = new Set(records.filter(record => record.workId).map(record => record.link.id))
    return { canControl: !links.some(link => link.fencedAt || writers.has(link.id)) }
  }
  const admitted = await db.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    const now = new Date()
    const target = await eligibleBridgeTarget(tx, actor, executorId, now)
    if (!target?.feed.ciphertext) return null
    const permission = await access(tx, target)
    if (!permission) return 'missing' as const
    if (!permission.canControl && (operation.kind === 'dispatch' || operation.kind === 'force_stop')) {
      return 'managed' as const
    }
    const requestPayload = T3LocalBridgeRequestSchema.parse({
      id, environmentId: target.environmentId, expiresAt: expiresAt.getTime(), operation,
    })
    await tx.executorT3LocalBridgeExchange.deleteMany({ where: { expiresAt: { lte: now } } })
    if (await tx.executorT3LocalBridgeExchange.count({ where: { executorId } }) >= MAX_ACTIVE_EXCHANGES) {
      return 'busy' as const
    }
    const requestCiphertext = encryptExecutorCommandJson(encryption, requestPayload)
    await tx.executorT3LocalBridgeExchange.create({
      data: {
        id,
        executorId,
        epoch: target.epoch,
        expiresAt,
        requestCiphertext,
      },
    })
    await tx.$executeRaw`SELECT nessie_executor_daemon_wake(${executorId}::uuid, 'heartbeat', false)`
    return target
  })
  if (!admitted) {
    return {
      ok: false,
      status: 503,
      code: 'bridge_unavailable',
      error: 'Local T3 bridge is not connected on this computer.',
    }
  }
  if (admitted === 'missing') {
    return { ok: false, status: 404, code: 'not_found', error: 'This session is unavailable.' }
  }
  if (admitted === 'managed') {
    return { ok: false, status: 409, code: 'session_read_only', error: 'Use the ticket to continue this session.' }
  }
  if (admitted === 'busy') {
    return {
      ok: false,
      status: 429,
      code: 'bridge_busy',
      error: 'Too many simultaneous T3 requests on this computer.',
    }
  }
  try {
    const deadline = Math.min(expiresAt.getTime(),
      Date.now() + (snapshot ? SNAPSHOT_WAIT_TIMEOUT_MS : WAIT_TIMEOUT_MS))
    let pollAttempt = 0
    while (Date.now() < deadline) {
      await delay(POLL_INTERVALS_MS[Math.min(pollAttempt++, POLL_INTERVALS_MS.length - 1)]!)
      const row = await db.executorT3LocalBridgeExchange.findUnique({
        where: { id },
        select: { responseCiphertext: true },
      })
      if (!row) break
      if (row.responseCiphertext) {
        const check = await eligibleBridgeTarget(db, actor, executorId, new Date())
        const permission = check && check.epoch === admitted.epoch && check.feed.key === admitted.feed.key
          && check.environmentId === admitted.environmentId && await access(db, check)
        if (!permission) {
          return {
            ok: false,
            status: 503,
            code: 'bridge_disconnected',
            error: 'Computer connection changed while answering.',
          }
        }
        try {
          const payload = decryptExecutorCommandJson(encryption, row.responseCiphertext)
          const reply = T3LocalBridgeReplySchema.parse(payload)
          if (reply.id === id) return await decodeBridgeReply<T>(reply, admitted.environmentId, permission.canControl)
        } catch { /* Do not expose transport or decryption errors. */ }
        return { ok: false, status: 502, code: 'invalid_reply', error: 'T3 Code returned an invalid reply.' }
      }
    }
    return {
      ok: false,
      status: 504,
      code: 'bridge_timeout',
      error: 'Timed out waiting for T3 Code on this computer.',
    }
  } finally {
    await db.executorT3LocalBridgeExchange.deleteMany({ where: { id, executorId } })
  }
}
