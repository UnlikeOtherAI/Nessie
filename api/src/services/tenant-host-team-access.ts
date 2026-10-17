import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  readCurrentUoaTeamDirectory,
  type UoaDirectoryRefreshDeps,
} from './uoa-directory-refresh.js'

type ActorDirectoryInput = {
  identity: UoaSessionIdentity | undefined
  /** The local organisation of the session's active team. */
  organizationId: string
  userId: string
}

/**
 * The UOA teams this person holds, from the bounded session directory.
 *
 * No identity answers empty. A cold directory that could not be read is an
 * unavailable answer, never local membership or a verified empty directory.
 */
export const readActorUoaTeams = async (
  _prisma: PrismaClient,
  input: ActorDirectoryInput,
  deps: UoaDirectoryRefreshDeps = {},
): Promise<Array<{ organizationId: string; teamId: string }>> => {
  // A tenant hostname is only meaningful for a UOA session: the ids exist to
  // run a UOA team switch, which refuses every other kind of session outright.
  if (!input.identity) return []

  const directory = await readCurrentUoaTeamDirectory(input.identity, deps)
  return directory.entries
}

/**
 * Whether this person may be told which team a hostname is.
 *
 * `/api/hosts/resolve` is public and answers about the **organisation**; a
 * guessable label reveals nothing there that the hostname did not. Its
 * authenticated sibling `/api/hosts/team` answers about the **team**, and
 * docs/standards/team-hosts.md is explicit that a team address must never name
 * its team to somebody who has not been let in — that rule is the entire
 * reason the two are split.
 *
 * Being signed in was standing in for having been let in, and those are not
 * the same thing. Any account on the instance could walk
 * `<guess>.<org>.<base>` and learn, per guess, whether that team exists and
 * what its UOA ids are.
 *
 * **This is a disclosure gate, not an authorization one.** The ids it guards
 * grant nothing: the switch behind them (`POST /api/auth/uoa/team`) re-resolves
 * membership live with UOA and fails closed. So the bounded directory is the
 * right source here even though it would not be for a grant — the worst a
 * stale entry does is let somebody who was removed in the last minute confirm
 * a team they were in a minute ago, and their switch is still refused.
 *
 * It fails closed everywhere `readActorUoaTeams` cannot answer.
 */
export const actorHoldsUoaTeam = async (
  prisma: PrismaClient,
  input: ActorDirectoryInput & {
    team: { externalOrgId: string; externalTeamId: string }
  },
  deps: UoaDirectoryRefreshDeps = {},
): Promise<boolean> => {
  const teams = await readActorUoaTeams(prisma, input, deps)
  return teams.some((entry) =>
    entry.organizationId === input.team.externalOrgId
    && entry.teamId === input.team.externalTeamId)
}
