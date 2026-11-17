import type { NessieConfig } from '@nessie/config'
import { TableLimitsSchema } from '@nessie/schemas'

import type { TeamDataServerSettings, TeamDataSettings } from '../types.js'

/** Connection-string parameters only Prisma reads; `pg` would pass them to the server as settings. */
const PRISMA_ONLY_PARAMETERS = ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size']

const hostOf = (url: URL): string => `${url.hostname.toLowerCase()}:${url.port || '5432'}`

const databaseOf = (url: URL): string => decodeURIComponent(url.pathname.replace(/^\//, ''))

/** The main database's address with its database replaced by `postgres`: the default admin address. */
const adminAddressBeside = (mainUrl: URL): string => {
  const admin = new URL(mainUrl.href)
  admin.pathname = '/postgres'
  for (const parameter of PRISMA_ONLY_PARAMETERS) admin.searchParams.delete(parameter)
  return admin.href
}

/**
 * The servers team databases may live on, resolved once at startup. Unset,
 * there is one, `primary`, beside the main database, so a default install and
 * production need no new setting. A server that hosts the main database
 * protects it: a team role may not connect to it.
 */
export const resolveTeamDataSettings = (config: Pick<NessieConfig, 'database' | 'teamData'>): TeamDataSettings => {
  const mainUrl = new URL(config.database.url)
  const configured = config.teamData.servers ?? [{ key: 'primary', adminUrl: adminAddressBeside(mainUrl) }]
  const servers = new Map<string, TeamDataServerSettings>()
  for (const server of configured) {
    const adminUrl = new URL(server.adminUrl)
    for (const parameter of PRISMA_ONLY_PARAMETERS) adminUrl.searchParams.delete(parameter)
    servers.set(server.key, {
      key: server.key,
      adminUrl: adminUrl.href,
      protectedDatabases: hostOf(adminUrl) === hostOf(mainUrl) ? [databaseOf(mainUrl)] : [],
    })
  }
  return {
    enabled: config.teamData.enabled,
    servers,
    newOn: config.teamData.newOn,
    poolMax: config.teamData.poolMax,
    limits: TableLimitsSchema.parse({
      maxTables: config.teamData.maxTables,
      maxColumns: config.teamData.maxColumns,
      maxRows: config.teamData.maxRows,
      maxBytes: config.teamData.maxBytes,
    }),
  }
}

/** The address a team role uses: the server's host, its own database, its own login. */
export const teamConnectionAddress = (
  server: TeamDataServerSettings,
  names: { databaseName: string; roleName: string },
  password: string,
): string => {
  const address = new URL(server.adminUrl)
  address.username = names.roleName
  address.password = password
  address.pathname = `/${names.databaseName}`
  return address.href
}
