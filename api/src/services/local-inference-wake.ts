import crypto from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  LOCAL_INFERENCE_WAKE_CHANNEL, createLocalInferenceFrameRelay, parseLocalInferenceWake,
  type LocalInferenceFrameRelay, type PgListener,
} from '@nessie/runtime'
import { LOCAL_INFERENCE_SOCKET_REPLACED, type LocalInferenceServerSocketMessage } from '@nessie/schemas'
import { reconcilePersonalAutomationAttempts } from './personal-automation-reconciliation.js'

const RECONCILE_INTERVAL_MS = 60_000

/** What the hub needs from one open host socket on this replica. */
export type LocalInferenceHostConnection = {
  hostId: string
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
  const hosts = new Set<LocalInferenceHostConnection>()
  const workers = new Set<(code: number, reason: string) => void>()
  const frames = createLocalInferenceFrameRelay()
  const expected = input.workerSecret === null ? null : digest(`Bearer ${input.workerSecret}`)

  const announce = (hostId: string, resourceId: string | null, onlyAddressed = false): void => {
    for (const host of hosts) {
      const addressed = host.hostId === hostId
      // A sibling on the same physical resource hears it too, so it never
      // holds the shared slot while the addressed host waits; it does not claim.
      if (addressed || !onlyAddressed && resourceId !== null && host.resourceId() === resourceId) {
        host.push({ type: 'attempt_available', hostId, resourceId })
      }
    }
  }

  const reconcile = async (): Promise<void> => {
    const hostIds = [...new Set([...hosts].map((host) => host.hostId))]
    if (hostIds.length === 0) return
    const revoked = new Set(await reconcilePersonalAutomationAttempts(input.prisma, { hostIds }))
    for (const host of hosts) {
      for (const attemptId of host.trackedAttemptIds()) if (revoked.has(attemptId)) host.stop(attemptId, 'fenced')
    }
    const queued = await input.prisma.localInferenceAttempt.findMany({
      where: { deadlineAt: { gt: new Date() }, hostId: { in: hostIds }, state: 'queued' },
      distinct: ['hostId'], select: { hostId: true },
    })
    for (const row of queued) announce(row.hostId, null, true)
    const tracked = [...hosts].flatMap((host) => host.trackedAttemptIds())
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
      for (const host of hosts) if (host.hostId === row.host_id) host.stop(row.id, state)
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
    if (wake.event === 'queued') announce(wake.hostId, wake.resourceId)
    if (wake.event !== 'cancelled') return
    for (const host of hosts) if (host.hostId === wake.hostId) host.stop(wake.attemptId, 'cancelled')
  }, { onReconnect: reconcileQuietly })
  // A reconciliation read, never the pace of a request: it catches only a
  // notification lost while this replica's listener was down.
  const timer = setInterval(reconcileQuietly, input.reconcileIntervalMs ?? RECONCILE_INTERVAL_MS)
  timer.unref()

  return {
    frames,
    addHost(connection) {
      for (const existing of hosts) {
        // One host holds one socket: a newer connection of the same epoch replaces it here.
        if (existing.hostId === connection.hostId) existing.close(LOCAL_INFERENCE_SOCKET_REPLACED, 'Replaced.')
      }
      hosts.add(connection)
      return () => { hosts.delete(connection) }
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
      const errors: unknown[] = []
      for (const host of [...hosts]) {
        try {
          host.close(1001, 'Server restarting.')
        } catch (error) {
          errors.push(error)
        }
      }
      for (const close of [...workers]) {
        try {
          close(1001, 'Server restarting.')
        } catch (error) {
          errors.push(error)
        }
      }
      hosts.clear()
      workers.clear()
      try {
        await input.listener.close()
      } catch (error) {
        errors.push(error)
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, 'Local inference relay resources failed to close.')
      }
    },
  }
}
