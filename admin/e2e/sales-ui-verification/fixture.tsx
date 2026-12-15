import { createChecklistFixture } from '../task-dialog/checklist-fixture'
import { useState } from 'react'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { AgentCreationModeTabs, type CreationMode } from '../../src/components/features/agents/designer/AgentCreationModeTabs'
import { AgentInstructionsField, AgentNameRoleFields } from '../../src/components/features/agents/page/AgentConfigFields'
import { useAgentConfigForm } from '../../src/components/features/agents/page/useAgentConfigForm'
import { ScopeRequestCard } from '../../src/components/features/channels/ScopeRequestCard'
import { TodoItemEditor } from '../../src/components/features/agents/todos/TodoItemEditor'
import { TaskDialog } from '../../src/components/features/projects/kanban/TaskDialog'
import { TaskChecklistTab } from '../../src/components/features/projects/kanban/TaskChecklistTab'
import { GoogleConnect } from '../../src/components/features/google/GoogleConnect'
import type { TaskRecord } from '../../src/facades/tasks/hooks'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
let lastConnectionRequest: unknown = null
const checklistFixture = createChecklistFixture('task-sales')

const salesTask = {
  archivedAt: null, assigneeAgentId: null, assigneeUserId: null,
  createdAt: '2026-09-07T09:00:00.000Z', detail: 'Confirm the venue before inviting prospects.',
  // A ticket's labels are its board's; the dialog reads them on open.
  dueDate: null, fieldValues: {}, id: 'task-sales', labels: [], priority: 'medium', projectId: 'project-sales',
  purpose: 'Book discovery event', status: 'todo', title: 'Verify the business and venue',
  updatedAt: '2026-09-07T09:00:00.000Z',
  // One cast at the seam: `TaskRecord` carries twenty-odd more fields (a
  // branded `organizationId` among them) that `TaskDialog` never reads on this
  // path, and inventing them would be noise rather than proof. The prop stays
  // typed, which is the drift this file is checked for.
} as unknown as TaskRecord

const client = {
  delete: async () => ({ ok: true }),
  get: async (path: string) => {
    if (path === '/api/v1/comms/providers') return { providers: [{ provider: 'google', available: true }] }
    if (path === '/api/v1/tasks/projects') return [{ id: 'project-sales', name: 'Sales' }]
    if (path === '/api/v1/tasks/assignees') return []
    if (path === '/api/v1/agents') return [{ id: 'agent-sales', name: 'Sales assistant', todosEnabled: true }]
    if (path === '/api/v1/tasks/projects/project-sales/fields') return []
    if (path === '/api/v1/tasks/task-sales/checklist') return checklistFixture.get()
    if (path === '/api/v1/agents/agent-sales/todo-templates') return [{ id: 'template-venue', name: 'Venue research', status: 'active', steps: [] }]
    if (path === '/api/v1/tasks/task-sales/pages') return []
    if (path === '/api/v1/comms/connections') return { connections: [{ id: 'google-sales', provider: 'google', status: 'active' }] }
    // New agent's own reads: the model catalogue and the tool catalogue.
    if (path.startsWith('/api/v1/agents/models')) return []
    if (path === '/api/v1/integrations/tools' || path.startsWith('/api/v1/integrations/mcp/tools')) return []
    throw new Error(`Unexpected GET ${path}`)
  },
  patch: async (path: string, body: Record<string, unknown>) => {
    if (checklistFixture.handles(path)) return checklistFixture.mutate('PATCH', path, body)
    return salesTask
  },
  post: async (path: string, body: Record<string, unknown>) => {
    if (checklistFixture.handles(path)) return checklistFixture.mutate('POST', path, body)
    if (path.endsWith('/google/start')) {
      lastConnectionRequest = body
      ;(window as Window & { salesConnectionRequest?: unknown }).salesConnectionRequest = body
      window.name = JSON.stringify(body)
      return { authorizeUrl: 'about:blank' }
    }
    return salesTask
  },
  put: async () => ({ ok: true }),
} as unknown as ApiClient

// New agent's modes over one draft: the Advanced fields are the same
// components the agent page's Settings and Instructions tabs render.
const DesignerFixture = () => {
  const [mode, setMode] = useState<CreationMode>('configure')
  const form = useAgentConfigForm({})
  return <section aria-label="Designer verification" className="grid gap-4">
    <AgentCreationModeTabs onChange={setMode} value={mode} />
    <p data-testid="designer-mode">{mode}</p>
    <div className="grid gap-4" hidden={mode !== 'configure'}>
      <AgentNameRoleFields form={form} readOnly={false} />
      <AgentInstructionsField form={form} readOnly={false} />
    </div>
  </section>
}

const view = new URLSearchParams(window.location.search).get('view')

const Fixture = () => <QueryClientProvider client={queryClient}>
  <AuthSessionProvider><ApiClientProvider client={client}><BrowserRouter><main className="min-h-screen bg-[color:var(--main)] p-8 text-[color:var(--tx)]">
    <div className="mx-auto grid max-w-5xl gap-10"><DesignerFixture />
      {view === 'dialog' ? <TaskDialog onClose={() => undefined} open task={salesTask} /> : null}
      {view === 'calendar' ? <GoogleConnect /> : null}
      {view ? null : <><TodoItemEditor
        onCancel={() => undefined}
        onSaveTodo={async () => undefined}
        onSaveTemplate={async () => undefined}
        open
        saving={false}
        templateMode
      />
        <section aria-label="Checklist verification"><h2>Checklist</h2><TaskChecklistTab taskId="task-sales" /></section></>}
      <ScopeRequestCard metadata={{ card: { capabilityId: 'meet.create', kind: 'google_scope_request' } }} />
      <output data-testid="connection-request">{JSON.stringify(lastConnectionRequest)}</output></div>
  </main></BrowserRouter></ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root is missing.')
createRoot(root).render(<Fixture />)
