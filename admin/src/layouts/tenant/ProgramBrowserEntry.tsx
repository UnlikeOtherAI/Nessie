import { lazy, Suspense } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { TeamEntryFailure } from '../../components/primitives/TeamEntryFailure'
import { signInContinuationState } from '../../navigation/sign-in-continuation'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EntryHold } from '../../providers/EntryStageProvider'
import { TeamQueryProvider } from '../../providers/TeamQueryProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { hasProgramTeamBinding, programApprovalTeam } from '../../lib/program-approval-team'
import { HostedBrowserEntry } from './HostedBrowserEntry'

const AuthorizeProgramDialog = lazy(() => import('../../components/features/paired-agents/AuthorizeProgramDialog')
  .then(module => ({ default: module.AuthorizeProgramDialog })))

export const ProgramBrowserEntry = ({ requestId }: { requestId: string }) => {
  const location = useLocation()
  const { me, sessionState, startupSettled, incomingEntry } = useAuthSession()
  const context = useTeamContentContext()
  const navigate = useOpenRoute()
  if (sessionState === 'bootstrap') return <Navigate to="/bootstrap" replace />
  if (sessionState === 'loading' || startupSettled === false || incomingEntry?.isPending()) return <EntryHold />
  if (!me || sessionState !== 'authenticated') {
    return <Navigate to="/login" state={signInContinuationState(location)} replace />
  }
  if (!context.key) return <EntryHold />
  const searchParams = new URLSearchParams(location.search)
  const target = programApprovalTeam({ pathname: location.pathname, searchParams })
  const current = me.auth.providerType === 'uoa' ? me.uoaTeams?.find(team => team.active) : me.context
  if (hasProgramTeamBinding(searchParams) && (!target || current?.organizationId !== target.organizationId
    || current?.teamId !== target.teamId)) {
    return <TeamEntryFailure onRetry={() => window.location.reload()} />
  }
  const openPrograms = () => { void navigate('/settings/security?tab=programs', { replace: true }) }
  return <HostedBrowserEntry>
    <TeamQueryProvider key={context.generation} realtime={false}>
      <Suspense fallback={<EntryHold />}>
        <AuthorizeProgramDialog key={requestId} requestId={requestId}
          onClose={openPrograms} standalone />
      </Suspense>
    </TeamQueryProvider>
  </HostedBrowserEntry>
}
