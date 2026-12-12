// A team database's names are a function of its team, so a retry, a race and
// a restore all find the same database. docs/plans/2026-11-17-team-databases/storage.md

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const TEAM_DATABASE_NAME_PATTERN = /^ntd_[0-9a-f]{32}$/

export type TeamDatabaseNames = { databaseName: string; roleName: string }

/** `ntd_` + the team id's 32 hex digits (36 characters), for both the database and its role. */
export const teamDatabaseNames = (teamId: string): TeamDatabaseNames => {
  if (!UUID.test(teamId)) throw new Error('[team-data] a team id must be a UUID')
  const name = `ntd_${teamId.replaceAll('-', '').toLowerCase()}`
  return { databaseName: name, roleName: name }
}
