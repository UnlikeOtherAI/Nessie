import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentTodosTab } from '../../src/components/features/agents/todos/AgentTodosTab'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord } from '../../src/lib/api-client'
import '../../src/styles.css'

const userId = '11111111-1111-4111-8111-111111111111'
const agentId = '22222222-2222-4222-8222-222222222222'
const organizationId = '33333333-3333-4333-8333-333333333333'
const time = '2026-09-30T12:00:00.000Z'
const persona = new URLSearchParams(location.search).get('persona') ?? 'personal-assistant'
const agent = {
  id: agentId, name: persona === 'personal-assistant' ? 'Personal Assistant' : 'Agent Designer',
  agentKind: persona === 'personal-assistant' ? 'personal_assistant' : 'shared',
  systemSlug: persona === 'personal-assistant' ? null : 'agent-designer', systemManaged: true,
  todosEnabled: true, channelIds: [],
} as unknown as AgentRecord
let templates: unknown[] = []
let todos: unknown[] = []
const client = {
  get: async (path: string) => path.includes('/todo-templates') ? templates
    : path.endsWith('/todos') ? todos : [],
  post: async (path: string, body: Record<string, unknown>) => {
    if (path.endsWith('/todo-templates')) {
      const record = { ...body, id: crypto.randomUUID(), agentId, organizationId,
        authorType: 'user', createdByUserId: userId, proposedByRunId: null,
        steps: (body.steps as Array<object>).map((step, index) => ({ ...step, key: `step-${index + 1}` })),
        version: 1, createdAt: time, updatedAt: time }
      templates = [...templates, record]
      return record
    }
    if (path.endsWith('/todos')) {
      const template = templates.find((row) => (row as { id: string }).id === body.templateId) as {
        id: string; name: string; steps: Array<{ instructions: string; key: string; title: string }>
      }
      const id = crypto.randomUUID()
      const todo = { id, agentId, organizationId, title: template.name, templateId: template.id,
        templateVersion: 1, createdByUserId: userId, status: 'open', activeRunId: null,
        threadId: null, triggerId: null, completedAt: null, createdAt: time, updatedAt: time,
        steps: template.steps.map((step, sequence) => ({ ...step, id: crypto.randomUUID(), todoId: id,
          sequence, status: 'pending', note: null, completedAt: null,
          updatedByActorId: null, updatedByActorType: null })) }
      todos = [...todos, todo]
      return todo
    }
    if (path.includes('/steps/')) {
      const stepKey = path.split('/').at(-1)
      const todoId = path.split('/').at(-3)
      todos = todos.map((record) => {
        const todo = record as { id: string; steps: Array<{ key: string }> }
        return todo.id === todoId ? { ...todo, steps: todo.steps.map((step) =>
          step.key === stepKey ? { ...step, ...body, updatedByActorId: userId, updatedByActorType: 'user' } : step) } : todo
      })
      return todos.find((row) => (row as { id: string }).id === todoId)
    }
    throw new Error(`Unexpected fixture mutation: ${path}`)
  },
} as unknown as ApiClient
const session = { me: { user: { id: userId, roleIds: ['member'] } } } as unknown as AuthSessionContextValue
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <MemoryRouter><ToastProvider>
          <main className="min-h-screen bg-[color:var(--main)] p-6 text-[color:var(--tx)]">
            <h1 className="mb-6 text-lg font-semibold">{agent.name} · My to-dos</h1>
            <AgentTodosTab agent={agent} />
          </main>
        </ToastProvider></MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
