import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'
import { activeTeam, type Team } from '../../lib/teams'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-failure'
import { teamSwitchFailureMessage, type TeamSwitchTranslator } from './team-switch-message'

export { classifyTeamSwitchFailure }

export type TeamSwitchRecoveryResult =
  // Proof of the target team is missing or no longer renewable — the
  // caller must re-enter SSO for the exact target. The current session is
  // retained; reconcileSession is never consulted for this outcome.
  | { outcome: 'reauthorize' }
  | { outcome: 'switched' }
  | { message: string; outcome: 'failed' }

const matchesTeam = (current: Team | null, target: Team): boolean => Boolean(
  current
  && current.organizationId === target.organizationId
  && current.projectId === target.projectId
  && current.teamId === target.teamId
)

/**
 * A team-switch response can be lost after its rotated cookie is stored.
 * Reconcile ambiguous failures through the ordinary refresh funnel before the
 * picker reports a retained team or permits another switch attempt.
 */
export const recoverTeamSwitchFailure = async (input: {
  currentTeam: Team | null
  error: unknown
  reconcileSession: () => Promise<SessionPayload | null>
  targetTeam: Team
  translate?: TeamSwitchTranslator
}): Promise<TeamSwitchRecoveryResult> => {
  const code = input.error instanceof AuthSessionApiError
    ? input.error.code
    : undefined

  if (classifyTeamSwitchFailure(input.error) === 'reauthorize') {
    return { outcome: 'reauthorize' }
  }

  let payload: SessionPayload | null
  try {
    payload = await input.reconcileSession()
  } catch {
    return {
      message: teamSwitchFailureMessage({
        state: 'unknown',
        targetTeam: input.targetTeam.label,
        translate: input.translate,
      }),
      outcome: 'failed',
    }
  }

  if (!payload) {
    return {
      message: teamSwitchFailureMessage({
        state: 'reauthenticate',
        targetTeam: input.targetTeam.label,
        translate: input.translate,
      }),
      outcome: 'failed',
    }
  }

  const reconciledTeam = activeTeam(payload.me)
  if (matchesTeam(reconciledTeam, input.targetTeam)) {
    return { outcome: 'switched' }
  }

  if (!reconciledTeam) {
    return {
      message: teamSwitchFailureMessage({
        state: 'unknown',
        targetTeam: input.targetTeam.label,
        translate: input.translate,
      }),
      outcome: 'failed',
    }
  }

  return {
    message: teamSwitchFailureMessage({
      code,
      currentTeam: reconciledTeam.label,
      targetTeam: input.targetTeam.label,
      translate: input.translate,
    }),
    outcome: 'failed',
  }
}
