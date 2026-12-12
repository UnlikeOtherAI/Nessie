import { useOpenRoute } from '../../navigation/useOpenRoute'
import { ApiClientError } from '@nessie/client-core'
import type { CommsContactListRow, CommsContactSummary } from '@nessie/schemas'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { lazyDoorway } from '../../lib/lazy-doorway'
import { contactPath } from '../../components/features/comms/contacts/contact-presentation'
import {
  contactRowRecordId, ContactsTable, type ContactRowAction, type ContactsTableTeam,
} from '../../components/features/comms/contacts/ContactsTable'
import type { CreatePersonFor } from '../../components/features/comms/contacts/CreatePersonDialog'
import { PeopleEmpty, type PeopleEmptyReason } from '../../components/features/comms/contacts/PeopleEmpty'
import { LinkSuggestionNote, UnlinkedContactsSection } from '../../components/features/comms/contacts/UnlinkedContacts'

const AddContactsDialog = lazyDoorway(
  () => import('../../components/features/comms/add-contacts/AddContactsDialog')
    .then((module) => ({ default: module.AddContactsDialog })),
)
const AddToListDialog = lazyDoorway(
  () => import('../../components/features/comms/contacts/ContactListDialogs')
    .then((module) => ({ default: module.AddToListDialog })),
)
const DeleteListDialog = lazyDoorway(
  () => import('../../components/features/comms/contacts/ContactListDialogs')
    .then((module) => ({ default: module.DeleteListDialog })),
)
const CreatePersonDialog = lazyDoorway(
  () => import('../../components/features/comms/contacts/CreatePersonDialog')
    .then((module) => ({ default: module.CreatePersonDialog })),
)
const SuggestionsView = lazyDoorway(
  () => import('../../components/features/comms/contacts/SuggestionsView')
    .then((module) => ({ default: module.SuggestionsView })),
)
import { LifecycleStageSelect } from '../../components/features/comms/crm-records/LifecycleStageSelect'
import { FilterChipList, type FilterChip } from '../../components/features/comms/FilterChipList'
import { outreachNewBatchForListPath } from '../../facades/comms/outreach-paths'
import { QueryState } from '../../components/shared/QueryState'
import { Select } from '../../components/shared/FormControls'
import { ListToolbar } from '../../components/shared/ListToolbar'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { SectionLabel } from '../../components/primitives/SectionLabel'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  useContactLists, useRemoveContactListMembers, useRenameContactList,
} from '../../facades/comms-contact-lists/hooks'
import {
  useContactList, useOpenLinkSuggestions, useUnlinkedContactsPreview,
} from '../../facades/comms-contacts/hooks'
import { crmObjectsPath, useCrmCatalog } from '../../facades/comms-crm/profiles'
import { crmFieldsPath, useCrmRecordSchema } from '../../facades/comms-crm/records'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useCommsStages } from '../../facades/comms/overview'
import { retainCommsReadAfterError } from '../../facades/comms/refresh'
import { useCommsTeams } from '../../facades/comms/teams'
import { commsContactsPath, commsContactsView } from '../../layouts/admin-shell/comms-menu'
import { useTitleRename } from '../../hooks/useTitleRename'
import { useConsumedIntent } from '../../navigation/intent'
import { useToasts } from '../../providers/ToastProvider'

/** The list's own paging parameters, cleared whenever what it lists changes. */
const PAGING = ['cursor', 'direction', 'page', 'trail']
const SEARCH_DELAY_MS = 300
type Criterion = 'team' | 'stage' | 'endpoint'

const contactOf = (row: CommsContactListRow): CommsContactSummary | null => row.kind === 'contact' ? row : null

/**
 * People (docs/plans/2026-10-16-clients-people-list.md §1): the CRM's people,
 * each joined to the contact that wrote as them, under the few contacts that
 * are not in the CRM yet; those contacts on their own; a lifecycle stage; one
 * of the team's lists; or merge suggestions. `view=all` and `view=records`
 * are People's older addresses and read as it. View, list, search, filters,
 * sort and page are the URL, written with replace. Add contacts is its one way
 * to bring people in, and holds an import across a reload by the id in the address.
 */
