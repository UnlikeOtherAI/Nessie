export { teamDatabaseNames, TEAM_DATABASE_NAME_PATTERN, type TeamDatabaseNames } from './names.js'
export { resolveTeamDataSettings, teamConnectionAddress } from './servers.js'
export { getTeamDatabaseStatus, type TeamDatabaseStatus } from './record.js'
export {
  ensureTeamDatabase, ENSURE_RETRY_AFTER_MS, TEAM_DATABASE_ROLE_SECRET_PURPOSE,
} from './ensure.js'
export { ENSURE_LOCK_WAIT_MS } from './admin.js'
export { dropTeamDatabase } from './drop.js'
export { classifyTeamDatabaseFailure } from './failure.js'
export { protectMainDatabase } from './main-access.js'
