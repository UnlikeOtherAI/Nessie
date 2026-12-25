import { useOpenRoute } from '../navigation/useOpenRoute'
import { PageFooter } from '../components/shared/PageBody'

import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useRedirect } from '../navigation/redirect'
import { TriggerEditorDialog } from '../components/features/triggers/TriggerEditorDialog'
import { TriggersTable } from '../components/features/triggers/TriggersTable'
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

export function useTriggerList() {
  const { t } = useTranslation('triggers')
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const state = useTriggersPageState()

  // `?trigger=<id>` was this list's own selection state before a trigger had
  // an address of its own; a link that still carries one lands on the trigger
  // it names.
  const legacySelection = searchParams.get('trigger')
  useEffect(() => {
    if (legacySelection) {
      redirect(triggerUrl(legacySelection), { state: location.state })
    }
  }, [legacySelection, location.state, redirect])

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

  return { t, navigate, state, typeOptions }
}

export const TriggersPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t, navigate, state, typeOptions } = useTriggerList()
  const scroll = useScrollMemory('triggers:list')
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
                },
                placeholder: t('list.searchPlaceholder'),
                value: state.searchQuery,
              }}
            >
              <TabBar
                ariaLabel={t('list.filterByStatus')}
                items={[
                  { label: t('status.all'), value: 'all' },
                  { label: t('list.on'), value: 'active' },
                  { label: t('list.turnedOff'), value: 'paused' },
                  { label: t('status.error'), value: 'error' },
                  { label: t('list.done'), value: 'done' },
                ]}
                onChange={(next) => {
                  state.setStatusFilter(next)
                }}
                role="radiogroup"
                value={state.statusFilter}
              />
              <Select
                aria-label={t('list.filterByType')}
                onChange={(event) => {
                  state.setTypeFilter(event.target.value as TriggerTypeFilter)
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
              triggers={state.list.items}
            />
          </div>
        </OrganizationAdminGate>
      </div>

      {/* Always visible: an empty or single-page list keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PageFooter><PaginationFooter {...state.list} /></PageFooter>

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