export const CommsContactsPage = () => {
  const { t } = useTranslation('commsCrm')
  const { t: tComms } = useTranslation('comms')
  const { t: tNewsletter } = useTranslation('commsNewsletter')
  const { t: tOutreach } = useTranslation('commsOutreach')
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
  const view = commsContactsView(params.toString())
  // People lists the CRM's people as well as who has written, so its teams are both kinds.
  const peopleTeams: ContactsTableTeam[] = (authorities.data?.teams ?? [])
    .filter((team) => contactTeams.some((row) => row.id === team.id)
      || authorities.data?.authorities.some((authority) => authority.teamId === team.id))
    .map(({ externalTeamId, id, name }) => ({ externalTeamId, id, name }))
  const teams: ContactsTableTeam[] = view === 'people' ? peopleTeams : contactTeams
  // Adding, importing and fields all write to the active team's CRM — never
  // to the directory filter's — so without one chosen for that team the
  // controls would open onto a refusal, and they wait. Another team's CRM
  // does not count.
  const activeTeamId = me?.context.teamId ?? ''
  const activeAuthority = authorities.data?.authorities.find((row) => row.teamId === activeTeamId)
  const recoveryCatalog = useCrmCatalog(activeAuthority
    ? { provider: activeAuthority.provider, teamId: activeAuthority.teamId } : null)
  const lifecycleSchema = useCrmRecordSchema(view === 'people' && activeAuthority
    ? { kind: 'contacts', provider: activeAuthority.provider, teamId: activeTeamId } : null)
  const hasCrm = Boolean(activeAuthority)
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
  const [creating, setCreating] = useState<CreatePersonFor | null>(null)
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
  const navigate = useOpenRoute()
  // A finished import's list: its page replaces whatever was on screen, the import's id with it.
  const openListPage = (id: string) => {
    setAdding(false)
    void navigate(commsContactsPath({ list: id, view: 'people' }))
  }

  // A linked team is trusted until the team list arrives; after that an unknown one reads as every team.
  const named = params.get('team')
  const teamId = named && (teamsLoading || teams.some((team) => team.id === named)) ? named : ''
  // A list is its members and nothing narrower: the server takes no stage, account or search with one.
  const listId = view === 'people' ? (params.get('list') ?? '') : ''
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
  // People or the unlinked, rather than suggestions or one of the team's lists.
  const browsing = view !== 'suggestions' && !listId
  const stage = view === 'people' && !listId ? (params.get('stage') ?? '') : ''
  const endpointId = browsing ? (params.get('endpoint') ?? '') : ''
  const q = listId ? '' : params.get('q') ?? ''
  const sort = params.get('sort') === 'name' ? 'name' : 'lastSeen'
  // People without a CRM are the contacts themselves, sorted here as the unlinked are; a CRM keeps its own order.
  const sortable = view === 'unlinked' || (view === 'people' && !hasCrm && !stage)
  const lifecycle = useCommsStages(teamId || activeTeamId, view === 'people')
  const stages = lifecycle.data?.state === 'ready' ? lifecycle.data : null
  // A stage belongs to one team's CRM: the named team, else the one the read answered for.
  const stageTeam = teamId || stages?.teamId || ''
  const noAuthority = Boolean(stage) && lifecycle.data?.state === 'not_configured'
  const list = useContactList(
    { endpointId, listId, q, sort: sortable ? sort : 'lastSeen', stage,
      teamId: listId ? '' : stage ? stageTeam : teamId, view: view === 'unlinked' ? 'unlinked' : 'people' },
    view !== 'suggestions' && !noAuthority && !listGone && (!stage || Boolean(stageTeam)),
  )
  const refreshFailed = retainCommsReadAfterError(list.query)
  // Who still needs a decision comes first, on People itself, where the team in view keeps a CRM —
  // answering the same search, and absent from a stage, which nobody outside the CRM is in.
  const viewTeamHasCrm = Boolean(authorities.data?.authorities.some((row) => row.teamId === (teamId || activeTeamId)))
  const sectionWanted = view === 'people' && !listId && !stage && viewTeamHasCrm
  const preview = useUnlinkedContactsPreview({ endpointId, q, teamId }, sectionWanted)
  // A refused refetch keeps React Query's last answer; the section shows none of it.
  const previewContacts = sectionWanted && preview.isSuccess
    ? preview.data.rows.flatMap((row) => contactOf(row) ?? []) : []
  const suggested = useOpenLinkSuggestions(
    view === 'unlinked' ? list.items.flatMap((row) => contactOf(row) ?? []) : previewContacts, teamId)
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
  const createFor = (contact: CommsContactSummary) =>
    setCreating({ contactId: contact.id, label: contact.label, teamId: contact.teamId })
  const hasRecord = (row: CommsContactListRow) => contactRowRecordId(row) !== null
  // What a row offers beyond opening it: leaving the list on screen, joining
  // one, or — not in the CRM yet — being linked to a person or made into one.
  const rowActions: ContactRowAction[] = openList ? [{
    applies: hasRecord,
    label: t('lists.remove'),
    onPress: (row, name) => {
      const recordId = contactRowRecordId(row)
      if (recordId) removeFromList.mutate({ id: openList.id, recordIds: [recordId] }, {
        onError: () => pushToast({ body: t('lists.removeFailed', { name }), title: openList.name }),
      })
    },
  }] : !hasCrm || listId ? [] : view === 'unlinked' ? [
    { applies: (row) => row.kind === 'contact', label: t('unlinked.link'),
      onPress: (row) => { if (row.kind === 'contact') void navigate(contactPath(row.id, true)) } },
    { applies: (row) => row.kind === 'contact', label: t('unlinked.create'),
      onPress: (row) => { const contact = contactOf(row); if (contact) createFor(contact) } },
  ] : [{
    applies: hasRecord,
    label: t('lists.addOne.action'),
    onPress: (row, name) => {
      const recordId = contactRowRecordId(row)
      if (recordId) setListing({ name, recordId })
    },
  }]

  const emptyReason: PeopleEmptyReason = listGone ? { kind: 'listGone' }
    : listId ? { kind: 'listEmpty', list: hasCrm ? openList?.name ?? null : null }
      : noAuthority ? { kind: 'noAuthority' }
        : stage && !stageTeam && lifecycle.data?.state === 'needs_team' ? { kind: 'needsTeam' }
          : q || endpointId || stage ? { kind: 'noMatch', crm: view === 'people' && hasCrm }
            : view === 'unlinked' ? { kind: 'allLinked' } : { kind: 'nobody', crm: hasCrm }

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
          search={
            view !== 'suggestions' && !stage
              ? {
                  label: t(view === 'people' ? 'contacts.search' : 'unlinked.search'),
                  onChange: setDraft,
                  placeholder: t(view === 'people' && hasCrm ? 'contacts.searchPlaceholderCrm' : 'contacts.searchPlaceholder'),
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
          {view === 'people' && stages ? <LifecycleStageSelect emptyLabel={t('lifecycle.all')} options={stages.stages.map((row) => ({
            ...row, value: row.key,
          }))} onChange={(value) => update({ stage: value || null, team: stages.teamId })}
            schema={lifecycleSchema.data?.teamId === stages.teamId ? lifecycleSchema.data : undefined}
            value={stage} variant="filter" /> : null}
          {sortable ? (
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
          {view === 'people' && hasCrm ? (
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

  const title = view === 'suggestions' ? t('suggestions.title')
    : view === 'unlinked' ? t('unlinked.title')
      : listId ? (openList ? listTitle.name : t('lists.title')) : t('contacts.title')

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={
          view === 'suggestions' || listGone ? undefined : [
            ...(hasCrm && activeAuthority && recoveryCatalog.data?.objects.find(row => row.key === 'person') ? [{
              id: 'deleted-records', kind: 'link' as const, label: t('recordLifecycle.deleted'), priority: 10,
              href: `${crmObjectsPath(activeAuthority, recoveryCatalog.data.objects.find(row => row.key === 'person')!.id)}?state=deleted`,
            }] : []),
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
              // A list is who a batch goes to as well: one short message, on a text, email or WhatsApp channel.
              {
                href: outreachNewBatchForListPath(openList.id), id: 'outreach-to-list',
                kind: 'link' as const, label: tOutreach('doorways.messageList'), priority: 58,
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
        title={title}
      />

      {view === 'suggestions' ? (
          <SuggestionsView teamId={teamId} toolbar={toolbar} />
        ) : (
          <>
          {refreshFailed ? <QueryState className="shrink-0 px-[var(--page-gutter)] py-3"
            errorLabel={t('contacts.refreshFailed')} loadingLabel={tComms('queue.loading')}
            query={list.query}>{() => null}</QueryState> : null}
          <PageBody className="gap-4">
            {previewContacts.length > 0 ? (
              <UnlinkedContactsSection
                contacts={previewContacts}
                moreHref={`/comms/customers?${new URLSearchParams({ view: 'unlinked', ...(teamId ? { team: teamId } : {}),
                  ...(q ? { q } : {}), ...(endpointId ? { endpoint: endpointId } : {}) }).toString()}`}
                onCreate={createFor}
                suggested={suggested}
                total={preview.data?.meta.total ?? previewContacts.length}
              />
            ) : null}
            {/* Beside the contacts still to decide, the people below are named for where they are. */}
            {previewContacts.length > 0 ? (
              <SectionLabel as="h2" className="admin-section-heading -mb-1 mt-2" size="sm">{t('unlinked.inCrm')}</SectionLabel>
            ) : null}
            {toolbar}
            <div className="grid gap-0">
            <QueryState errorLabel={t('contacts.loadFailed')} loadingLabel={tComms('queue.loading')}
              query={{ ...list.query, isLoading: false,
                isError: list.query.isError && !refreshFailed && !noAuthority && !listGone }}>
              {() => <ContactsTable
                actions={rowActions}
                empty={<PeopleEmpty canAddChannel={canAddChannel} canConfigureCrm={canConfigureCrm}
                  onAdd={() => setAdding(true)} peopleHref={commsContactsPath({ view: 'people' })} reason={emptyReason} />}
                label={view === 'unlinked' ? t('unlinked.title') : listId ? title : t('contacts.tableLabel')}
                lifecycleColumn={view !== 'unlinked'}
                loading={!noAuthority && !listGone && (list.query.isLoading
                  || (Boolean(stage) && lifecycle.isLoading) || (Boolean(listId) && lists.isLoading))}
                note={view === 'unlinked'
                  ? (row) => row.kind === 'contact' ? <LinkSuggestionNote record={suggested.get(row.id)} /> : null
                  : undefined}
                rows={noAuthority || listGone ? [] : list.items}
                teams={teams}
              />}
            </QueryState>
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
      {adding ? (
        <AddContactsDialog
          importId={params.get('importId')}
          initialListId={openList?.id}
          onBatchId={writeImportId}
          onClose={closeAdding}
          onOpenList={openListPage}
          onReset={resetImport}
          open={adding}
        />
      ) : null}

      {deleting && openList ? (
        <DeleteListDialog list={openList} onClose={() => setDeleting(false)}
          onDeleted={() => update({ list: null })} />
      ) : null}
      {listing ? (
        <AddToListDialog lists={lists.data ?? []} name={listing.name} onClose={() => setListing(null)}
          recordId={listing.recordId} />
      ) : null}
      {creating ? <CreatePersonDialog contact={creating} onClose={() => setCreating(null)} /> : null}
    </div>
  )
}

export default CommsContactsPage
