/**
 * Daemons heartbeat every twenty seconds. Three missed heartbeats are the one
 * server-side boundary between an online executor and an unavailable one.
 */
export const EXECUTOR_HEARTBEAT_FRESHNESS_MS = 60_000

export const executorHeartbeatCutoff = (now: Date): Date =>
  new Date(now.getTime() - EXECUTOR_HEARTBEAT_FRESHNESS_MS)
