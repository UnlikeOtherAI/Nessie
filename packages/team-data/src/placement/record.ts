import type { TeamDatabase } from '@prisma/client'
import type { TeamDatabaseFailureCode, TeamDatabaseWireState } from '@nessie/schemas'
import { TeamDatabaseFailureCodeSchema } from '@nessie/schemas'

import type { TeamDataConnections, TeamDataPlacement } from '../types.js'

export const toPlacement = (row: TeamDatabase): TeamDataPlacement => ({
  teamId: row.teamId,
  organizationId: row.organizationId,
  serverKey: row.serverKey,
  databaseName: row.databaseName,
  roleName: row.roleName,
  state: row.state,
  formatVersion: row.formatVersion,
  sizeBytes: row.sizeBytes,
  sizeCheckedAt: row.sizeCheckedAt,
})

export const readPlacementRow = (connections: Pick<TeamDataConnections, 'prisma'>, teamId: string) =>
  connections.prisma.teamDatabase.findUnique({ where: { teamId } })

export const storedFailureCode = (value: string | null): TeamDatabaseFailureCode | undefined => {
  const parsed = TeamDatabaseFailureCodeSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export type TeamDatabaseStatus = { database: TeamDatabaseWireState; failureCode?: TeamDatabaseFailureCode }

/**
 * What a list says about the team's database. Reading never creates one: a
 * team with no row has none. A database being moved still serves reads, so
 * it is `ready`; an archived team admits no session, so it reads as `failed`.
 */
export const getTeamDatabaseStatus = async (
  connections: Pick<TeamDataConnections, 'prisma'>,
  teamId: string,
): Promise<TeamDatabaseStatus> => {
  const row = await readPlacementRow(connections, teamId)
  if (!row) return { database: 'none' }
  switch (row.state) {
    case 'provisioning': return { database: 'creating' }
    case 'ready': case 'moving': return { database: 'ready' }
    case 'failed': {
      const failureCode = storedFailureCode(row.failureCode)
      return failureCode ? { database: 'failed', failureCode } : { database: 'failed' }
    }
    case 'archived': return { database: 'failed' }
  }
}
