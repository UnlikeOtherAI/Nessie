import { LifecycleStageSelect } from '../../components/features/comms/crm-records/LifecycleStageSelect'
import { useCrmRecordSchema } from '../../facades/comms-crm/records'
import { ApiClientError } from '@nessie/client-core'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { AddContactsDialog } from '../../components/features/comms/add-contacts/AddContactsDialog'
import {
  AddToListDialog, DeleteListDialog,
} from '../../components/features/comms/contacts/ContactListDialogs'
import {
  contactRowRecordId, ContactsTable, type ContactRowAction,
} from '../../components/features/comms/contacts/ContactsTable'
import { CustomerRecordsView } from '../../components/features/comms/CustomerRecordsView'
import { SuggestionsView } from '../../components/features/comms/contacts/SuggestionsView'
import { FilterChipList, type FilterChip } from '../../components/features/comms/FilterChipList'
import { EmptyState } from '../../components/shared/EmptyState'
import { Select } from '../../components/shared/FormControls'
import { ListToolbar } from '../../components/shared/ListToolbar'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  useContactLists, useRemoveContactListMembers, useRenameContactList,
} from '../../facades/comms-contact-lists/hooks'
import { useContactList } from '../../facades/comms-contacts/hooks'
import { crmFieldsPath } from '../../facades/comms-crm/records'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useCommsOverviewLifecycle } from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'
import { commsContactsPath } from '../../layouts/admin-shell/comms-menu'
import { useTitleRename } from '../../hooks/useTitleRename'
import { useConsumedIntent } from '../../navigation/intent'
import { useToasts } from '../../providers/ToastProvider'

/** The list's own paging parameters, cleared whenever what it lists changes. */
const PAGING = ['cursor', 'direction', 'page', 'trail']
const SEARCH_DELAY_MS = 300
type Criterion = 'team' | 'stage' | 'endpoint'

/**
 * Contacts (docs/plans/2026-09-28-comms/contact-identities/surfaces.md §2):
 * everyone who has written to a connected channel, one row per person across
 * their channels; live CRM records, optionally in a lifecycle stage; one of the
 * team's lists; or merge suggestions. Its view, list, search, filters, sort and
 * page are the URL, written with replace. Add contacts is its one way to bring
 * people in, and holds an import across a reload by the id in the address.
 */
