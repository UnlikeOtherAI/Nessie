import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CreateCustomerDialog } from '../../components/features/comms/CreateCustomerDialog'
import { NewListDialog } from '../../components/features/comms/contacts/NewListDialog'
import { ConnectMailboxDialog } from '../../components/features/connected-mail/ConnectMailboxDialog'
import { mailboxProblem, mailboxProblemStatus } from '../../components/features/connected-mail/mailbox-problem'
import { SidebarMenu } from '../../components/shared/sidebar-menu'
import { useContactCounts } from '../../facades/comms-contacts/hooks'
import {
  useCommsCounts, useCommsOverviewLifecycle, useCommsStageCounts, useCommsTeamOpenCounts,
} from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'
import { useConnectedMailAccounts } from '../../facades/mail/hooks'
import { buildClientsMenuModel } from './clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from './clients-menu/useClientsMenuExpansion'
import { useMailboxOrder } from './clients-menu/useMailboxOrder'

/**
 * The Clients menu: what the section knows, handed to the one sidebar menu as
 * a model. On a phone this menu is the Clients tab's page, and its scroller
 * is the one the native shells clear their tab bar and compose button below,
 * as they do the Channels list, so its last rows stay reachable.
 */
export const CommsSidebarNav = () => {
  const { pathname, search } = useLocation()
  const [creating, setCreating] = useState(false)
  const [creatingList, setCreatingList] = useState(false)
  const [connectingMailbox, setConnectingMailbox] = useState(false)
  const { t: comms } = useTranslation('comms')
  const { t: mail } = useTranslation('mailConnections')
  const counts = useCommsCounts()
  const { endpoints, teams } = useCommsTeams()
  const { contactsExpanded, controller, inboxExpanded } = useClientsMenuExpansion()
  // A team's count is read while its row is on screen: under an open Inbox,
  // and only where there is more than one team to tell apart.
  const teamsListed = inboxExpanded && teams.length > 1
  const teamOpenCounts = useCommsTeamOpenCounts(teamsListed ? teams.map((team) => team.id) : [])
  // Merge suggestions remain visible when Contacts is folded. The stages are the
  // list's own team's, or the one team with a CRM; the server decides which.
  const contactCounts = useContactCounts('')
  const stageTeam = pathname === '/comms/customers' ? new URLSearchParams(search).get('team') ?? '' : ''
  const lifecycle = useCommsOverviewLifecycle(stageTeam, contactsExpanded)
  // The Inbox's stage queues are the selected team's CRM stages, read while
  // the Inbox is open and has an account to hold conversations; their counts
  // only once there are stages to count.
  const accounts = endpoints.filter((endpoint) => endpoint.canRead)
  const stagesListed = inboxExpanded && accounts.length > 0
  const inboxLifecycle = useCommsOverviewLifecycle('', stagesListed)
  const inboxStageList = stagesListed && inboxLifecycle.data?.state === 'ready' ? inboxLifecycle.data.stages : null
  const stageCounts = useCommsStageCounts('', Boolean(inboxStageList?.length))
  const openInStage = new Map(stageCounts.data?.state === 'ready'
    ? stageCounts.data.stages.map((stage) => [stage.key, stage.count] as const) : [])
  // The Mailboxes section is drawn for a reader with a mailbox of their own.
  const mailAccounts = useConnectedMailAccounts()
  const mailboxOrder = useMailboxOrder()

  return (
    <>
      <SidebarMenu
        expansion={controller}
        model={buildClientsMenuModel({
          accounts,
          contactCounts: contactCounts.data,
          counts: counts.data,
          inboxStages: inboxStageList
            ? { stages: inboxStageList.map((stage) => ({ ...stage, count: openInStage.get(stage.key) })) }
            : null,
          lifecycle: lifecycle.data?.state === 'ready'
            ? { stages: lifecycle.data.stages, teamId: lifecycle.data.teamId } : null,
          mailboxes: mailAccounts.data?.map((account) => {
            const problem = mailboxProblem(account)
            return { ...account, problem: problem ? mailboxProblemStatus(problem, mail) : undefined }
          }),
          mailboxOrder: mailboxOrder.order,
          onReorderMailboxes: mailboxOrder.reorder,
          onConnectMailbox: () => setConnectingMailbox(true),
          onCreateContact: () => setCreating(true),
          onCreateList: () => setCreatingList(true),
          // Lists are drawn once the server keeps them; until then no row
          // exists for these to act on.
          onDeleteList: () => undefined,
          onRenameList: () => undefined,
          pathname,
          search,
          t: { comms },
          teamOpenCounts,
          teams,
        })}
      />
      {creating ? <CreateCustomerDialog onClose={() => setCreating(false)} /> : null}
      <NewListDialog existingNames={[]} onClose={() => setCreatingList(false)} onCreate={() => Promise.resolve('')}
        open={creatingList} />
      <ConnectMailboxDialog onClose={() => setConnectingMailbox(false)} open={connectingMailbox} />
    </>
  )
}
