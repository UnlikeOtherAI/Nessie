import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertsBell } from '../../src/layouts/admin-shell/AlertsBell'
import { alertKeys } from '../../src/facades/alerts/keys'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { TeamQueryProvider } from '../../src/providers/TeamQueryProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'

const BellDoorway = () => {
  const client = useQueryClient()
  const location = useLocation()
  return <>
    <h1>Invitation alert evaluation</h1>
    <button onClick={() => void client.invalidateQueries({ queryKey: alertKeys.all })}>Refresh invitations</button>
    <output aria-label="Current path">{location.pathname}</output>
    <AlertsBell />
  </>
}

/** Real bell/query/acceptance path; session switching is recorded rather than contacting an IdP. */
export const InvitationPeople = () => {
  const outer = useAuthSession()
  const context = useTeamContentContext()
  const [me, applyMeResponse] = useState(outer.me)
  const [target, setTarget] = useState<{ organizationId: string; teamId: string } | null>(null)
  const session = { ...outer, me, applyMeResponse,
    readCurrentToken: () => 'audit-fixture', refreshAccessToken: async () => 'audit-fixture',
    switchUoaTeam: async (next: { organizationId: string; teamId: string }) => { setTarget(next) },
  } as never
  return <AuthSessionContext.Provider value={session}><ApiClientProvider>
    <TeamQueryProvider key={context.generation}>
      <FocusModeProvider><BellDoorway /></FocusModeProvider>
    </TeamQueryProvider>
    <output aria-label="Accepted target">{target ? JSON.stringify(target) : ''}</output>
  </ApiClientProvider></AuthSessionContext.Provider>
}
