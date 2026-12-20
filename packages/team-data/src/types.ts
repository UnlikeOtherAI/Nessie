import type { PrismaClient, TeamDatabaseState } from '@prisma/client'
import type { ClientBase } from 'pg'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { TableColumn, TableLimits, TableSummary } from '@nessie/schemas'

// The shapes every area of `@nessie/team-data` shares. Later areas (catalog,
// rows, history, query, views, transfer) take these and add nothing here.
// docs/plans/2026-11-17-team-databases/storage.md

/** `read` runs inside a READ ONLY transaction with a 10-second statement limit; `write` in a read-write one. */
export type TeamDataMode = 'read' | 'write'

/** What a function running inside a team database may do: send statements, nothing else. */
export type TeamDbClient = Pick<ClientBase, 'query'>

/** One server a team database may live on, resolved from the settings. */
export type TeamDataServerSettings = {
  key: string
  /** A role that may create roles and databases. A secret: never logged. */
  adminUrl: string
}

export type TeamDataSettings = {
  /** `NESSIE_TEAM_DATA=off` removes the section and the tools. */
  enabled: boolean
  servers: ReadonlyMap<string, TeamDataServerSettings>
  /** Where a new database is created. */
  newOn: string
  /** Team connections this process may hold at once, across every team. */
  poolMax: number
  limits: TableLimits
}

/** The placement row as the code reads it. `roleSecret` stays sealed and never leaves this package. */
export type TeamDataPlacement = {
  teamId: string
  organizationId: string
  serverKey: string
  databaseName: string
  roleName: string
  state: TeamDatabaseState
  formatVersion: number
  sizeBytes: bigint
  sizeCheckedAt: Date | null
}

/** A borrowed connection inside its transaction, and the placement it was resolved through. */
export type TeamDbSession = {
  client: TeamDbClient
  teamId: string
  mode: TeamDataMode
  placement: TeamDataPlacement
}

/**
 * Built once per process by the API and the worker, and passed down like the
 * shared `pg.Pool`. It holds no authority: the placement row is the truth,
 * and a second instance reads the same one. Its pool is a bounded cache of
 * open connections, never a record of anything.
 */
export type TeamDataConnections = {
  readonly settings: TeamDataSettings
  /** The main database: placement rows, and the access predicates later areas compose. */
  readonly prisma: PrismaClient
  readonly encryptionKeyRing: EncryptionKeyRingInput
  /** Borrow a connection to a team's database; see `withTeamDatabase`. */
  readonly withTeamDatabase: <T>(
    teamId: string,
    mode: TeamDataMode,
    fn: (session: TeamDbSession) => Promise<T>,
  ) => Promise<T>
  /** Close this team's idle connections, so the next use resolves its placement afresh. */
  readonly forgetTeam: (teamId: string) => Promise<void>
  /** Drain: stop lending, close idle connections, wait for borrowed ones. */
  readonly close: () => Promise<void>
}

/** What every team-data service function takes. `now` is a seam for tests. */
export type TeamDataDeps = {
  teamData: TeamDataConnections
  prisma: PrismaClient
  now?: () => Date
}

/**
 * Who makes a change. Stored as `user:<id>`, `agent:<id>` or `system`
 * (`tableActorRef`); an agent's change also records its run.
 */
export type TableActor =
  | { kind: 'user'; userId: string }
  | { kind: 'agent'; agentId: string; runId: string | null }
  | { kind: 'system' }

/**
 * Who is reading. The selected team picks the database, which grants
 * nothing; who may read a table is decided by the predicates that already
 * decide projects, which the resolver of a person or a run supplies here.
 * docs/plans/2026-11-17-team-databases/access-and-agents.md → "Who may do what"
 */
export type TableViewer = {
  teamId: string
  organizationId: string
  actor: TableActor
  /**
   * Whether the viewer reads this project's content in full: for a person,
   * `projectContentReadLevel(...) === 'full'`; for a run nobody is live in,
   * whether the run's room is in that project.
   */
  readsProject: (projectId: string) => Promise<boolean>
  /** Whether the whole team's tables are the viewer's: everybody's but a guest's, who has only their projects. */
  readsTeam: () => Promise<boolean>
  /** Whether the viewer may make this project's table the whole team's: a person who may modify it, never a run. */
  mayWidenProject: (projectId: string) => Promise<boolean>
}

/** A live column with the physical name only this package ever puts in SQL. */
export type TableCatalogColumn = TableColumn & { physical: string }

/**
 * A table and its live columns as the query compiler and the row writer need
 * them: keys for matching what a caller wrote, physical names for SQL.
 */
export type TableCatalog = {
  table: TableSummary & { physical: string }
  columns: readonly TableCatalogColumn[]
}

export const tableActorRef = (actor: TableActor): string =>
  actor.kind === 'user' ? `user:${actor.userId}` : actor.kind === 'agent' ? `agent:${actor.agentId}` : 'system'
