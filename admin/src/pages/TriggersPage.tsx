import { PageFooter } from '../components/shared/PageBody'

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { TriggerEditorDialog } from '../components/features/triggers/TriggerEditorDialog'
import { TriggersTable } from '../components/features/triggers/TriggersTable'
import { createListPageStore } from '../components/shared/list-page-state'
import { useTriggersPageState, type TriggerTypeFilter } from '../components/features/triggers/useTriggersPageState'
import { Select } from '../components/shared/FormControls'
import { ListToolbar } from '../components/shared/ListToolbar'
import { OrganizationAdminGate } from '../components/shared/OrganizationAdminGate'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { SettingsTabHostProps } from '../components/shared/SettingsPanel'
import { TabBar } from '../components/primitives/TabBar'
import { useScrollMemory } from '../hooks/useScrollMemory'
import { triggerUrl } from '../facades/alerts/trigger-url'

/**
 * Schedules and triggers — the first tab of Automations.
 *
 * It was a column browser: a filtered rail on the left and the selected
 * trigger's whole detail beside it, with the selection carried in `?trigger=`.
 * It is now the section's ordinary shape — one header, one table, one pager —
 * and a trigger is its own screen at `/admin/automations/triggers/:triggerId`.
 * Creating and editing were already a dialog and stay one.
 */
const triggersListStore = createListPageStore()

export const TriggersPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('triggers')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const state = useTriggersPageState()

  const [initialState] = useState(triggersListStore.load)
  const [pageSize, setPageSize] = useState(initialState.pageSize)
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  // `?trigger=<id>` was this list's own selection state before a trigger had
  // an address of its own; a link that still carries one lands on the trigger
  // it names.
  const legacySelection = searchParams.get('trigger')
  useEffect(() => {
    if (legacySelection) {
      void navigate(triggerUrl(legacySelection), { replace: true })
    }
  }, [legacySelection, navigate])

  const { filteredTriggers } = state
  const totalPages = Math.max(1, Math.ceil(filteredTriggers.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageTriggers = filteredTriggers.slice(page * pageSize, page * pageSize + pageSize)
  const rangeStart = filteredTriggers.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, filteredTriggers.length)

  useEffect(() => {
    triggersListStore.save({ page, pageSize })
  }, [page, pageSize])

  const scroll = useScrollMemory('triggers:list')
  const typeOptions: Array<{ label: string; value: TriggerTypeFilter }> = [
    { label: t('types.all'), value: 'all' },
    { label: t('types.manual'), value: 'manual' },
    { label: t('types.schedule'), value: 'scheduled' },
    { label: t('types.interval'), value: 'interval' },
    { label: t('types.webhook'), value: 'webhook' },
    { label: t('types.event'), value: 'event' },
    { label: t('types.ticketChange'), value: 'ticket_changed' },
    { label: t('types.documentChange'), value: 'document_changed' },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* One header for the Automations screen: its tab strip is the host's,
          so the status strip is the list's own filter, beside the search. The
          header is always rendered — a refusal is a state of this screen, not
          a screen of its own, so Back and the `h1` the settle focuses never
          disappear with it (docs/navigation/deep-links-and-headers.md §9).
          Only the body below is owner-gated. */}
      <ScreenHeader
        actions={[{
          icon: 'plus',
          id: 'new-trigger',
          label: t('list.new'),
          onSelect: () => state.setCreateDialogOpen(true),
          primary: true,
          priority: 100,
        }]}
        eyebrow={host?.eyebrow ?? t('list.agents')}
        subtitleContent={
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            {t('list.description')}
          </p>
        }
        tabs={host?.tabs}
        title={host?.title ?? t('list.screenTitle')}
      />

      <div
        className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <OrganizationAdminGate>
          <div className="grid gap-3">
            <ListToolbar
              search={{
                label: t('list.search'),
                onChange: (value) => {
                  state.setSearchQuery(value)
                  setRequestedPage(0)
                },
                placeholder: t('list.searchPlaceholder'),
                value: state.searchQuery,
              }}
            >
              <TabBar
                ariaLabel={t('list.filterByStatus')}
                items={[
                  { count: state.statusCounts.all, label: t('status.all'), value: 'all' },
                  { count: state.statusCounts.active, label: t('list.on'), value: 'active' },
                  { count: state.statusCounts.paused, label: t('list.turnedOff'), value: 'paused' },
                  { count: state.statusCounts.error, label: t('status.error'), value: 'error' },
                ]}
                onChange={(next) => {
                  state.setStatusFilter(next)
                  setRequestedPage(0)
                }}
                role="radiogroup"
                value={state.statusFilter}
              />
              <Select
                aria-label={t('list.filterByType')}
                onChange={(event) => {
                  state.setTypeFilter(event.target.value as TriggerTypeFilter)
                  setRequestedPage(0)
                }}
                size="compact"
                value={state.typeFilter}
              >
                {typeOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </Select>
              <Select
                aria-label={t('list.filterByAgent')}
                onChange={(event) => {
                  state.setAgentFilter(event.target.value)
                  setRequestedPage(0)
                }}
                size="compact"
                value={state.agentFilter}
              >
                <option value="">{t('list.allAgents')}</option>
                {state.agentOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </Select>
              <Select
                aria-label={t('list.filterByProject')}
                onChange={(event) => {
                  state.setProjectFilter(event.target.value)
                  setRequestedPage(0)
                }}
                size="compact"
                value={state.projectFilter}
              >
                <option value="">{t('list.allProjects')}</option>
                {state.projectOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </Select>
            </ListToolbar>

            <TriggersTable
              emptyMessage={
                state.totalCount === 0
                  ? t('list.empty')
                  : t('list.noMatches')
              }
              isLoading={state.isPending}
              onOpen={(triggerId) => void navigate(triggerUrl(triggerId))}
              registry={state.registry}
              triggers={pageTriggers}
            />
          </div>
        </OrganizationAdminGate>
      </div>

      {/* Always visible: an empty or single-page list keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PageFooter><PaginationFooter
        canNext={page < totalPages - 1}
        canPrevious={page > 0}
        label={
          filteredTriggers.length === 0
            ? t('list.noTriggers')
            : t('list.range', { start: rangeStart, end: rangeEnd, total: filteredTriggers.length })
        }
        onPageChange={setRequestedPage}
        onPageSizeChange={(next) => {
          setPageSize(next)
          setRequestedPage(0)
        }}
        page={page}
        pageCount={totalPages}
        pageSize={pageSize}
      /></PageFooter>

      <TriggerEditorDialog
        agents={state.agents}
        channels={state.channels}
        defaultTarget={state.defaultCreateTarget}
        onClose={() => state.setCreateDialogOpen(false)}
        onSaved={(trigger) => void navigate(triggerUrl(trigger.id))}
        open={state.isCreateDialogOpen}
        workflowInstallations={state.workflowInstallations}
        workflowTemplates={state.workflowTemplates}
      />
    </div>
  )
}
