import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  isAuthorizationEnded,
  isInvalidMailboxSelection,
  useAgentAuthorizationTeamSteps,
  type AgentAuthorizationProgress,
  type AuthorizationPendingTeam,
} from '../../../facades/agent-access/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { claimError } from '../../../lib/claimed-errors'
import { activeTeam, type Team } from '../../../lib/teams'
import { recoverTeamSwitchFailure } from '../../../lib/team-switch-recovery'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import {
  homeTeamToReturnTo,
  nextAuthorizationTeamStep,
  switchAttemptKey,
} from './authorization-team-steps'

/**
 * Switches this tab has already tried, by request and team. Module state on
 * purpose: a switch remounts the whole admin, and this is the one fact that
 * has to outlive that — a switch that resolved without landing is offered to
 * the person to skip rather than tried again after every remount.
 */
const attemptedSwitches = new Set<string>()

export type AuthorizationTeamsState =
  | { kind: 'working'; team: string | null }
  /** In a further team, choosing which of its mailboxes the program may read. */
  | { kind: 'choosing-mail'; team: string; message?: string }
  | { kind: 'blocked'; message: string | null; pending: AuthorizationPendingTeam }
  | { kind: 'cancelling'; failed: boolean }
  | { kind: 'failed'; message: string }
  | { kind: 'leaving' }

/**
 * Drive an approval that is adding further teams, from wherever the server
 * says it stands. Runs once per mount: a switch into the next team remounts
 * the admin, and the new mount carries on.
 */
export const useAuthorizationTeamSteps = ({ progress, requestId, returnToProgram, decisionError }: {
  progress: AgentAuthorizationProgress | undefined
  requestId: string
  returnToProgram: (url: string) => Promise<void>
  decisionError: (error: unknown) => string
}) => {
  const { t } = useTranslation('settings')
  const { me, reconcileSession, switchContext, switchUoaTeam } = useAuthSession()
  const { addTeam, cancel, finish } = useAgentAuthorizationTeamSteps()
  const [state, setState] = useState<AuthorizationTeamsState>({ kind: 'working', team: null })
  const started = useRef(false)

  const switchTo = useCallback((team: Team) => team.uoaTeam
    ? switchUoaTeam({ organizationId: team.organizationId, teamId: team.teamId })
    : switchContext({ organizationId: team.organizationId, projectId: team.projectId, teamId: team.teamId }),
  [switchContext, switchUoaTeam])

  const leave = useCallback((redirectTo: string | null) => {
    if (!redirectTo) {
      setState({ kind: 'failed', message: t('pairedAgents.decisionFailed') })
      return
    }
    setState({ kind: 'leaving' })
    void returnToProgram(redirectTo)
  }, [returnToProgram, t])

  const advance = useCallback(async (remaining: AuthorizationPendingTeam[]): Promise<void> => {
    const step = nextAuthorizationTeamStep({ attempted: attemptedSwitches, me, remaining, requestId })
    if (step.kind === 'add' && progress?.mailRead) {
      // Mail access in this team is its own choice, made here, in this team's
      // session: nothing chosen elsewhere carries into it.
      setState({ kind: 'choosing-mail', team: activeTeam(me)?.label ?? '' })
      return
    }
    if (step.kind === 'add') {
      setState({ kind: 'working', team: activeTeam(me)?.label ?? null })
      const next = await addTeam.mutateAsync({ requestId })
      await advance(next.remaining)
      return
    }
    if (step.kind === 'blocked') {
      setState({ kind: 'blocked', message: null, pending: step.pending })
      return
    }
    if (step.kind === 'finish') {
      setState({ kind: 'working', team: null })
      const done = await finish.mutateAsync(requestId)
      // Back where the person pressed Allow, so Nessie opens there next time.
      // Best-effort: the program is waiting either way.
      const home = progress ? homeTeamToReturnTo(me, progress.homeTeamRefs) : null
      if (home) await switchTo(home).catch(() => undefined)
      leave(done.redirectTo)
      return
    }
    setState({ kind: 'working', team: step.team.label })
    attemptedSwitches.add(switchAttemptKey(requestId, step.pending.teamRef))
    try {
      await switchTo(step.team)
    } catch (error) {
      const recovery = await recoverTeamSwitchFailure({
        currentTeam: activeTeam(me),
        error,
        reconcileSession,
        targetTeam: step.team,
      })
      if (recovery.outcome !== 'switched') {
        setState({
          kind: 'blocked',
          message: recovery.outcome === 'failed' ? recovery.message : null,
          pending: step.pending,
        })
        return
      }
    }
    // A landed switch remounts the admin and the next mount carries on, so
    // this is only seen when the switch resolved without changing team.
    setState({ kind: 'blocked', message: null, pending: step.pending })
  }, [addTeam, finish, leave, me, progress, reconcileSession, requestId, switchTo])

  const run = useCallback((work: () => Promise<void>) => {
    work().catch((error: unknown) => {
      setState({ kind: 'failed', message: formErrorMessage(error, t('pairedAgents.decisionFailed')) })
    })
  }, [t])

  useEffect(() => {
    if (!progress || started.current) return
    started.current = true
    run(() => advance(progress.remaining))
  }, [advance, progress, run])

  return {
    /** Add the team this session is in, with the mailboxes chosen for it (none skips mail). */
    addTeam: (mailboxSelections: string[]) => run(async () => {
      const team = activeTeam(me)?.label ?? ''
      setState({ kind: 'working', team })
      let next: { remaining: AuthorizationPendingTeam[] }
      try {
        next = await addTeam.mutateAsync({ mailboxSelections, requestId })
      } catch (error) {
        if (!isInvalidMailboxSelection(error)) throw error
        setState({ kind: 'choosing-mail', team, message: decisionError(error) })
        return
      }
      await advance(next.remaining)
    }),
    // After Cancel, the only write still offered is another cancellation of this request.
    // A lost response may mean the server already ended it. Never resume adding teams.
    cancel: () => {
      setState({ kind: 'cancelling', failed: false })
      cancel.mutate(requestId, {
        onSuccess: ({ redirectTo }) => {
          if (redirectTo) leave(redirectTo)
          else setState({ kind: 'failed', message: t('pairedAgents.invalidAuthorization') })
        },
        onError: (error) => {
          claimError(error)
          setState(isAuthorizationEnded(error)
            ? { kind: 'failed', message: t('pairedAgents.invalidAuthorization') }
            : { kind: 'cancelling', failed: true })
        },
      })
    },
    skip: (pending: AuthorizationPendingTeam) => run(async () => {
      setState({ kind: 'working', team: null })
      const next = await addTeam.mutateAsync({ requestId, skip: pending.teamRef })
      await advance(next.remaining)
    }),
    state,
  }
}
