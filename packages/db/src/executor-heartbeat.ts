import { EXECUTOR_HEARTBEAT_INTERVAL_MS, LOCAL_MCP_REFRESH_INTERVAL_MS } from '@nessie/schemas'

/**
 * Daemons heartbeat every twenty seconds. Three missed heartbeats are the one
 * server-side boundary between an online executor and an unavailable one.
 */
export const EXECUTOR_HEARTBEAT_FRESHNESS_MS = 3 * EXECUTOR_HEARTBEAT_INTERVAL_MS

export const executorHeartbeatCutoff = (now: Date): Date =>
  new Date(now.getTime() - EXECUTOR_HEARTBEAT_FRESHNESS_MS)

/** A discovery result can wait a full sweep plus one heartbeat before its replacement arrives. */
export const executorLocalMcpObservationIsFresh = (observedAt: number | undefined, now: Date): boolean => {
  if (observedAt === undefined) return false
  const age = now.getTime() - observedAt
  return age >= 0 && age <= LOCAL_MCP_REFRESH_INTERVAL_MS + EXECUTOR_HEARTBEAT_INTERVAL_MS
}
