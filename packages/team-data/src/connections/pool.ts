import type { Client } from 'pg'

import { teamDatabaseRefusal } from '../errors.js'

/** A released connection is kept this long, keyed by team, so a person editing cells does not reconnect per edit. */
export const TEAM_CONNECTION_IDLE_MS = 30_000
/** A request past the process's cap waits this long, then answers `busy`. */
export const TEAM_CONNECTION_WAIT_MS = 10_000

export type PooledTeamConnection = {
  readonly teamId: string
  /** The placement it was opened through; a different key for the same team closes it. */
  readonly key: string
  readonly client: Client
  /** Whether this connection has checked the database's format since it opened. */
  formatChecked: boolean
  broken: boolean
  idleTimer: NodeJS.Timeout | null
}

export type TeamConnectionTarget = { teamId: string; key: string; open: () => Promise<Client> }

type Waiter = {
  target: TeamConnectionTarget
  resolve: (connection: PooledTeamConnection) => void
  reject: (error: unknown) => void
  timer: NodeJS.Timeout
}

export type TeamConnectionPool = ReturnType<typeof createTeamConnectionPool>

/**
 * At most `max` open connections across every team, because a connection
 * belongs to one database and teams cannot share a pool. Idle connections are
 * the first to close when another team needs the slot. Process-local and
 * never an authority: it only saves reconnecting.
 */
export const createTeamConnectionPool = (options: { max: number; idleMs?: number; waitMs?: number }) => {
  const idleMs = options.idleMs ?? TEAM_CONNECTION_IDLE_MS
  const waitMs = options.waitMs ?? TEAM_CONNECTION_WAIT_MS
  const all = new Set<PooledTeamConnection>()
  const idle: PooledTeamConnection[] = []
  const waiters: Waiter[] = []
  const settledListeners: Array<() => void> = []
  let opening = 0
  let closing = false

  const notifySettled = (): void => {
    if (all.size > 0 || opening > 0) return
    for (const listener of settledListeners.splice(0)) listener()
  }

  const takeFromIdle = (connection: PooledTeamConnection): void => {
    const index = idle.indexOf(connection)
    if (index >= 0) idle.splice(index, 1)
    if (connection.idleTimer) clearTimeout(connection.idleTimer)
    connection.idleTimer = null
  }

  const destroy = (connection: PooledTeamConnection): void => {
    takeFromIdle(connection)
    all.delete(connection)
    void connection.client.end().catch(() => undefined)
    notifySettled()
  }

  const open = async (target: TeamConnectionTarget): Promise<PooledTeamConnection> => {
    opening += 1
    try {
      const client = await target.open()
      const connection: PooledTeamConnection = {
        teamId: target.teamId, key: target.key, client, formatChecked: false, broken: false, idleTimer: null,
      }
      client.on('error', () => {
        connection.broken = true
        if (idle.includes(connection)) destroy(connection)
      })
      all.add(connection)
      return connection
    } finally {
      opening -= 1
      notifySettled()
    }
  }

  /** A connection now, when one can be had without waiting; otherwise null. */
  const tryServe = (target: TeamConnectionTarget): Promise<PooledTeamConnection> | null => {
    for (const connection of [...idle]) {
      if (connection.teamId === target.teamId && connection.key !== target.key) destroy(connection)
    }
    const reusable = idle.find((connection) => connection.key === target.key && connection.teamId === target.teamId)
    if (reusable) {
      takeFromIdle(reusable)
      return Promise.resolve(reusable)
    }
    if (all.size + opening < options.max) return open(target)
    const oldest = idle[0]
    if (oldest) {
      destroy(oldest)
      return open(target)
    }
    return null
  }

  const pump = (): void => {
    while (waiters.length > 0) {
      const next = waiters[0]!
      const served = tryServe(next.target)
      if (!served) return
      waiters.shift()
      clearTimeout(next.timer)
      served.then(next.resolve, (error: unknown) => {
        next.reject(error)
        pump()
      })
    }
  }

  const acquire = (target: TeamConnectionTarget): Promise<PooledTeamConnection> => {
    if (closing) return Promise.reject(teamDatabaseRefusal('busy'))
    if (waiters.length === 0) {
      const served = tryServe(target)
      if (served) return served.finally(pump)
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        target, resolve, reject,
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter)
          if (index >= 0) waiters.splice(index, 1)
          reject(teamDatabaseRefusal('busy'))
        }, waitMs),
      }
      waiters.push(waiter)
    })
  }

  const release = (connection: PooledTeamConnection, discard: boolean): void => {
    if (discard || connection.broken || closing) {
      destroy(connection)
    } else {
      connection.idleTimer = setTimeout(() => destroy(connection), idleMs)
      connection.idleTimer.unref()
      idle.push(connection)
    }
    pump()
  }

  /** Close this team's idle connections; borrowed ones close when they are released. */
  const forget = (teamId: string): void => {
    for (const connection of [...idle]) if (connection.teamId === teamId) destroy(connection)
  }

  /** Stop lending, close idle connections, and wait for borrowed ones to come back. */
  const close = async (): Promise<void> => {
    closing = true
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(teamDatabaseRefusal('busy'))
    }
    for (const connection of [...idle]) destroy(connection)
    if (all.size === 0 && opening === 0) return
    await new Promise<void>((resolve) => settledListeners.push(resolve))
  }

  const stats = () => ({ open: all.size + opening, idle: idle.length, waiting: waiters.length })

  return { acquire, release, forget, close, stats }
}
