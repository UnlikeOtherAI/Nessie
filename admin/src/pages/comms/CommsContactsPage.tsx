import { LifecycleStageSelect } from '../../components/features/comms/crm-records/LifecycleStageSelect'
import { useCrmRecordSchema } from '../../facades/comms-crm/records'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { CustomerImportDialog } from '../../components/features/comms/import/CustomerImportDialog'
import { ContactsTable } from '../../components/features/comms/contacts/ContactsTable'
import { CreateCustomerDialog } from '../../components/features/comms/CreateCustomerDialog'
import { CustomerRecordsView } from '../../components/features/comms/CustomerRecordsView'
import { SuggestionsView } from '../../components/features/comms/contacts/SuggestionsView'
import { FilterChipList, type FilterChip } from '../../components/features/comms/FilterChipList'
import { EmptyState } from '../../components/shared/EmptyState'
import { Select } from '../../components/shared/FormControls'
import { ListToolbar } from '../../components/shared/ListToolbar'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useContactList } from '../../facades/comms-contacts/hooks'
import { crmFieldsPath } from '../../facades/comms-crm/records'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useCommsOverviewLifecycle } from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'

/** The list's own paging parameters, cleared whenever what it lists changes. */
const PAGING = ['cursor', 'direction', 'page', 'trail']
const SEARCH_DELAY_MS = 300
type Criterion = 'team' | 'stage' | 'endpoint'

/**
 * Contacts (docs/plans/2026-09-28-comms/contact-identities/surfaces.md §2):
 * everyone who has written to a connected channel, one row per person across
 * their channels; live CRM records, optionally in a lifecycle stage; or merge suggestions.
 * Its view, search, filters, sort and page are the URL, written with replace.
 */
export const CommsContactsPage = () => {
  const { t } = useTranslation('commsCrm')
  const { t: tComms } = useTranslation('comms')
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
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(() => Boolean(params.get('importId')))
  const writeImportId = (id: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (id) next.set('importId', id)
        else next.delete('importId')
        return next
      },
      { replace: true },
    )

  // A linked team is trusted until the team list arrives; after that an unknown one reads as every team.
  const named = params.get('team')
  const teamId = named && (teamsLoading || teams.some((team) => team.id === named)) ? named : ''
  const stage = view === 'all' ? (params.get('stage') ?? '') : ''
  const endpointId = view === 'all' ? (params.get('endpoint') ?? '') : ''
  const q = params.get('q') ?? ''
  const sort = params.get('sort') === 'name' ? 'name' : 'lastSeen'
  const lifecycle = useCommsOverviewLifecycle(teamId || activeTeamId, view === 'all')
  const stages = lifecycle.data?.state === 'ready' ? lifecycle.data : null
  // A stage belongs to one team's CRM: the named team, else the one the read answered for.
  const stageTeam = teamId || stages?.teamId || ''
  const noAuthority = Boolean(stage) && lifecycle.data?.state === 'not_configured'
  const list = useContactList(
    { endpointId, q, sort, stage, teamId: stage ? stageTeam : teamId },
    view === 'all' && !noAuthority && (!stage || Boolean(stageTeam)),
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

  const empty = noAuthority ? (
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
            onClick={() => setCreating(true)} type="button">
            {t('create.title')}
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
      {teams.length > 1 || view !== 'suggestions' ? (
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
            <>
              <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setImporting(true)} type="button">
                {t('import.action')}
              </button>
              <Link className="admin-button admin-button-secondary admin-button-compact"
                to={crmFieldsPath('contacts', teamId)}>
                {t('fields.title')}
              </Link>
            </>
          ) : null}
        </ListToolbar>
      ) : null}
      <FilterChipList chips={chips} onRemove={(key) => update({ [key]: null })} />
    </>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={
          view !== 'suggestions' && hasCrm
            ? [
                {
                  id: 'add-client',
                  label: t('create.title'),
                  onSelect: () => setCreating(true),
                  primary: true,
                  priority: 100,
                },
              ]
            : undefined
        }
        title={
          view === 'suggestions'
            ? t('suggestions.title')
            : view === 'records'
              ? t('records.title')
              : t('contacts.title')
        }
      />
      {creating ? <CreateCustomerDialog onClose={() => setCreating(false)} /> : null}

      {view === 'suggestions' ? (
          <SuggestionsView teamId={teamId} toolbar={toolbar} />
        ) : view === 'records' ? (
          <CustomerRecordsView activeHasCrm={hasCrm} canConfigure={canConfigureActive}
            query={q} teamId={teamId} teams={recordTeams} toolbar={toolbar} />
        ) : (
          <>
          <PageBody className="gap-4">
            {toolbar}
            <div className="grid gap-0">
            {list.query.isError && !noAuthority ? (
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
                empty={empty}
                loading={!noAuthority && (list.query.isLoading || (Boolean(stage) && lifecycle.isLoading))}
                rows={noAuthority ? [] : list.items}
                teams={teams}
              />
            )}
            </div>
          </PageBody>
          <PageFooter>
            {!noAuthority && list.items.length > 0 ? (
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
      <CustomerImportDialog
        importId={params.get('importId')}
        initialTeam={teamId}
        onBatchId={writeImportId}
        onClose={() => setImporting(false)}
        onReset={() => writeImportId(null)}
        open={importing}
      />
    </div>
  )
}

export default CommsContactsPage
