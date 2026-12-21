import type { MeResponse } from '@nessie/schemas'
import type { AuthorizationPendingTeam } from '../../../facades/agent-access/hooks'
import { activeTeam, teamsFromMe, type Team } from '../../../lib/teams'

/**
 * Letting a program into further teams, one team at a time.
 *
 * The server records a team only from a session in it, because each team's
 * UnlikeOtherAI identity has to come from a real sign-in to that team. So
 * after Allow the consent screen switches into each chosen team the way the
 * team picker does, adds it, and moves on; then it finishes and the browser
 * goes back to the program. A switch remounts the admin, so every step is
 * decided again from the server's record of what is left, never from state
 * this screen kept.
 */

export const pendingTeamLabel = (me: MeResponse | null, pending: AuthorizationPendingTeam) =>
  teamsFromMe(me).find(team => team.organizationId === pending.organizationRef
    && team.teamId === pending.teamRef)?.label ?? pending.teamRef

/** Both ids the session's current team may be known by: the local one and, for UOA, its UOA team. */
const currentTeamRefs = (me: MeResponse | null): Set<string> =>
  new Set([me?.context.teamId, activeTeam(me)?.teamId].filter((ref): ref is string => Boolean(ref)))

export type AuthorizationTeamStep =
  | { kind: 'add' }
  | { kind: 'finish' }
  | { kind: 'switch'; pending: AuthorizationPendingTeam; team: Team }
  | { kind: 'blocked'; pending: AuthorizationPendingTeam }

/** How a switch already tried is remembered across remounts; see `useAuthorizationTeamSteps`. */
export const switchAttemptKey = (requestId: string, teamRef: string): string => `${requestId}:${teamRef}`

export const nextAuthorizationTeamStep = (input: {
  /** Switches already tried: one that resolved without landing is offered to skip, never retried. */
  attempted: ReadonlySet<string>
  me: MeResponse | null
  remaining: AuthorizationPendingTeam[]
  requestId: string
}): AuthorizationTeamStep => {
  const here = currentTeamRefs(input.me)
  if (input.remaining.some((pending) => here.has(pending.teamRef) && pending.organizationRef === activeTeam(input.me)?.organizationId)) return { kind: 'add' }
  const pending = input.remaining[0]
  if (!pending) return { kind: 'finish' }
  const team = teamsFromMe(input.me).find((candidate) => !candidate.account
    && candidate.organizationId === pending.organizationRef && candidate.teamId === pending.teamRef)
  if (!team || input.attempted.has(switchAttemptKey(input.requestId, pending.teamRef))) {
    return { kind: 'blocked', pending }
  }
  return { kind: 'switch', pending, team }
}

/** The approving team, to return to before leaving for the program, unless already there. */
export const homeTeamToReturnTo = (me: MeResponse | null, homeTeamRefs: string[]): Team | null => {
  const here = currentTeamRefs(me)
  if (homeTeamRefs.some((ref) => here.has(ref))) return null
  return teamsFromMe(me).find((team) => !team.account && homeTeamRefs.includes(team.teamId)) ?? null
}

/** How many of the person's teams are outside the current or already-connected set. */
export const countOtherProgramTeams = (
  me: MeResponse | null,
  connectedTeamIds: readonly string[] = [],
): number => {
  const connected = new Set(connectedTeamIds)
  return teamsFromMe(me).filter((team) => {
    if (connected.size > 0) {
      return !connected.has(team.teamId) && (!team.avatarTeamId || !connected.has(team.avatarTeamId))
    }
    return !team.active && team.teamId !== me?.context.teamId && team.avatarTeamId !== me?.context.teamId
  }).length
}
