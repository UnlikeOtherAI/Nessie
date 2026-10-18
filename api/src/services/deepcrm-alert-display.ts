import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UserAlertRecord } from '@nessie/schemas'
import { UoaRosterIdentityError, type UoaRosterDeps } from '@nessie/team-admin'
import { readRequestTeamName } from './request-team-name.js'

const namesTeam = (alert: UserAlertRecord) =>
  alert.kind === 'deep_crm_tools_changed' || alert.kind === 'deep_crm_sync_health'

/** A bell's selected-team label comes from the same live hierarchy as the rest of the product. */
export const projectDeepCrmAlertDisplay = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, alerts: UserAlertRecord[], deps: UoaRosterDeps = {},
): Promise<UserAlertRecord[]> => {
  if (!alerts.some(namesTeam)) return alerts
  const teamId = actor.tenant.teamId
  if (!teamId) throw new UoaRosterIdentityError('Choose a team to read its notifications.')
  const name = await readRequestTeamName(prisma, actor, teamId, deps)
  return alerts.map(alert => namesTeam(alert) ? { ...alert, deepCrmTeamName: name } : alert)
}
