import { z } from 'zod'

// Team databases (docs/plans/2026-11-17-team-databases/storage.md → "The server
// list" and "Limits and quotas"). Server credentials are secrets, so the list
// is configuration rather than a table; nothing here ever reflects a value
// back in an error, because an admin address carries a password.

export const TeamDataServerSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  /** A Postgres address whose role may create roles and databases. */
  adminUrl: z.string().min(1).refine((value) => /^postgres(ql)?:\/\//.test(value), {
    message: 'adminUrl must be a postgres:// address.',
  }),
}).strict()
export type TeamDataServer = z.infer<typeof TeamDataServerSchema>

export const TeamDataConfigSchema = z.object({
  /** `NESSIE_TEAM_DATA=off` removes the section and the tools together. */
  enabled: z.boolean().default(true),
  /**
   * Unset: one server, `primary`, whose admin address is the main database's
   * address with the database name replaced by `postgres`.
   */
  servers: z.array(TeamDataServerSchema).min(1).max(64).optional(),
  /** The server key new databases are created on. */
  newOn: z.string().min(1).default('primary'),
  /** Team connections one process may hold at once, across every team. */
  poolMax: z.number().int().positive().max(64).default(3),
  maxTables: z.number().int().positive().default(200),
  maxColumns: z.number().int().positive().max(1_600).default(300),
  maxRows: z.number().int().positive().default(250_000),
  maxBytes: z.number().int().positive().default(2 * 1024 * 1024 * 1024),
}).strict().superRefine((value, context) => {
  const keys = (value.servers ?? [{ key: 'primary' }]).map((server) => server.key)
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['servers'],
      message: 'Each team-data server needs its own key.' })
  }
  if (!keys.includes(value.newOn)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['newOn'],
      message: 'NESSIE_TEAM_DATA_NEW_ON must name a server in NESSIE_TEAM_DATA_SERVERS.' })
  }
})
export type TeamDataConfig = z.infer<typeof TeamDataConfigSchema>

export const DEFAULT_TEAM_DATA_CONFIG: TeamDataConfig = {
  enabled: true,
  newOn: 'primary',
  poolMax: 3,
  maxTables: 200,
  maxColumns: 300,
  maxRows: 250_000,
  maxBytes: 2 * 1024 * 1024 * 1024,
}

/** The scalar settings, merged into the loader's environment map. */
export const TEAM_DATA_ENV_MAP = {
  NESSIE_TEAM_DATA_NEW_ON: 'teamData.newOn',
  NESSIE_TEAM_DATA_POOL_MAX: 'teamData.poolMax',
  NESSIE_TEAM_DATA_MAX_TABLES: 'teamData.maxTables',
  NESSIE_TEAM_DATA_MAX_COLUMNS: 'teamData.maxColumns',
  NESSIE_TEAM_DATA_MAX_ROWS: 'teamData.maxRows',
  NESSIE_TEAM_DATA_MAX_BYTES: 'teamData.maxBytes',
} as const

/**
 * The two settings the scalar map cannot carry: the on/off switch, which
 * accepts exactly `on` or `off`, and the server list, a JSON array. Both are
 * refused loudly when malformed, and neither message repeats the value.
 */
export const applyTeamDataEnv = (
  env: NodeJS.ProcessEnv,
  set: (path: string, value: unknown) => void,
): void => {
  const enabled = env.NESSIE_TEAM_DATA
  if (enabled !== undefined && enabled !== '') {
    if (enabled !== 'on' && enabled !== 'off') throw new Error('NESSIE_TEAM_DATA must be "on" or "off".')
    set('teamData.enabled', enabled === 'on')
  }
  const servers = env.NESSIE_TEAM_DATA_SERVERS
  if (servers === undefined || servers === '') return
  let parsed: unknown
  try {
    parsed = JSON.parse(servers)
  } catch {
    throw new Error('NESSIE_TEAM_DATA_SERVERS must be a JSON array of {"key","adminUrl"} objects.')
  }
  if (!Array.isArray(parsed)) {
    throw new Error('NESSIE_TEAM_DATA_SERVERS must be a JSON array of {"key","adminUrl"} objects.')
  }
  set('teamData.servers', parsed)
}
