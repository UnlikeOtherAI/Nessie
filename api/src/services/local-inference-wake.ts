import crypto from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  LOCAL_INFERENCE_WAKE_CHANNEL, createLocalInferenceFrameRelay, parseLocalInferenceWake,
  type LocalInferenceFrameRelay, type PgListener,
} from '@nessie/runtime'
import {
  LOCAL_INFERENCE_SOCKET_REFUSED,
  LOCAL_INFERENCE_SOCKET_REPLACED,
  type LocalInferenceServerSocketMessage,
} from '@nessie/schemas'
import { classifyLocalInferenceHostSocket } from './local-inference-daemon-auth.js'
import { reconcilePersonalAutomationAttempts } from './personal-automation-reconciliation.js'

const RECONCILE_INTERVAL_MS = 60_000

/** What the hub needs from one open host socket on this replica. */
export type LocalInferenceHostConnection = {
  connectionEpoch?: number
  hostId: string
  organizationId: string
  resourceId: () => string | null
  push: (message: LocalInferenceServerSocketMessage) => void
  /** The run behind a tracked attempt was cancelled or fenced: stop relaying and tell the host. */
  stop: (attemptId: string, state: 'cancelled' | 'expired' | 'fenced') => void
  trackedAttemptIds: () => string[]
  close: (code: number, reason: string) => void
}

export type LocalInferenceRelayHub = {
  /** This replica's frame watch table; the embedded local-mode worker watches it directly. */
  frames: LocalInferenceFrameRelay
  addHost: (connection: LocalInferenceHostConnection) => () => void
  addWorker: (close: (code: number, reason: string) => void) => () => void
  /** Constant-time check of the worker channel's bearer secret; false when none is configured. */
  authorizesWorker: (authorization: string | undefined) => boolean
  reconcile: () => Promise<void>
  /** Closes every socket this replica holds, then the listener it was given. */
  close: () => Promise<void>
}

const digest = (value: string): Buffer => crypto.createHash('sha256').update(value).digest()

type TrackedRow = { id: string; host_id: string; state: string; deadline_at: Date; run_status: string
  cancel_requested_at: Date | null }

/**
 * The per-replica half of the local-inference transport: which host sockets
 * and worker channels this process holds, and the durable signals it reacts
 * to. Created once by the composition root and passed through `RouteDeps`;
 * nothing here is module state, and every replica runs its own.
 */
