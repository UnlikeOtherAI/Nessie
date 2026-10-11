import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorLocalMcpReportSchema,
  type ExecutorCodingSessionSummary,
  type ExecutorLocalMcpReport,
  type ExecutorLocalMcpStatus,
} from '@nessie/schemas'

import type { ExecutorLocalMcpServer } from './mcp-servers.js'
import type { ExecutorMcpSessionManager } from './mcp-session-manager.js'

/**
 * What the daemon last observed about each MCP server its policy names.
 *
 * This is deliberately *not* computed on the heartbeat. A discovery sweep
 * takes seconds and a heartbeat must not wait for one, so the report is
 * refreshed on its own cadence and every heartbeat carries the last one, with
 * the `observedAt` that says how old it is. A reader that treats it as live is
 * reading it wrong, and the timestamp is there so it does not have to.
 */

/** How often the daemon refreshes its configured programs’ MCP catalogs. */
export const LOCAL_MCP_REFRESH_INTERVAL_MS = 120_000

export type LocalMcpReporter = {
  /** The last observed report, or undefined before the first sweep finishes. */
  current: () => ExecutorLocalMcpReport | undefined
  refresh: () => Promise<ExecutorLocalMcpReport>
  stop: () => void
}

/** The built-in coding-sessions bridge's open sessions; see `CodingSessionsDaemon.report`. */
export type CodingSessionsReport = () => Promise<ExecutorCodingSessionSummary[] | undefined>

const statusForServer = async (
  spec: ExecutorLocalMcpServer,
  sessions: ExecutorMcpSessionManager,
  codingSessions: CodingSessionsReport | undefined,
): Promise<ExecutorLocalMcpStatus> => {
  const observedAt = new Date().toISOString()
  const probe = await sessions.probe(spec.name)
  if (!probe.available) {
    return { available: false, observedAt, reason: probe.reason, server: spec.name }
  }
  const base: ExecutorLocalMcpStatus = {
    available: true,
    catalogDigest: probe.catalogDigest,
    observedAt,
    server: spec.name,
    toolCount: probe.toolCount,
    ...(probe.serverVersion === undefined ? {} : { serverVersion: probe.serverVersion }),
  }
  if (spec.name === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME && codingSessions) {
    // Titles, statuses and owners only â€” never a transcript. A bridge that
    // could not answer leaves the field absent, which reads "not asked".
    const open = await codingSessions().catch(() => undefined)
    return open === undefined ? base : { ...base, codingSessions: open }
  }
  return base
}

export const createLocalMcpReporter = (
  servers: readonly ExecutorLocalMcpServer[],
  sessions: ExecutorMcpSessionManager,
  options: {
    codingSessions?: CodingSessionsReport
    intervalMs?: number
    now?: () => number
  } = {},
): LocalMcpReporter => {
  let last: ExecutorLocalMcpReport | undefined
  let timer: NodeJS.Timeout | undefined
  let inFlight: Promise<ExecutorLocalMcpReport> | undefined

  const sweep = async (): Promise<ExecutorLocalMcpReport> => {
    // Independent programs are probed in parallel; no network discovery runs here.
    const statuses = await Promise.all(
      servers.map(async (spec) => statusForServer(spec, sessions, options.codingSessions)),
    )
    const report = ExecutorLocalMcpReportSchema.parse(statuses)
    last = report
    return report
  }

  const refresh = async (): Promise<ExecutorLocalMcpReport> => {
    // A slow sweep must not stack behind the interval timer; a second caller
    // joins the one in flight rather than starting a competing set of probes.
    inFlight ??= sweep().finally(() => {
      inFlight = undefined
    })
    return inFlight
  }

  const intervalMs = options.intervalMs ?? LOCAL_MCP_REFRESH_INTERVAL_MS
  if (servers.length > 0) {
    timer = setInterval(() => {
      void refresh().catch(() => undefined)
    }, intervalMs)
    timer.unref?.()
  }

  return {
    // An executor that names no server reports an empty array, not absence:
    // absence means a daemon too old to report at all.
    current: () => (servers.length === 0 ? [] : last),
    refresh,
    stop: () => {
      if (timer) clearInterval(timer)
      timer = undefined
    },
  }
}
