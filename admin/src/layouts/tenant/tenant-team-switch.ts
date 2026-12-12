import type { MeResponse } from '@nessie/schemas'

import type { TenantTeam } from '../../facades/team/tenant-host'

/**
 * Whether the session still has to be moved onto the team the hostname names.
 *
 * Arriving after the switch has already happened must not switch again: a
 * second `POST /api/v1/identity/auth/uoa/team` for the team the session is on races the
 * page-load refresh, which rotates the same refresh-cookie family, and loses
 * with `TEAM_SWITCH_CONFLICT`.
 *
 * The comparison is against UOA ids — `me.uoaTeams[].organizationId/teamId` —
 * never `me.context`, which carries local ids. A session without a UOA
 * directory cannot be proven to be on the team, so it still switches and the
 * server decides.
 *
 * It is also the fact `tenant-host-render.ts` holds the app on: "needed" is
 * true before the request is ever sent, and the switch is fired from an
 * effect, so a gate keyed only on "in flight" would draw one frame of the
 * previous organisation's workspace before the effect ran.
 */
const switchNeeded = (
  me: MeResponse | null,
  target: { organizationId: string; teamId: string },
): boolean => {
  if (me?.auth.providerType !== 'uoa') return true
  const current = me.uoaTeams?.find((entry) => entry.active)
  if (!current) return true
  return current.organizationId !== target.organizationId || current.teamId !== target.teamId
}

/** The team hostname's ids, which UOA names `external*`. */
export const tenantTeamSwitchNeeded = (
  me: MeResponse | null,
  team: TenantTeam,
): boolean => switchNeeded(me, {
  organizationId: team.externalOrgId,
  teamId: team.externalTeamId,
})
