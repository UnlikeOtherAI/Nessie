import { quoteIdent } from '../identifiers.js'
import type { TeamDataConnections } from '../types.js'
import { serverFor, withTeamAdminLock } from './admin.js'
import { teamDatabaseNames } from './names.js'
import { readPlacementRow } from './record.js'

/**
 * Drop a team's database, its role and its placement row. Each step
 * tolerates a previous attempt, so it is repeatable. It is the one call
 * permanent team deletion must make, and deliberately reachable from
 * nowhere else today: the tests use it.
 */
export const dropTeamDatabase = async (connections: TeamDataConnections, teamId: string): Promise<void> => {
  const names = teamDatabaseNames(teamId)
  const row = await readPlacementRow(connections, teamId)
  const server = serverFor(connections, row?.serverKey ?? connections.settings.newOn)
  if (!server) throw new Error('[team-data] the team database\'s server is not configured')
  await connections.forgetTeam(teamId)
  await withTeamAdminLock(server, teamId, async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(names.databaseName)} WITH (FORCE)`)
    await admin.query(`DROP ROLE IF EXISTS ${quoteIdent(names.roleName)}`)
  })
  await connections.prisma.teamDatabase.deleteMany({ where: { teamId } })
}
