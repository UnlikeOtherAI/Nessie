import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { Suspense, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { mailboxProblem, mailboxProblemStatus } from '../../facades/mail/mailbox-problem'
import { SidebarMenu } from '../../components/shared/sidebar-menu'
import { lazyDoorway, preloadWhenIdle } from '../../hooks/lazy-doorway'
import { useContactLists } from '../../facades/comms-contact-lists/hooks'
import { useContactCounts } from '../../facades/comms-contacts/hooks'
import {
  useCommsAccountAttention, useCommsCounts, useCommsOverviewLifecycle, useCommsStages,
  useCommsTeamOpenCounts,
} from '../../facades/comms/overview'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { useCommsTeams } from '../../facades/comms/teams'
import { commsReadAccessDenied, retainCommsReadAfterError } from '../../facades/comms/refresh'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { useClientsSmsNumbers } from '../../facades/comms/clients-sms'
import { useConnectedMailAccounts } from '../../facades/mail/hooks'
import { useOutboxSummary } from '../../facades/comms/outbox'
import { useCalendarDirectory } from '../../facades/team-calendar/nessie-calendars'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { salesStageText } from '../../facades/comms/sales-stage-text'
import { buildClientsMenuModel, type ClientsMenuStageState } from './clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from './clients-menu/useClientsMenuExpansion'
import { useOpenMailSettings } from '../../components/shared/useOpenMailSettings'
import { useMailboxOrder } from './clients-menu/useMailboxOrder'
import { commsContactsPath } from './comms-menu'
import { isReactNativeWebView } from '../../lib/native-shell'
import { withNativeFinanceDoorway } from './clients-menu/native-finance-doorway'

// The menu's dialogs stay out of the first download (docs/standards/admin/first-load.md).
const AddContactsDialog = lazyDoorway(() => import('../../components/features/comms/add-contacts/AddContactsDialog')
  .then((module) => module.AddContactsDialog))
const contactListDialogs = () => import('../../components/features/comms/contacts/ContactListDialogs')
const NewListDialog = lazyDoorway(() => contactListDialogs().then((module) => module.NewListDialog))
const DeleteListDialog = lazyDoorway(() => contactListDialogs().then((module) => module.DeleteListDialog))
const AddChannelDialog = lazyDoorway(() => import('../../components/features/comms/AddChannelDialog')
  .then((module) => module.AddChannelDialog))

/**
 * The Clients menu: what the section knows, handed to the one sidebar menu as
 * a model. On a phone this menu is the Clients tab's page, and its scroller
 * is the one the native shells clear their tab bar and compose button below,
 * as they do the Channels list, so its last rows stay reachable.
 */
const NO_OUTBOX_COUNTS = { scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 } as const

/** The menu's dialog never holds an import: one that is staged moves to the Contacts page. */
const noImportToForget = () => undefined

export const CommsSidebarNav = () => {
  const sectionFeatures = useSectionFeatures()
  const { pathname, search } = useLocation()
  const navigate = useOpenRoute()
  // Which list dialog is open: a new list, or one of the team's being deleted. A list is renamed on its page.
  const [listDialog, setListDialog] = useState<{ id?: string; kind: 'delete' | 'new' } | null>(null)
  const [addingChannel, setAddingChannel] = useState(false)
  // Stays mounted once loaded, so closing still plays the dialog's exit.
  const [channelDialogLoaded, setChannelDialogLoaded] = useState(false)
  const { t: comms } = useTranslation('comms')
  const { t: mail } = useTranslation('mailConnections')
  const { t: finance } = useTranslation('finance')
  const { t: shell } = useTranslation('shell')
  // The reader's Calendars: their own accounts and the calendars kept in Nessie they may read.
  const { me } = useAuthSession()
  const calendarDirectory = useCalendarDirectory(me?.context.teamId ?? null)
  const channelOptions = useCommsEndpoints(addingChannel)
  const counts = useCommsCounts()
  const { endpoints, teams } = useCommsTeams()
  const { recordsExpanded, controller, inboxExpanded } = useClientsMenuExpansion()
  // A team's count is read while its row is on screen: under an open Inbox,
  // and only where there is more than one team to tell apart.
  const teamsListed = inboxExpanded && teams.length > 1
  const teamOpenCounts = useCommsTeamOpenCounts(teamsListed ? teams.map((team) => team.id) : [])
  // Merge suggestions remain visible when Contacts is folded. The stages are the
  // list's own team's, or the one team with a CRM; the server decides which.
  const contactCounts = useContactCounts('')
  // Nobody is "not in the CRM yet" until the selected team has a CRM to be in.
  const authorities = useCustomerAuthorities()
  const hasCrm = (authorities.data?.authorities.length ?? 0) > 0
  const lists = useContactLists()
  const dialogList = lists.data?.find((list) => list.id === listDialog?.id)
  const onContacts = pathname === '/comms/customers'
  const onList = (id: string) => onContacts && new URLSearchParams(search).get('list') === id
  const [adding, setAdding] = useState(false)
  // On the Contacts page the page's own dialog is asked for, once. Anywhere
  // else the dialog opens over the screen the person is on, so adding one
  // contact does not cost them their place.
  const addContacts = () => {
    if (!onContacts) { setAdding(true); return }
    const params = new URLSearchParams(search)
    params.set('add', '1')
    void navigate(`/comms/customers?${params.toString()}`)
  }
  // An import is the Contacts page's to hold: its address keeps the import
  // across a reload. The moment one is staged here, it carries on there.
  const continueOnContacts = (importId: string) => {
    setAdding(false)
    void navigate(`/comms/customers?${new URLSearchParams({ importId, view: 'people' }).toString()}`)
  }
  const stageTeam = pathname === '/comms/customers' ? new URLSearchParams(search).get('team') ?? '' : ''
  const recordStages = useCommsStages(stageTeam, recordsExpanded)
  const lifecycle = useCommsOverviewLifecycle(stageTeam, recordsExpanded)
  const recordStageCounts = new Map(lifecycle.data?.state === 'ready'
    ? lifecycle.data.stages.map((stage) => [stage.key, stage.count]) : [])
  const accounts = endpoints.filter((endpoint) => endpoint.canRead)
  const attention = useCommsAccountAttention(accounts.length > 0)
  const stageState = (query: ReturnType<typeof useCommsStages>, enabled: boolean):
  ClientsMenuStageState | undefined => {
    if (!enabled) return undefined
    if (commsReadAccessDenied(query)) return { status: 'denied', message: comms('dashboard.lifecycle.denied') }
    const retainRows = query.data?.state === 'ready' && retainCommsReadAfterError(query)
    if (query.isError) return {
      status: 'error', message: comms(retainRows ? 'dashboard.lifecycle.refreshFailed' : 'dashboard.lifecycle.error'),
      retryLabel: comms('dashboard.lifecycle.retry'),
      onRetry: () => { void query.refetch() },
      retainRows,
    }
    return query.isPending ? { status: 'loading', label: comms('dashboard.lifecycle.loading') } : undefined
  }
  // The Outbox section is always drawn: its home says what it is for before any agent has prepared a message.
  const outbox = useOutboxSummary(true, pathname.startsWith('/comms/outbox') && new URLSearchParams(search).get('mine') === 'true')
  const visibleSummary = commsReadAccessDenied(outbox) ? undefined : outbox.data
  const salesStageState: ClientsMenuStageState | undefined = commsReadAccessDenied(outbox)
    ? { status: 'denied', message: comms('dashboard.lifecycle.denied') }
    : outbox.isError || outbox.data?.lifecycleUnavailable ? { status: 'error', message: comms('dashboard.lifecycle.error'),
      retryLabel: comms('dashboard.lifecycle.retry'), onRetry: () => { void outbox.refetch() },
      retainRows: retainCommsReadAfterError(outbox) }
    : outbox.isPending || outbox.data?.lifecycleReady === false
      ? { status: 'loading', label: comms('dashboard.lifecycle.loading') } : undefined
  const { t: outboxT } = useTranslation('commsOutbox')
  const localStages = (stages: NonNullable<typeof visibleSummary>['lifecycle']) =>
    stages?.map(stage => ({ ...stage, label: salesStageText(outboxT, stage, 'label') })) ?? []
  const waitingForRollout = visibleSummary?.lifecycleReady === false && !visibleSummary.lifecycleUnavailable
  const emptyOutbox = visibleSummary && Object.entries(visibleSummary.counts).every(([status, count]) => status === 'skipped' || count === 0)
  const personalSms = useClientsSmsNumbers('personal')
  const mailAccounts = useConnectedMailAccounts()
  const mailboxOrder = useMailboxOrder()
  const openMailboxSettings = useOpenMailSettings()
  // The menu's model gives an action a press and nothing to hover or focus, so
  // its dialogs are fetched once the menu is up and the browser is idle.
  useEffect(() => { preloadWhenIdle(AddContactsDialog, NewListDialog, DeleteListDialog, AddChannelDialog) }, [])

  return (
    <>
      <SidebarMenu
        expansion={controller}
        model={withNativeFinanceDoorway(buildClientsMenuModel({
          accounts,
          accountAttention: Object.fromEntries((attention.data ?? []).map((row) => [row.endpointId, row.count])),
          calendars: {
            accounts: calendarDirectory.data?.accounts ?? [],
            calendars: calendarDirectory.data?.calendars ?? [],
            labels: { overview: shell('sidebar.calendarOverview'), title: shell('sidebar.calendars'),
              unnamed: shell('sidebar.calendarOwn') },
            readerId: me?.user.id ?? null,
          },
          contactCounts: contactCounts.data,
          counts: counts.data,
          hasCrm,
          inboxStages: { stages: localStages(visibleSummary?.inboxLifecycle) },
          inboxStageState: waitingForRollout && counts.isSuccess && counts.data.all === 0 ? undefined : salesStageState,
          recordsStageState: stageState(recordStages, recordsExpanded),
          lifecycle: recordStages.data?.state === 'ready'
            ? { stages: recordStages.data.stages.map((stage) => ({
                ...stage, count: recordStageCounts.get(stage.key),
              })), teamId: recordStages.data.teamId } : null,
          personalSms: personalSms.isError ? [] : personalSms.data,
          mailboxes: mailAccounts.data?.map((account) => {
            const problem = mailboxProblem(account)
            return { ...account, problem: problem ? mailboxProblemStatus(problem, mail) : undefined }
          }),
          mailboxMoveLabels: { up: outboxT('sales.up'), down: outboxT('sales.down') },
          mailboxOrder: mailboxOrder.order,
          onReorderMailboxes: mailboxOrder.reorder,
          onMailboxSettings: openMailboxSettings,
          onAddChannel: () => { setChannelDialogLoaded(true); setAddingChannel(true) },
          lists: lists.data,
          onCreateContact: addContacts,
          onCreateList: () => setListDialog({ kind: 'new' }),
          onDeleteList: (id) => setListDialog({ id, kind: 'delete' }),
          outbox: { counts: visibleSummary?.counts ?? NO_OUTBOX_COUNTS,
            stageState: waitingForRollout && emptyOutbox ? undefined : salesStageState,
            t: outboxT, stages: localStages(visibleSummary?.lifecycle), lifecycleLabel: comms('navigation.lifecycle') },
          pathname,
          search,
          t: { comms },
          teamOpenCounts,
          teams,
        }), isReactNativeWebView() && sectionFeatures.enabled('finance'), finance('title'))}
      />
      {adding ? (
        <Suspense fallback={null}>
          <AddContactsDialog
            importId={null}
            onBatchId={continueOnContacts}
            onClose={() => setAdding(false)}
            onOpenList={(id) => { setAdding(false); void navigate(commsContactsPath({ list: id, view: 'people' })) }}
            onReset={noImportToForget}
            open={!onContacts}
          />
        </Suspense>
      ) : null}
      {listDialog?.kind === 'new' ? (
        <Suspense fallback={null}>
          <NewListDialog lists={lists.data ?? []} onClose={() => setListDialog(null)}
            onCreated={(id) => void navigate(commsContactsPath({ list: id, view: 'people' }))} />
        </Suspense>
      ) : null}

      {listDialog?.kind === 'delete' && dialogList ? (
        <Suspense fallback={null}>
          <DeleteListDialog list={dialogList} onClose={() => setListDialog(null)}
            // The list on screen is gone: its page would say so, so go to everyone instead.
            onDeleted={() => { if (onList(dialogList.id)) void navigate(commsContactsPath({ view: 'people' })) }} />
        </Suspense>
      ) : null}
      {channelDialogLoaded ? (
        <Suspense fallback={null}>
          <AddChannelDialog availableMailboxes={channelOptions.data?.availableMailboxes ?? []}
            onClose={() => setAddingChannel(false)} open={addingChannel} />
        </Suspense>
      ) : null}
    </>
  )
}
