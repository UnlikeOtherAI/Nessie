import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CreateCustomerDialog } from '../../components/features/comms/CreateCustomerDialog'
import { SidebarMenu } from '../../components/shared/sidebar-menu'
import { useContactCounts } from '../../facades/comms-contacts/hooks'
import { useCommsCounts, useCommsOverviewLifecycle, useCommsTeamOpenCounts } from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'
import { buildClientsMenuModel } from './clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from './clients-menu/useClientsMenuExpansion'

/**
 * The Clients menu: what the section knows, handed to the one sidebar menu as
 * a model. On a phone this menu is the Clients tab's page, and its scroller
 * is the one the native shells clear their tab bar and compose button below,
 * as they do the Channels list, so its last rows stay reachable.
 */
export const CommsSidebarNav = () => {
  const { pathname, search } = useLocation()
  const [creating, setCreating] = useState(false)
  const { t: comms } = useTranslation('comms')
  const { t: savedReplies } = useTranslation('commsSavedReplies')
  const counts = useCommsCounts()
  const { endpoints, teams } = useCommsTeams()
  const { contactsExpanded, controller, inboxExpanded } = useClientsMenuExpansion()
  // A team's count is read while its row is on screen: under an open Inbox,
  // and only where there is more than one team to tell apart.
  const teamsListed = inboxExpanded && teams.length > 1
  const teamOpenCounts = useCommsTeamOpenCounts(teamsListed ? teams.map((team) => team.id) : [])
  // Contacts' rows are read while they are on screen. The stages are the
  // list's own team's, or the one team with a CRM; the server decides which.
  const contactCounts = useContactCounts('', contactsExpanded)
  const stageTeam = pathname === '/comms/customers' ? new URLSearchParams(search).get('team') ?? '' : ''
  const lifecycle = useCommsOverviewLifecycle(stageTeam, contactsExpanded)

  return (
    <>
      <SidebarMenu
        expansion={controller}
        model={buildClientsMenuModel({
          accounts: endpoints.filter((endpoint) => endpoint.canRead),
          contactCounts: contactCounts.data,
          counts: counts.data,
          lifecycle: lifecycle.data?.state === 'ready'
            ? { stages: lifecycle.data.stages, teamId: lifecycle.data.teamId } : null,
          onCreateContact: () => setCreating(true),
          pathname,
          search,
          t: { comms, savedReplies },
          teamOpenCounts,
          teams,
        })}
      />
      {creating ? <CreateCustomerDialog onClose={() => setCreating(false)} teamId={stageTeam} /> : null}
    </>
  )
}