export const createLocalInferenceRelayHub = (input: {
  listener: PgListener
  prisma: PrismaClient
  reconcileIntervalMs?: number
  workerSecret: string | null
}): LocalInferenceRelayHub => {
  const hostsById = new Map<string, LocalInferenceHostConnection>()
  const drainingHostIds = new Set<string>()
  const workers = new Set<(code: number, reason: string) => void>()
  const frames = createLocalInferenceFrameRelay()
  const expected = input.workerSecret === null ? null : digest(`Bearer ${input.workerSecret}`)

  const announce = async (hostId: string, resourceId: string | null, onlyAddressed = false): Promise<void> => {
    const target = hostsById.get(hostId)
    if (target && !drainingHostIds.has(hostId)) target.push({ type: 'attempt_available', hostId, resourceId })
    if (onlyAddressed || resourceId === null) return
    const siblings: LocalInferenceHostConnection[] = []
    for (const host of hostsById.values()) {
      if (host.hostId !== hostId && !drainingHostIds.has(host.hostId) && host.resourceId() === resourceId) {
        siblings.push(host)
      }
    }
    if (siblings.length === 0) return
    const organizationId = target?.organizationId
      ?? (await input.prisma.localInferenceHost.findUnique({ where: { id: hostId },
        select: { organizationId: true } }))?.organizationId
    if (!organizationId) return
    for (const sibling of siblings) {
      // Shared physical scheduling never reveals another organisation's host.
      if (sibling.organizationId === organizationId) {
        sibling.push({ type: 'attempt_available', hostId, resourceId })
      }
    }
  }

  const reconcile = async (): Promise<void> => {
    const hostIds = [...hostsById.keys()]
    if (hostIds.length === 0) return
    if (typeof input.prisma.localInferenceHost?.findMany === 'function') {
      const hostRows = await input.prisma.localInferenceHost.findMany({
        where: { id: { in: hostIds } },
        select: { id: true, revokedAt: true, connectionEpoch: true, role: true, cliWithdrawnAt: true },
      })
      const liveHosts = new Map(hostRows.map((row) => [row.id, row]))
      for (const [hostId, connection] of [...hostsById.entries()]) {
        const status = classifyLocalInferenceHostSocket(liveHosts.get(hostId), connection.connectionEpoch)
        if (status === 'closed') {
          hostsById.delete(hostId)
          drainingHostIds.delete(hostId)
          connection.close(LOCAL_INFERENCE_SOCKET_REFUSED, 'Local host revoked.')
        } else if (status === 'withdrawn_draining') {
          drainingHostIds.add(hostId)
        } else {
          drainingHostIds.delete(hostId)
        }
      }
    }
    const remainingHostIds = [...hostsById.keys()]
    if (remainingHostIds.length === 0) return
    const revoked = new Set(await reconcilePersonalAutomationAttempts(input.prisma, { hostIds: remainingHostIds }))
    for (const host of hostsById.values()) {
      for (const attemptId of host.trackedAttemptIds()) if (revoked.has(attemptId)) host.stop(attemptId, 'fenced')
    }
    const schedulableHostIds = remainingHostIds.filter((hostId) => !drainingHostIds.has(hostId))
    if (schedulableHostIds.length > 0) {
      const queued = await input.prisma.localInferenceAttempt.findMany({
        where: { deadlineAt: { gt: new Date() }, hostId: { in: schedulableHostIds }, state: 'queued' },
        distinct: ['hostId'], select: { hostId: true },
      })
      for (const row of queued) await announce(row.hostId, null, true)
    }
    const tracked = [...hostsById.values()].flatMap((host) => host.trackedAttemptIds())
    if (tracked.length === 0) return
    const rows = await input.prisma.$queryRaw<TrackedRow[]>`
      SELECT a.id, a.host_id, a.state::text AS state, a.deadline_at, r.status::text AS run_status,
        r.cancel_requested_at
      FROM local_inference_attempts a JOIN runs r ON r.id = a.run_id
      WHERE a.id = ANY(${tracked}::uuid[])`
    const now = Date.now()
    for (const row of rows) {
      const state = row.state === 'cancelled' || row.cancel_requested_at || row.run_status === 'cancelled'
        ? 'cancelled' as const
        : row.state === 'expired' || row.deadline_at.getTime() <= now ? 'expired' as const
          : !['leased', 'accepted'].includes(row.state) || row.run_status !== 'running' ? 'fenced' as const : null
      if (!state) continue
      hostsById.get(row.host_id)?.stop(row.id, state)
    }
  }

  const reconcileQuietly = (): void => {
    void reconcile().catch((error: unknown) => {
      console.error('[local-inference] reconcile failed:', error instanceof Error ? error.message : String(error))
    })
  }

  const unsubscribe = input.listener.subscribe(LOCAL_INFERENCE_WAKE_CHANNEL, (payload) => {
    const wake = parseLocalInferenceWake(payload)
    if (!wake) return
    if (wake.event === 'host_revoked') {
      const target = hostsById.get(wake.hostId)
      if (target) {
        hostsById.delete(wake.hostId)
        drainingHostIds.delete(wake.hostId)
        target.close(LOCAL_INFERENCE_SOCKET_REFUSED, 'Local host revoked.')
      }
      return
    }
    if (wake.event === 'queued') void announce(wake.hostId, wake.resourceId).catch(() => undefined)
    if (wake.event !== 'cancelled') return
    hostsById.get(wake.hostId)?.stop(wake.attemptId, 'cancelled')
  }, { onReconnect: reconcileQuietly })
  // A reconciliation read, never the pace of a request: it catches only a
  // notification lost while this replica's listener was down.
  const timer = setInterval(reconcileQuietly, input.reconcileIntervalMs ?? RECONCILE_INTERVAL_MS)
  timer.unref()

  return {
    frames,
    addHost(connection) {
      const existing = hostsById.get(connection.hostId)
      if (existing) {
        // One host holds one socket: a newer connection of the same epoch replaces it here.
        hostsById.delete(connection.hostId)
        drainingHostIds.delete(connection.hostId)
        existing.close(LOCAL_INFERENCE_SOCKET_REPLACED, 'Replaced.')
      }
      hostsById.set(connection.hostId, connection)
      drainingHostIds.delete(connection.hostId)
      return () => {
        if (hostsById.get(connection.hostId) === connection) {
          hostsById.delete(connection.hostId)
          drainingHostIds.delete(connection.hostId)
        }
      }
    },
    addWorker(close) {
      workers.add(close)
      return () => { workers.delete(close) }
    },
    authorizesWorker(authorization) {
      if (expected === null || typeof authorization !== 'string') return false
      return crypto.timingSafeEqual(digest(authorization), expected)
    },
    reconcile,
    async close() {
      clearInterval(timer)
      unsubscribe()
      for (const host of [...hostsById.values()]) host.close(1001, 'Server restarting.')
      for (const close of [...workers]) close(1001, 'Server restarting.')
      hostsById.clear()
      drainingHostIds.clear()
      workers.clear()
      await input.listener.close()
    },
  }
}
