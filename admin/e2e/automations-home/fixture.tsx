import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { AutomationPage, type AutomationTab } from '../../src/components/features/automations/home/AutomationPage'
import { AutomationsHome, type HomeTab } from '../../src/components/features/automations/home/AutomationsHome'
import type {
  AutomationsHomeData, StartKind,
} from '../../src/components/features/automations/home/automations-home-model'
import { HOME_HELP_ID } from '../../src/components/features/automations/home/automations-help'
import { ListJobPage, type ListJobTab } from '../../src/components/features/automations/home/ListJobPage'
import type { AutomationDraft } from '../../src/components/features/automations/home/new-automation-draft'
import { EXAMPLE_INSTRUCTIONS } from '../../src/components/features/automations/home/new-automation-draft'
import { NewAutomationDialog, type NewStep } from '../../src/components/features/automations/home/NewAutomationDialog'
import { WorkflowPage, type WorkflowTab } from '../../src/components/features/automations/home/WorkflowPage'
import { helpRailStorageKey } from '../../src/components/shared/help-rail-model'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import '../../src/styles.css'
import {
  automationPages, automations, enrichment, leadQualification, listJobs, morningSummary, newOptions, NOW, workflows,
} from './mock-data'

/**
 * The Automations screens over mock data, for approving the design before a
 * facade fills them. Switches, all in the query string:
 *   state=first|some      first: nothing of the reader's own (other people's stay)
 *   tab=automations|lists|workflows   the home tab
 *   help=0                every help rail folded (written to storage, as a reader's fold is)
 *   new=1&kind=<start kind>&step=1..5&filled=1   New automation, at a step, filled in
 *   page=automation&id=morning-summary|nightly-digest|ticket-work&tab=overview|history&edit=1
 *   page=list-job&tab=items|setup
 *   page=workflow&tab=steps|runs
 *   theme=<id>            a built-in theme; the product default, nessie, when absent
 * The rest is clickable: rows open their page, Back returns, New opens the flow.
 */

const params = new URLSearchParams(window.location.search)
// The fold is remembered per page; a picture asks for it explicitly either way.
for (const pageId of [HOME_HELP_ID, 'admin.automations.automation', 'admin.automations.list-job',
  'admin.automations.workflow']) {
  try {
    if (params.get('help') === '0') window.localStorage.setItem(helpRailStorageKey(pageId), 'folded')
    else if (params.get('help') === '1') window.localStorage.removeItem(helpRailStorageKey(pageId))
  } catch {
    // A browser without storage simply shows the rail open.
  }
}

const filledDraft = (kind: StartKind): Partial<AutomationDraft> => ({
  doer: { agent: 'Scout', channel: 'sales', kind: 'agent' },
  instructions: EXAMPLE_INSTRUCTIONS[kind].text,
  kind,
  name: EXAMPLE_INSTRUCTIONS[kind].name,
  ...(kind === 'ticket' ? { ticket: { board: 'Engineering', columns: ['In progress'], onAssign: false } } : {}),
})

/**
 * The address each screen has in the admin, so the header draws Back exactly
 * as it will there. The workflow page needs a registry row of its own at
 * integration; the designer's address stands in for it here.
 */
const pathFor = (page: string | null | undefined, id: string | null | undefined): string => {
  if (page === 'automation') return `/admin/automations/triggers/${id ?? 'morning-summary'}`
  if (page === 'list-job') return '/admin/automations/batch-jobs/enrichment'
  if (page === 'workflow') return '/admin/automations/workflows/designer/lead-qualification'
  return '/admin/automations'
}

const Fixture = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const query = new URLSearchParams(location.search)
  const first = query.get('state') === 'first'
  const data: AutomationsHomeData = {
    automations: first ? automations.filter((row) => !row.owner.you) : automations,
    listJobs: first ? listJobs.filter((row) => !row.owner.you) : listJobs,
    workflows: first ? workflows.filter((row) => !row.owner.you) : workflows,
  }
  const kind = query.get('kind') as StartKind | null
  const [newOpen, setNewOpen] = useState(query.get('new') === '1' || query.get('edit') === '1')
  const [newKind, setNewKind] = useState<StartKind | undefined>(kind ?? undefined)
  const [editing, setEditing] = useState(query.get('edit') === '1')
  const go = (next: Record<string, string>) => {
    const keep = new URLSearchParams()
    if (first) keep.set('state', 'first')
    for (const [key, value] of Object.entries(next)) keep.set(key, value)
    void navigate(`${pathFor(next.page, next.id)}?${keep.toString()}`)
  }
  const page = query.get('page')
  const tab = query.get('tab')
  const home = () => go({})
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <AdminSidebarNav canManageOrganization isAdmin isOwner={false} isSuperAdmin={false} isUoaSession
          pathname="/admin/automations" />
      </div>
      <main className="flex min-h-screen min-w-0 flex-1 flex-col" key={location.search}>
        {page === 'automation' ? (
          <AutomationPage automation={automationPages[query.get('id') ?? ''] ?? morningSummary}
            initialTab={(tab ?? 'overview') as AutomationTab} now={NOW} onBack={home}
            onEdit={() => { setEditing(true); setNewOpen(true) }} />
        ) : page === 'list-job' ? (
          <ListJobPage initialTab={(tab ?? 'items') as ListJobTab} job={enrichment}
            onBack={() => go({ tab: 'lists' })} />
        ) : page === 'workflow' ? (
          <WorkflowPage initialTab={(tab ?? 'steps') as WorkflowTab} onBack={() => go({ tab: 'workflows' })}
            onAutomate={() => setNewOpen(true)} workflow={leadQualification} />
        ) : (
          <AutomationsHome
            data={data}
            {...(tab ? { initialTab: tab as HomeTab } : {})}
            now={NOW}
            onImportWorkflow={() => undefined}
            onNewAutomation={(next) => { setNewKind(next); setNewOpen(true) }}
            onNewListJob={() => undefined}
            onNewWorkflow={() => undefined}
            onOpenAutomation={(id) => go({ id, page: 'automation' })}
            onOpenListJob={() => go({ page: 'list-job' })}
            onOpenWorkflow={() => go({ page: 'workflow' })}
          />
        )}
        <NewAutomationDialog
          {...(editing ? { editing: 'Morning sales summary', initialDraft: filledDraft('schedule') } : {})}
          {...(!editing && query.get('filled') === '1' && kind ? { initialDraft: filledDraft(kind) } : {})}
          {...(newKind ? { initialKind: newKind } : {})}
          {...(query.get('step') ? { initialStep: Number(query.get('step')) as NewStep } : {})}
          onClose={() => { setNewOpen(false); setEditing(false) }}
          onFinished={() => { setNewOpen(false); setEditing(false) }}
          open={newOpen}
          options={newOptions}
        />
      </main>
    </div>
  )
}

const client = createApiClient({ baseUrl: '', token: 'automations-home-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Automations home fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[`${pathFor(params.get('page'), params.get('id'))}${window.location.search}`]}>
          <Fixture />
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
