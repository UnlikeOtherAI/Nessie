import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { TriggerEditorDialog } from '../components/features/triggers/TriggerEditorDialog'
import { TriggersTable } from '../components/features/triggers/TriggersTable'
import { createListPageStore } from '../components/shared/list-page-state'
import {
  useTriggersPageState,
  type TriggerTypeFilter,
} from '../components/features/triggers/useTriggersPageState'
import { Select } from '../components/shared/FormControls'
import { ListToolbar } from '../components/shared/ListToolbar'
import { OwnerGate } from '../components/shared/OwnerGate'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { TabBar } from '../components/primitives/TabBar'
import { useScrollMemory } from '../hooks/useScrollMemory'

/**
 * Triggers — the automation list.
 *
 * It was a column browser: a filtered rail on the left and the selected
 * trigger's whole detail beside it, with the selection carried in `?trigger=`.
 * It is now the section's ordinary shape — one header whose tabs are the
 * status strip, one table, one pager — and a trigger is its own screen at
 * `/agents/triggers/:triggerId`. Creating and editing were already a dialog
 * and stay one.
 */
const triggersListStore = createListPageStore()

export const TriggersPage = () => {
  const { t } = useTranslation('triggers')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const state = useTriggersPageState()

  const [initialState] = useState(triggersListStore.load)
  const [pageSize, setPageSize] = useState(initialState.pageSize)
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  // `/agents/triggers?trigger=<id>` was this page's own selection state before
  // a trigger had an address of its own. Anything still holding that link —
  // a bookmark, an older notification — lands on the trigger it names.
  const legacySelection = searchParams.get('trigger')
  useEffect(() => {
    if (legacySelection) {
      void navigate(`/agents/triggers/${encodeURIComponent(legacySelection)}`, { replace: true })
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
      {/* The status strip is the header's own tabs slot, as the agents list's
          scope strip is: the section has one header rather than a hero with a
          second bar of filters under it. The header is always rendered — a
          refusal is a state of this screen, not a screen of its own, so Back
          and the `h1` the settle focuses never disappear with it
          (docs/navigation/deep-links-and-headers.md §9). Only the body below
          is owner-gated. */}
      <ScreenHeader
        actions={[{
          icon: faPlus,
          id: 'new-trigger',
          label: t('list.new'),
          onSelect: () => state.setCreateDialogOpen(true),
          primary: true,
          priority: 100,
        }]}
        eyebrow={t('list.agents')}
        subtitle={
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            {t('list.description')}
          </p>
        }
        tabs={
          <TabBar
            ariaLabel={t('list.filterByStatus')}
            items={[
              { count: state.statusCounts.all, label: t('status.all'), value: 'all' },
              { count: state.statusCounts.active, label: t('status.active'), value: 'active' },
              { count: state.statusCounts.paused, label: t('status.paused'), value: 'paused' },
              { count: state.statusCounts.error, label: t('status.error'), value: 'error' },
            ]}
            onChange={state.setStatusFilter}
            value={state.statusFilter}
          />
        }
        title={t('list.title')}
      />

      <div
        className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <OwnerGate>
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
            </ListToolbar>

            <TriggersTable
              emptyMessage={
                state.totalCount === 0
                  ? t('list.empty')
                  : t('list.noMatches')
              }
              isLoading={state.isPending}
              onOpen={(triggerId) => void navigate(`/agents/triggers/${triggerId}`)}
              registry={state.registry}
              triggers={pageTriggers}
            />
          </div>
        </OwnerGate>
      </div>

      {/* Always visible: an empty or single-page list keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PaginationFooter
        canNext={page < totalPages - 1}
        canPrevious={page > 0}
        className="px-6 py-3"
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
      />

      <TriggerEditorDialog
        agents={state.agents}
        channels={state.channels}
        defaultTarget={state.defaultCreateTarget}
        onClose={() => state.setCreateDialogOpen(false)}
        onSaved={(trigger) => void navigate(`/agents/triggers/${trigger.id}`)}
        open={state.isCreateDialogOpen}
        workflowInstallations={state.workflowInstallations}
        workflowTemplates={state.workflowTemplates}
      />
    </div>
  )
}
