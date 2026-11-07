import type { PgListener } from '@nessie/runtime'
import { ExecutorDaemonWakeTopicSchema, type ExecutorDaemonWakeTopic } from '@nessie/schemas'
import { z } from 'zod'

/**
 * The channel the doorbell triggers notify (`nessie_executor_daemon_wake()` in
 * `20261107000000_executor_live_sessions`). Every replica listens on it, so a
 * fact written anywhere — the API, the worker — reaches whichever replica
 * holds that executor's socket, at commit.
 */
export const EXECUTOR_DAEMON_WAKE_CHANNEL = 'nessie_executor_daemon_wake'

export const ALL_EXECUTOR_DAEMON_WAKE_TOPICS: readonly ExecutorDaemonWakeTopic[] =
  ExecutorDaemonWakeTopicSchema.options

const WakeSchema = z.object({
  executorId: z.string().uuid(),
  topics: z.array(ExecutorDaemonWakeTopicSchema).min(1).max(3),
  /** A viewer opening or keeping open a session page: coalesced to one a second per socket. */
  viewer: z.boolean(),
}).strict()
export type ExecutorDaemonWake = z.infer<typeof WakeSchema>

/** Null for anything this build does not recognise: a newer trigger's payload is ignored, never thrown on. */
export const parseExecutorDaemonWake = (payload: string): ExecutorDaemonWake | null => {
  try {
    const parsed = WakeSchema.safeParse(JSON.parse(payload))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** One open, admitted daemon socket on this replica. */
export type ExecutorDaemonSocketConnection = {
  executorId: string
  connectionEpoch: bigint
  wake: (topics: readonly ExecutorDaemonWakeTopic[], viewer: boolean) => void
  close: (code: number, reason: string) => void
}

export type ExecutorDaemonWakeHub = {
  /** Registers an admitted socket; an older socket of the same executor here is replaced. */
  add: (connection: ExecutorDaemonSocketConnection) => () => void
  /** Closes every socket this replica holds and stops listening. The listener itself is the caller's. */
  close: () => void
}

/** Close code for a socket a newer one of the same executor replaced on this replica. */
export const EXECUTOR_DAEMON_SOCKET_REPLACED = 4409

/**
 * The per-replica half of the doorbell: which daemon sockets this process
 * holds. Created once by the composition root and passed through `RouteDeps`;
 * the registry is the only state, and it is this process's own sockets.
 * Nothing durable lives here — a lost notification costs one poll interval,
 * and a listener reconnect wakes every socket for every topic so nothing
 * waits that long.
 */
export const createExecutorDaemonWakeHub = (input: { listener: PgListener }): ExecutorDaemonWakeHub => {
  const sockets = new Set<ExecutorDaemonSocketConnection>()
  const unsubscribe = input.listener.subscribe(EXECUTOR_DAEMON_WAKE_CHANNEL, (payload) => {
    const wake = parseExecutorDaemonWake(payload)
    if (!wake) return
    for (const socket of sockets) {
      if (socket.executorId === wake.executorId) socket.wake(wake.topics, wake.viewer)
    }
  }, {
    // A notification sent while the listener was down never arrived.
    onReconnect: () => { for (const socket of sockets) socket.wake(ALL_EXECUTOR_DAEMON_WAKE_TOPICS, false) },
  })

  return {
    add(connection) {
      for (const existing of [...sockets]) {
        if (existing.executorId === connection.executorId) {
          sockets.delete(existing)
          existing.close(EXECUTOR_DAEMON_SOCKET_REPLACED, 'Replaced.')
        }
      }
      sockets.add(connection)
      return () => { sockets.delete(connection) }
    },
    close() {
      unsubscribe()
      for (const socket of [...sockets]) socket.close(1001, 'Server restarting.')
      sockets.clear()
    },
  }
}
