import type { MeResponse } from '@nessie/schemas'

import type { EntryIdentity } from './entry-stage-store'
import { nativeTeamInterface } from './native-shell'

type TeamTarget = { organizationId: string; teamId: string }

/**
 * The team a wait names on the one waiting card, when it is known — never a
 * guess. A named target is shown only when the directory holds exactly that
 * team, so a pending switch never wears the team it is leaving. Without a
 * target the session's active team is the one opening. With neither, the card
 * keeps the team's place unfilled.
 */
export const openingTeamIdentity = (input: {
  me?: Pick<MeResponse, 'uoaTeams'> | null
  /** `null` names no team at all; omitted means the session's active team. */
  target?: TeamTarget | null
}): EntryIdentity | null => {
  const scope = nativeTeamInterface()
  const teams = (input.me?.uoaTeams ?? []).filter((team) => !scope || team.interface === scope)
  const entry = input.target === undefined
    ? teams.find((team) => team.active)
    : input.target
      ? teams.find((team) => team.organizationId === input.target?.organizationId
        && team.teamId === input.target.teamId)
      : undefined
  return entry ? { name: entry.label, imageUrl: entry.avatarImageUrl ?? null } : null
}
