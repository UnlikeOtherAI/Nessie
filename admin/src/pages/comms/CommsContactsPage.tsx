import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { ContactsTable } from '../../components/features/comms/contacts/ContactsTable'
import { SuggestionsView } from '../../components/features/comms/contacts/SuggestionsView'
import { FilterChipList, type FilterChip } from '../../components/features/comms/FilterChipList'
import { EmptyState } from '../../components/shared/EmptyState'
import { Select } from '../../components/shared/FormControls'
import { ListToolbar } from '../../components/shared/ListToolbar'
import { PageBody } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useContactList } from '../../facades/comms-contacts/hooks'
import { useCommsOverviewLifecycle } from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'

/** The list's own paging parameters, cleared whenever what it lists changes. */
const PAGING = ['cursor', 'direction', 'page', 'trail']
const SEARCH_DELAY_MS = 300
type Criterion = 'team' | 'stage' | 'endpoint'

/**
 * Contacts (docs/plans/2026-09-28-comms/contact-identities/surfaces.md §2):
 * everyone who has written to a connected channel, one row per person across
 * their channels; a lifecycle stage's CRM records; or the merge suggestions.
 * Its view, search, filters, sort and page are the URL, written with replace.
 */
export const CommsContactsPage = () => {
  const { t } = useTranslation('commsCrm')
  const { t: tComms } = useTranslation('comms')
  const [params, setParams] = useSearchParams()
  const { canAddChannel, canConfigureCrm, endpoints, isLoading: teamsLoading, teams } = useCommsTeams()
  const view = params.get('view') === 'suggestions' ? 'suggestions' : 'all'
  // A linked team is trusted until the team list arrives; after that an unknown one reads as every team.
  const named = params.get('team')
  const teamId = named && (teamsLoading || teams.some((team) => team.id === named)) ? named : ''
  const stage = view === 'all' ? params.get('stage') ?? '' : ''
  const endpointId = params.get('endpoint') ?? ''
  const q = params.get('q') ?? ''
  const sort = params.get('sort') === 'name' ? 'name' : 'lastSeen'
  const lifecycle = useCommsOverviewLifecycle(teamId, Boolean(stage))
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

  const update = (values: Record<string, string | null>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) {
      if (value === null || value === '') next.delete(key)
      else next.set(key, value)
    }
    for (const key of PAGING) next.delete(key)
    return next
  }, { replace: true })

  useEffect(() => {
    if (draft.trim() === q) return undefined
    const timer = window.setTimeout(() => update({ q: draft.trim() || null }), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
    // `update` is rebuilt every render; the search is written when the draft settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, q])

  const chips: Array<FilterChip<Criterion>> = []
  if (teamId && teams.length > 1) {
    chips.push({ key: 'team', label: t('contacts.chips.team', { name: teams.find((team) => team.id === teamId)?.name ?? '' }) })
  }
  if (stage) {
    chips.push({ key: 'stage', label: t('contacts.chips.stage', {
      name: stages?.stages.find((row) => row.key === stage)?.label ?? stage,
    }) })
  }
  if (endpointId) {
    chips.push({ key: 'endpoint', label: t('contacts.chips.endpoint', {
      name: endpoints.find((endpoint) => endpoint.id === endpointId)?.label ?? t('contacts.chips.unknownAccount'),
    }) })
  }
  const filtered = Boolean(q || endpointId || stage)

  const empty = noAuthority ? (
    <EmptyState action={canConfigureCrm ? (
      <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/crm-settings">
        {tComms('dashboard.lifecycle.setUp')}
      </Link>
    ) : undefined}
    >
      {canConfigureCrm ? tComms('dashboard.lifecycle.notConfigured')
        : `${tComms('dashboard.lifecycle.notConfigured')} ${tComms('dashboard.lifecycle.askAdmin')}`}
    </EmptyState>
  ) : stage && !stageTeam && lifecycle.data?.state === 'needs_team' ? (
    <EmptyState>{tComms('dashboard.lifecycle.needsTeam')}</EmptyState>
  ) : filtered ? <EmptyState>{t('contacts.noMatch')}</EmptyState> : (
    <EmptyState action={canAddChannel ? (
      <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/accounts">
        {t('contacts.connectChannel')}
      </Link>
    ) : undefined}
    >
      {t('contacts.empty')}
    </EmptyState>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={view === 'suggestions' ? t('suggestions.title') : t('contacts.title')} />
      <PageBody className="gap-4">
        {teams.length > 1 || (view === 'all' && !stage) ? (
          <ListToolbar
            count={view === 'all' && !stage && list.total ? t('contacts.count', { count: list.total }) : undefined}
            search={view === 'all' && !stage ? {
              label: t('contacts.search'),
              onChange: setDraft,
              placeholder: t('contacts.searchPlaceholder'),
              value: draft,
            } : undefined}
          >
            {teams.length > 1 ? (
              <Select
                aria-label={t('contacts.team')}
                onChange={(event) => update({ team: event.target.value || null, stage: null })}
                size="compact"
                value={teamId}
              >
                <option value="">{t('contacts.allTeams')}</option>
                {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </Select>
            ) : null}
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
          </ListToolbar>
        ) : null}
        <FilterChipList chips={chips} onRemove={(key) => update({ [key]: null })} />
        {view === 'suggestions' ? <SuggestionsView teamId={teamId} /> : (
          <div className="grid gap-0">
            {list.query.isError && !noAuthority ? (
              <EmptyState action={(
                <button className="admin-button admin-button-secondary admin-button-compact"
                  onClick={() => void list.query.refetch()} type="button"
                >
                  {t('contacts.retry')}
                </button>
              )}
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
          </div>
        )}
      </PageBody>
    </div>
  )
}

export default CommsContactsPage
