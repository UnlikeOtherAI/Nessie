/** Public navigation hints from UOA's accepted-invitation page, never access proof. */
export type InvitationTarget = { organizationId: string; teamId: string }
const ORGANIZATION_PARAM = 'uoa_invite_org'
const TEAM_PARAM = 'uoa_invite_team'
// Keep the complete invitation route inside the callback's 512-character limit.
const validId = (value: string | null): value is string => Boolean(value && /^[A-Za-z0-9_-]{1,128}$/.test(value))

export const hasInvitationReturn = (search: string): boolean => {
  const params = new URLSearchParams(search)
  return params.has(ORGANIZATION_PARAM) || params.has(TEAM_PARAM)
}

export const readInvitationTarget = (search: string): InvitationTarget | null => {
  const params = new URLSearchParams(search)
  const organizationId = params.get(ORGANIZATION_PARAM)
  const teamId = params.get(TEAM_PARAM)
  return params.getAll(ORGANIZATION_PARAM).length === 1 && params.getAll(TEAM_PARAM).length === 1
    && validId(organizationId) && validId(teamId) ? { organizationId, teamId } : null
}

export const invitationReturnPath = (target: InvitationTarget): string =>
  `/login?${new URLSearchParams({ [ORGANIZATION_PARAM]: target.organizationId, [TEAM_PARAM]: target.teamId })}`
