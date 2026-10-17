import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  readUoaOrganizationTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaOrgRosterSubjectAssertion,
} from '@nessie/team-admin'
import type { UoaRosterDeps } from '@nessie/team-admin'

export type SmsTeamLabelCandidate = {
  externalOrgId: string | null
  externalTeamId: string | null
  id: string
  name: string | null
}

/** Project SMS team choices from local teams or the exact bound UOA hierarchy. */
export const readSmsTeamLabels = async (
  externalOrgId: string | null,
  teams: readonly SmsTeamLabelCandidate[],
  identity: UoaSessionIdentity | undefined,
  rosterDeps: UoaRosterDeps = {},
): Promise<Array<{ id: string; name: string | null }>> => {
  if (externalOrgId === null) {
    return teams.flatMap((team) => team.name ? [{ id: team.id, name: team.name }] : [])
  }

  if (!identity) return []
  const matching = teams.flatMap((team) => team.externalOrgId === externalOrgId && team.externalTeamId !== null
    ? [{ id: team.id, externalTeamId: team.externalTeamId }]
    : [])
  const result: Array<{ id: string; name: string | null }> = []
  for (const team of matching) {
    try {
      const live = await readUoaOrganizationTeam({ externalOrgId, externalTeamId: team.externalTeamId },
        withUoaOrgRosterSubjectAssertion({ externalOrgId, externalTeamId: team.externalTeamId }, identity, rosterDeps))
      result.push({ id: team.id, name: live.name })
    } catch (error) {
      if (error instanceof UoaRosterIdentityError
        || error instanceof UoaRosterRejectedError
        || error instanceof UoaRosterUnavailableError) continue
      throw error
    }
  }
  return result
}
