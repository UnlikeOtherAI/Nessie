import { z } from 'zod'
import { requireSettings, rosterRequest, teamPath, UoaRosterUnavailableError } from './uoa-org-request.js'
import type { UoaRosterDeps, UoaRosterTeam } from './uoa-org-request.js'

/** Exact active-team hierarchy read, independent of the assigning admin's team membership. */
export const readUoaOrganizationTeam = async (team: UoaRosterTeam, deps: UoaRosterDeps) => {
  const payload = await rosterRequest(requireSettings(), teamPath(team), { method: 'GET' }, deps)
  const result = z.object({ id: z.string().min(1), orgId: z.string().min(1),
    name: z.string().trim().min(1).nullable() }).safeParse(payload)
  if (!result.success || result.data.id !== team.externalTeamId || result.data.orgId !== team.externalOrgId) {
    throw new UoaRosterUnavailableError('The team hierarchy response did not match the requested binding')
  }
  // Member/profile fields are deliberately discarded and never persisted.
  return result.data
}