export const CommsContactsPage = () => {
  const { t } = useTranslation('commsCrm')
  const { t: tComms } = useTranslation('comms')
  const { t: tNewsletter } = useTranslation('commsNewsletter')
  const [params, setParams] = useSearchParams()
  const {
    canAddChannel,
    canConfigureCrm,
    endpoints,
    isLoading: teamsLoading,
    teams: contactTeams,
  } = useCommsTeams()
  const authorities = useCustomerAuthorities()
  const { me } = useAuthSession()
  const recordTeams = (authorities.data?.teams ?? []).filter((team) =>
    authorities.data?.authorities.some((authority) => authority.teamId === team.id),
  )
  const view =
    params.get('view') === 'suggestions'
      ? 'suggestions'
      : params.get('view') === 'records'
        ? 'records'
        : 'all'
  const teams = view === 'records' ? recordTeams : contactTeams
  // Adding, importing and fields all write to the active team's CRM — never
  // to the directory filter's — so without one chosen for that team the
  // controls would open onto a refusal, and they wait. Another team's CRM
  // does not count.
  const activeTeamId = me?.context.teamId ?? ''
  const activeTeam = authorities.data?.teams.find((team) => team.id === activeTeamId)
  const activeAuthority = authorities.data?.authorities.find((row) => row.teamId === activeTeamId)
  const lifecycleSchema = useCrmRecordSchema(view === 'all' && activeAuthority
    ? { kind: 'contacts', provider: activeAuthority.provider, teamId: activeTeamId } : null)
  const hasCrm = recordTeams.some((team) => team.id === activeTeamId)
  const canConfigureActive = activeTeam?.canConfigure ?? false
  const { pushToast } = useToasts()
  const lists = useContactLists()
  const removeFromList = useRemoveContactListMembers()
  // An import the address still refers to opens the dialog onto it; so does a link that asks for it.
  const [adding, setAdding] = useState(() => Boolean(params.get('importId')))
  // Keyed on the arrival, not its value: each link opens the dialog once, and closing it stays closed.
  const { serial: addArrival } = useConsumedIntent('add')
  useEffect(() => {
    if (addArrival > 0) setAdding(true)
  }, [addArrival])
  const [deleting, setDeleting] = useState(false)
  const [listing, setListing] = useState<{ name: string; recordId: string } | null>(null)
  const writeImportId = useCallback((id: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (id) next.set('importId', id)
        else next.delete('importId')
        return next
      },
      { replace: true },
    ), [setParams])
  const resetImport = useCallback(() => writeImportId(null), [writeImportId])
  const closeAdding = useCallback(() => setAdding(false), [])
  const navigate = useNavigate()
  // A finished import's list: its page replaces whatever was on screen, the import's id with it.
  const openListPage = (id: string) => {
    setAdding(false)
    void navigate(commsContactsPath({ list: id, view: 'all' }))
  }

  // A linked team is trusted until the team list arrives; after that an unknown one reads as every team.
  const named = params.get('team')
  const teamId = named && (teamsLoading || teams.some((team) => team.id === named)) ? named : ''
  // A list is its members and nothing narrower: the server takes no stage, account or search with one.
  const listId = view === 'all' ? (params.get('list') ?? '') : ''
  const openList = listId ? lists.data?.find((row) => row.id === listId) ?? null : null
  const listGone = Boolean(listId) && lists.isSuccess && !openList
  // The list on screen is renamed by pressing its name; a name the team already uses is refused there.
  const renameList = useRenameContactList()
  const listTitle = useTitleRename(openList?.name ?? '', (name) => renameList.mutateAsync({ id: listId, name }))
  const nameTaken = listTitle.autosave.error instanceof ApiClientError
    && listTitle.autosave.error.code === 'CONTACT_LIST_NAME_TAKEN'
  const listStatus = openList ? (
    <SaveStatus
      error={nameTaken ? t('lists.new.taken', { name: listTitle.refused ?? '' }) : t('lists.rename.failed')}
      {...(nameTaken ? {} : { onRetry: listTitle.autosave.retry })}
      state={listTitle.autosave.state}
    />
  ) : null
  const stage = view === 'all' && !listId ? (params.get('stage') ?? '') : ''
  const endpointId = view === 'all' && !listId ? (params.get('endpoint') ?? '') : ''
  const q = listId ? '' : params.get('q') ?? ''
  const sort = params.get('sort') === 'name' ? 'name' : 'lastSeen'
  const lifecycle = useCommsOverviewLifecycle(teamId || activeTeamId, view === 'all')
  const stages = lifecycle.data?.state === 'ready' ? lifecycle.data : null
  // A stage belongs to one team's CRM: the named team, else the one the read answered for.
  const stageTeam = teamId || stages?.teamId || ''
  const noAuthority = Boolean(stage) && lifecycle.data?.state === 'not_configured'
  const list = useContactList(
    { endpointId, listId, q, sort, stage, teamId: listId ? '' : stage ? stageTeam : teamId },
    view === 'all' && !noAuthority && !listGone && (!stage || Boolean(stageTeam)),
  )
  const [draft, setDraft] = useState(q)
  const [syncedQ, setSyncedQ] = useState(q)
  if (syncedQ !== q) {
    setSyncedQ(q)
    setDraft(q)
  }

  const update = (values: Record<string, string | null>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        for (const [key, value] of Object.entries(values)) {
          if (value === null || value === '') next.delete(key)
          else next.set(key, value)
        }
        for (const key of PAGING) next.delete(key)
        return next
      },
      { replace: true },
    )

  useEffect(() => {
    if (draft.trim() === q) return undefined
    const timer = window.setTimeout(() => update({ q: draft.trim() || null }), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
    // `update` is rebuilt every render; the search is written when the draft settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, q])

  const chips: Array<FilterChip<Criterion>> = []
  if (teamId && teams.length > 1) {
    chips.push({
      key: 'team',
      label: t('contacts.chips.team', { name: teams.find((team) => team.id === teamId)?.name ?? '' }),
    })
  }
  if (endpointId) {
    chips.push({
      key: 'endpoint',
      label: t('contacts.chips.endpoint', {
        name:
          endpoints.find((endpoint) => endpoint.id === endpointId)?.label ??
          t('contacts.chips.unknownAccount'),
      }),
    })
  }
  const filtered = Boolean(q || endpointId || stage)
  // What a row offers beyond opening it: leaving the list on screen, or joining one.
  const rowAction: ContactRowAction | undefined = openList ? {
    applies: (row) => contactRowRecordId(row) !== null,
    label: t('lists.remove'),
    onPress: (row, name) => {
      const recordId = contactRowRecordId(row)
      if (recordId) removeFromList.mutate({ id: openList.id, recordIds: [recordId] }, {
        onError: () => pushToast({ body: t('lists.removeFailed', { name }), title: openList.name }),
      })
    },
  } : hasCrm && !listId ? {
    applies: (row) => contactRowRecordId(row) !== null,
    label: t('lists.addOne.action'),
    onPress: (row, name) => {
      const recordId = contactRowRecordId(row)
      if (recordId) setListing({ name, recordId })
    },
  } : undefined

  const empty = listId ? (
    listGone ? (
      <EmptyState action={(
        <Link className="admin-button admin-button-secondary admin-button-compact" to={commsContactsPath({ view: 'all' })}>
          {t('lists.openAll')}
        </Link>
      )}>{t('lists.gone')}</EmptyState>
    ) : (
      // An empty list has one thing to do, and the empty state says it.
      <EmptyState action={hasCrm && openList ? (
        <button className="admin-button admin-button-primary admin-button-compact" onClick={() => setAdding(true)} type="button">
          {t('lists.addTo', { list: openList.name })}
        </button>
      ) : undefined}>{t('lists.empty')}</EmptyState>
    )
  ) : noAuthority ? (
    <EmptyState
      action={
        canConfigureCrm ? (
          <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/crm-settings">
            {tComms('dashboard.lifecycle.setUp')}
          </Link>
        ) : undefined
      }
    >
      {canConfigureCrm
        ? tComms('dashboard.lifecycle.notConfigured')
        : `${tComms('dashboard.lifecycle.notConfigured')} ${tComms('dashboard.lifecycle.askAdmin')}`}
    </EmptyState>
  ) : stage && !stageTeam && lifecycle.data?.state === 'needs_team' ? (
    <EmptyState>{tComms('dashboard.lifecycle.needsTeam')}</EmptyState>
  ) : filtered ? (
    <EmptyState>{t('contacts.noMatch')}</EmptyState>
  ) : (
    // No contact yet: the way to get one is a channel somebody writes to, or
    // adding a person by hand once there is somewhere to keep them.
    <EmptyState
      action={
        hasCrm ? (
          <button className="admin-button admin-button-primary admin-button-compact"
            onClick={() => setAdding(true)} type="button">
            {t('add.title')}
          </button>
        ) : canAddChannel ? (
          <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/dashboard">
            {t('contacts.connectChannel')}
          </Link>
        ) : undefined
      }
    >
      {t('contacts.empty')}
    </EmptyState>
  )

  const toolbar = (
    <>
      {listId ? (
        // A list is read whole: it has a size, and nothing to narrow it by.
        list.total || listTitle.autosave.state !== 'idle' ? (
          <ListToolbar count={list.total ? t('contacts.count', { count: list.total }) : undefined}>
            {listStatus}
          </ListToolbar>
        ) : null
      ) : teams.length > 1 || view !== 'suggestions' ? (
        <ListToolbar
          count={
            view === 'all' && !stage && list.total ? t('contacts.count', { count: list.total }) : undefined
          }
          search={
            view !== 'suggestions' && !stage
              ? {
                  label: t('contacts.search'),
                  onChange: setDraft,
                  placeholder: t('contacts.searchPlaceholder'),
                  value: draft,
                }
              : undefined
          }
        >
          {teams.length > 1 ? (
            <Select
              aria-label={t('contacts.team')}
              onChange={(event) => update({ team: event.target.value || null, stage: null })}
              size="compact"
              value={teamId}
            >
              <option value="">{t('contacts.allTeams')}</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </Select>
          ) : null}
          {view === 'all' && stages ? <LifecycleStageSelect emptyLabel={t('lifecycle.all')} options={stages.stages.map((row) => ({
            ...row, value: row.key,
          }))} onChange={(value) => update({ stage: value || null, team: stages.teamId })}
            schema={lifecycleSchema.data?.teamId === stages.teamId ? lifecycleSchema.data : undefined}
            value={stage} variant="filter" /> : null}
          {view === 'all' && !stage ? (
            <Select
              aria-label={t('contacts.sort.label')}
              onChange={(event) => update({ sort: event.target.value === 'name' ? 'name' : null })}
              size="compact"
              value={sort}
            >
              <option value="lastSeen">{t('contacts.sort.lastSeen')}</option>
              <option value="name">{t('contacts.sort.name')}</option>
            </Select>
          ) : null}
          {view !== 'suggestions' && hasCrm ? (
            <Link className="admin-button admin-button-secondary admin-button-compact"
              to={crmFieldsPath('contacts', teamId)}>
              {t('fields.title')}
            </Link>
          ) : null}
        </ListToolbar>
      ) : null}
      {listId ? null : <FilterChipList chips={chips} onRemove={(key) => update({ [key]: null })} />}
    </>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={
          view === 'suggestions' || listGone ? undefined : [
            ...(hasCrm ? [{
              id: 'add-contacts',
              label: t('add.title'),
              onSelect: () => setAdding(true),
              primary: true,
              priority: 100,
            }] : []),
            // The list on screen is deleted here as well as from its sidebar row, which a phone
            // does not show beside the list; its name is renamed by pressing it.
            ...(openList ? [
              // A list is who a newsletter goes to: the door opens New campaign with this list chosen.
              {
                href: `/comms/newsletter?new=1&list=${encodeURIComponent(openList.id)}`, id: 'newsletter-to-list',
                kind: 'link' as const, label: tNewsletter('door.sendToList'), priority: 60,
              },
              // A form is how a list fills itself: the door opens New signup form with this list chosen.
              {
                href: `/comms/newsletter?tab=forms&newForm=1&list=${encodeURIComponent(openList.id)}`,
                id: 'signup-form-for-list', kind: 'link' as const, label: tNewsletter('door.signupForm'), priority: 55,
              },

              { id: 'delete-list', label: t('lists.delete.action'), onSelect: () => setDeleting(true), priority: 10 },
            ] : []),
          ]
        }
        {...(openList ? { rename: { label: t('lists.rename.label'), maxLength: 120, onRename: listTitle.rename } } : {})}
        title={
          view === 'suggestions'
            ? t('suggestions.title')
            : view === 'records'
              ? t('records.title')
              : listId ? (openList ? listTitle.name : t('lists.title')) : t('contacts.title')
        }
      />

      {view === 'suggestions' ? (
          <SuggestionsView teamId={teamId} toolbar={toolbar} />
        ) : view === 'records' ? (
          <CustomerRecordsView action={rowAction} activeHasCrm={hasCrm} canConfigure={canConfigureActive}
            query={q} teamId={teamId} teams={recordTeams} toolbar={toolbar} />
        ) : (
          <>
          <PageBody className="gap-4">
            {toolbar}
            <div className="grid gap-0">
            {list.query.isError && !noAuthority && !listGone ? (
              <EmptyState
                action={
                  <button
                    className="admin-button admin-button-secondary admin-button-compact"
                    onClick={() => void list.query.refetch()}
                    type="button"
                  >
                    {t('contacts.retry')}
                  </button>
                }
              >
                {t('contacts.loadFailed')}
              </EmptyState>
            ) : (
              <ContactsTable
                action={rowAction}
                empty={empty}
                loading={!noAuthority && !listGone && (list.query.isLoading
                  || (Boolean(stage) && lifecycle.isLoading) || (Boolean(listId) && lists.isLoading))}
                rows={noAuthority || listGone ? [] : list.items}
                teams={teams}
              />
            )}
            </div>
          </PageBody>
          <PageFooter>
            {!noAuthority && !listGone && list.items.length > 0 ? (
              <PaginationFooter
                canNext={list.canNext}
                canPrevious={list.canPrevious}
                label={list.label}
                onPageChange={list.onPageChange}
                onPageSizeChange={list.onPageSizeChange}
                page={list.page}
                pageCount={list.pageCount}
                pageSize={list.pageSize}
              />
            ) : null}
          </PageFooter>
          </>
      )}
      <AddContactsDialog
        importId={params.get('importId')}
        initialListId={openList?.id}
        onBatchId={writeImportId}
        onClose={closeAdding}
        onOpenList={openListPage}
        onReset={resetImport}
        open={adding}
      />

      {deleting && openList ? (
        <DeleteListDialog list={openList} onClose={() => setDeleting(false)}
          onDeleted={() => update({ list: null })} />
      ) : null}
      {listing ? (
        <AddToListDialog lists={lists.data ?? []} name={listing.name} onClose={() => setListing(null)}
          recordId={listing.recordId} />
      ) : null}
    </div>
  )
}

export default CommsContactsPage
