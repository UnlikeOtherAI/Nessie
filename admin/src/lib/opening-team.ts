import type { MeResponse } from '@nessie/schemas'

import type { TenantHost } from './tenant-host'

type TeamTarget = { organizationId: string; teamId: string }

/**
 * The name and icon the one waiting card (`TeamOpeningCard`) shows, when they
 * are known — never a guess. A named target is shown only when the directory
 * holds exactly that team, so a pending switch never wears the team it is
 * leaving. Without a target the session's active team is the one opening.
 * The tenant organisation the current address resolved to is the last
 * fallback; with none of these the card is plain.
 */
export const openingTeamIdentity = (input: {
  me?: Pick<MeResponse, 'uoaTeams'> | null
  /** `null` names no team at all; omitted means the session's active team. */
  target?: TeamTarget | null
  host?: TenantHost | null
}): { name?: string; imageUrl?: string | null } => {
  const teams = input.me?.uoaTeams ?? []
  const entry = input.target === undefined
    ? teams.find((team) => team.active)
    : input.target
      ? teams.find((team) => team.organizationId === input.target?.organizationId
        && team.teamId === input.target.teamId)
      : undefined
  if (entry) return { name: entry.label, imageUrl: entry.avatarImageUrl ?? null }
  if (input.host?.kind) return { name: input.host.organisation.name, imageUrl: input.host.organisation.iconUrl }
  return {}
}
