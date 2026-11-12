import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { isAdminRole } from '@nessie/schemas'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import { pendingCreation } from '../../facades/team/provisioning'
import { teamsFromMe } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { CreateTeamDialog } from './CreateTeamDialog'

const TeamCreationContext = createContext<(() => void) | null>(null)

/** Rail, phone header and native menu open one shell-owned creation surface. */
export const TeamCreationProvider = ({ children }: { children: ReactNode }) => {
  const { me } = useAuthSession()
  const { data: organization } = useCurrentOrganization()
  const context = useTeamContentContext()
  const [open, setOpen] = useState(false)
  const show = useCallback(() => setOpen(true), [])
  const close = useCallback(() => setOpen(false), [])
  const active = teamsFromMe(me).find(team => team.active || team.teamId === me?.context.teamId)
  useEffect(() => { setOpen(Boolean(pendingCreation(context))) }, [context])

  return <TeamCreationContext.Provider value={show}>
    {children}
    <CreateTeamDialog key={context.generation} open={open} onClose={close}
      canCreateTeam={isAdminRole(organization?.role) && Boolean(active?.uoaTeam)}
      organizationName={active?.orgName ?? null} />
  </TeamCreationContext.Provider>
}

export const useOpenTeamCreation = (): (() => void) => {
  const open = useContext(TeamCreationContext)
  if (!open) throw new Error('Team creation requires the shell TeamCreationProvider.')
  return open
}
