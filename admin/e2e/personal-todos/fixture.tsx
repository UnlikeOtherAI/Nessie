import { ApiClientProvider, ApiClientError, type ApiClient } from '@nessie/client-core'
import {
  AgentRunFailuresResponseSchema, AgentStorePublicationSchema, AgentTodoTemplateStepInputSchema,
  assignStepKeys, NessieRecruitSetupSchema,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AgentsPage } from '../../src/pages/AgentsPage'
import { createReadQueryCache } from '../../src/lib/read-query-cache'
import { proposalReview } from './template-review-fixture'
import { deniedReadFamilies } from '../../src/providers/read-cache-policy'
import { AgentDetailPage } from '../../src/pages/AgentDetailPage'
import { AgentTodoDetailPage } from '../../src/pages/AgentTodoDetailPage'
import { agentTodoKeys } from '../../src/facades/agent-todos/keys'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import type { AgentRecord } from '../../src/lib/api-client'
import '../../src/styles.css'

const userId = '11111111-1111-4111-8111-111111111111'
const otherUserId = '99999999-9999-4999-8999-999999999999'
const agentId = '22222222-2222-4222-8222-222222222222'
const organizationId = '33333333-3333-4333-8333-333333333333'
const threadId = '55555555-5555-4555-8555-555555555555'
const triggerId = '66666666-6666-4666-8666-666666666666'
const channelId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const activeRunId = '77777777-7777-4777-8777-777777777777'
const time = '2026-10-01T12:00:00.000Z'
const persona = new URLSearchParams(location.search).get('persona') ?? 'personal-assistant'
const appRelease = persona === 'app-release-agent'
const detailMissing = new URLSearchParams(location.search).get('detail') === 'missing'
const detailFailsOnce = new URLSearchParams(location.search).get('detail') === 'fails-once'
let detailReadFailures = 0
const proposal = persona === 'admin' ? new URLSearchParams(location.search).get('proposal') : null
const storageKey = `todo-table-evaluation:v2:${persona}${proposal ? ':' + proposal : ''}`
const visibility = persona === 'admin' ? 'team' : 'private'
const scheduleRetry = new URLSearchParams(location.search).get('schedule') === 'retry'
let scheduleFailed = false
const schedules: Record<string, unknown>[] = []
const runScenario = new URLSearchParams(location.search).get('run')
const runTargets: unknown[] = []
let channelReadFailed = false

type TodoStep = {
  id: string
  todoId: string
  sequence: number
  key: string
  title: string
  instructions: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
  note: string | null
  updatedByActorType: 'user' | 'agent' | null
  updatedByActorId: string | null
  completedAt: string | null
}
type Todo = {
  id: string
  visibility: 'private' | 'team'
  agentId: string
  organizationId: string
  templateId: string | null
  templateVersion: number | null
  title: string
  status: 'open' | 'running' | 'completed' | 'cancelled'
  createdByUserId: string | null
  triggerId: string | null
  threadId: string | null
  activeRunId: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  steps: TodoStep[]
}
type Template = {
  id: string
  visibility: 'private' | 'team'
  organizationId: string
  agentId: string
  name: string
  description: string | null
  steps: Array<{ key: string; title: string; instructions: string }>
  version: number
  status: 'draft' | 'active' | 'archived'
  authorType: 'user' | 'agent'
  createdByUserId: string | null
  proposedByRunId: string | null
  createdAt: string
  updatedAt: string
}
type Store = { todos: Todo[]; templates: Template[] }
type ListItem = { kind: 'todo'; todo: Todo } | { kind: 'template'; template: Template }

const makeUuid = (serial: number) => `44444444-4444-4444-8444-${String(serial).padStart(12, '0')}`

const makeStep = (
  todoId: string,
  serial: number,
  title: string,
  instructions: string,
  status: TodoStep['status'] = 'pending',
): TodoStep => ({
  id: makeUuid(serial + 10_000), todoId, sequence: 0, key: `step-${serial}`,
  title, instructions, status, note: null, updatedByActorType: null,
  updatedByActorId: null, completedAt: null,
})

const makeTemplate = (serial: number, name: string, ownerId: string): Template => ({
  id: makeUuid(serial), organizationId, agentId, name, visibility, description: `Fixture template ${serial}`,
  steps: [{ key: `template-step-${serial}`, title: `Step ${serial}`, instructions: `Do fixture work ${serial}.` }],
  version: 1, status: 'active', authorType: 'user', createdByUserId: ownerId,
  proposedByRunId: null, createdAt: time, updatedAt: time,
})

const makeTodo = (serial: number, title: string, createdByUserId: string | null = userId): Todo => {
  const id = makeUuid(serial)
  return {
    id, organizationId, agentId, visibility, templateId: null, templateVersion: null, title,
    status: 'open', createdByUserId, triggerId: null, threadId: null, activeRunId: null,
    completedAt: null, createdAt: time, updatedAt: time,
    steps: [makeStep(id, serial, `Step ${serial}`, `Complete fixture work ${serial}.`)],
  }
}

const seedStore = (): Store => {
  const todos: Todo[] = []
  const templates: Template[] = []
  // Enough rows to exercise all four shared page sizes and multiple cursor hops.
  for (let index = 1; index <= 64; index += 1) todos.push(makeTodo(index, `Fixture to-do ${String(index).padStart(3, '0')}`))
  for (let index = 101; index <= 148; index += 1) templates.push(makeTemplate(index, `Fixture template ${String(index - 100).padStart(3, '0')}`, userId))
  if (proposal) Object.assign(templates[0]!, {
    name: 'A draft for review', status: 'draft', authorType: 'agent', createdByUserId: null,
    proposedByRunId: activeRunId, version: 1,
  })

  const snapshotTodoId = '88888888-8888-4888-8888-888888888888'
  todos.unshift({
    id: snapshotTodoId, organizationId, agentId, visibility, templateId: null, templateVersion: null,
    title: 'Agent completed rehearsal with a deliberately long title that must remain actionable',
    status: 'completed', createdByUserId: null, triggerId, threadId, activeRunId,
    completedAt: time, createdAt: time, updatedAt: time,
    steps: [{
      ...makeStep(snapshotTodoId, 901, 'Write the rehearsal brief',
        'Read the source notes, write a concise rehearsal brief, and preserve the final decisions for the team.', 'completed'),
      note: 'Completed from the agent run; keep this note on the original only.',
      updatedByActorType: 'agent', updatedByActorId: agentId, completedAt: time,
    }],
  })
  const rehearsalTemplate = makeTemplate(902, 'A long reusable rehearsal template name that needs room beside its pill', userId)
  rehearsalTemplate.steps[0] = { key: 'template-step-902', title: 'Read the rehearsal source notes', instructions: 'Read the source notes, write a concise rehearsal brief, and preserve the final decisions for the team.' }
  templates.unshift(rehearsalTemplate)
  templates.push(makeTemplate(903, 'Other user private template must stay hidden', otherUserId))
  return { todos, templates }
}

const readStore = (): Store => {
  const stored = localStorage.getItem(storageKey)
  if (!stored) return seedStore()
  try {
    return JSON.parse(stored) as Store
  } catch {
    localStorage.removeItem(storageKey)
    return seedStore()
  }
}
let store = readStore()
const requests: string[] = []
const saveStore = () => localStorage.setItem(storageKey, JSON.stringify(store))
const visibleItems = (): ListItem[] => {
  const visibleTemplates = store.templates.filter((template) =>
    persona !== 'personal-assistant' || template.createdByUserId === userId || template.authorType === 'agent')
  const visibleTodos = store.todos.filter((todo) =>
    persona !== 'personal-assistant' || todo.createdByUserId === userId || todo.createdByUserId === null)
  return [
    ...visibleTodos.map((todo): ListItem => ({ kind: 'todo', todo })),
    ...visibleTemplates.map((template): ListItem => ({ kind: 'template', template })),
  ].sort((left, right) => {
    const leftTime = left.kind === 'todo' ? left.todo.updatedAt : left.template.updatedAt
    const rightTime = right.kind === 'todo' ? right.todo.updatedAt : right.template.updatedAt
    return rightTime.localeCompare(leftTime) || rowName(left).localeCompare(rowName(right))
  })
}
const rowName = (item: ListItem) => item.kind === 'todo' ? item.todo.title : item.template.name

const responseList = (path: string) => {
  const url = new URL(path, location.origin)
  const allItems = visibleItems()
  const limit = Number(url.searchParams.get('limit') ?? 25)
  const cursor = url.searchParams.get('cursor')
  const page = cursor ? Number(cursor.replace(/^page:/, '')) : 0
  const direction = url.searchParams.get('direction')
  const currentPage = Math.max(0, page + (direction === 'backward' ? -1 : 0))
  const data = allItems.slice(currentPage * limit, (currentPage + 1) * limit)
  const pageCount = Math.max(1, Math.ceil(allItems.length / limit))
  return {
    data,
    meta: {
      hasMore: currentPage + 1 < pageCount,
      nextCursor: currentPage + 1 < pageCount ? `page:${currentPage + 1}` : null,
      prevCursor: currentPage > 0 ? `page:${currentPage}` : null,
      total: allItems.length,
    },
  }
}

const newTodo = (body: Record<string, unknown>): Todo => {
  const template = typeof body.templateId === 'string'
    ? store.templates.find((entry) => entry.id === body.templateId)
    : undefined
  const id = crypto.randomUUID()
  const sourceSteps = body.steps as Array<{ key?: string; title: string; instructions: string }> | undefined
  const steps = (sourceSteps ?? template?.steps ?? []).map((step, index) => ({
    id: crypto.randomUUID(), todoId: id, sequence: index, key: step.key ?? `new-step-${index + 1}`,
    title: step.title, instructions: step.instructions, status: 'pending' as const, note: null,
    updatedByActorType: null, updatedByActorId: null, completedAt: null,
  }))
  return {
    id, organizationId, agentId, title: String(body.title ?? template?.name ?? ''),
    visibility: body.visibility === 'private' ? 'private' : 'team',
    templateId: template?.id ?? null, templateVersion: template?.version ?? null,
    status: 'open', createdByUserId: userId, triggerId: null, threadId: null, activeRunId: null,
    completedAt: null, createdAt: time, updatedAt: time, steps,
  }
}

const hostedModel = { displayName: 'Fixture model', model: 'fixture-model', provider: 'openai',
  providerDisplayName: 'OpenAI', source: 'subscription', modelSubscriptionId: makeUuid(959) }

const client = {
  get: async (path: string) => {
    requests.push(`GET ${path}`)
    if (path.startsWith('/api/v1/workflows/approvals?')) {
      return proposalReview(path, proposal, { agentId, organizationId, teamId: makeUuid(951), templateId: makeUuid(101) })
    }
    if (path === '/api/v1/agents?scope=all' || path === '/api/v1/agents') return [agent]
    if (path === `/api/v1/agents/${agentId}`) {
      if (detailMissing) throw new ApiClientError('Agent not found', 'AGENT_NOT_FOUND', 404)
      if (detailFailsOnce && detailReadFailures++ === 0) throw new Error('Fixture detail read failed once')
      return agent
    }
    // Generic activity status deliberately refuses built-in blueprints.
    if (path === `/api/v1/agents/${agentId}/status`) {
      await new Promise(resolve => setTimeout(resolve, 1_500))
      throw new ApiClientError('Agent not found', 'AGENT_NOT_FOUND', 404)
    }
    // A shared agent opens on About before the user chooses To-dos. These
    // reads are skipped on built-ins and have object responses, even when empty.
    if (path === `/api/v1/agents/${agentId}/run-failures`) return AgentRunFailuresResponseSchema.parse({ failures: [] })
    if (path === `/api/v1/agents/recruits/agents/${agentId}/setup`) {
      return NessieRecruitSetupSchema.parse({ items: [], recruitKey: null })
    }
    if (path === `/api/v1/agents/${agentId}/store`) return AgentStorePublicationSchema.parse({
      publishable: true, notPublishableReason: null, audiences: ['team'], listing: null, openVersion: null, origin: null,
    })
    if (path === `/api/v1/comms/agents/${agentId}/mailbox` || path === `/api/v1/agents/${agentId}/availability`) return null
    if (path === '/api/v1/agents/voice/telephone/models') return { protocolVersion: 'fixture', models: [], unavailable: [] }
    if (path === `/api/v1/agents/${agentId}/telephone-voice`) return {
      enabled: false, provider: null, model: null, voice: null,
    }
    if (path.startsWith('/api/v1/workflows/settings/scoped?')) return { settings: [] }
    if (path === '/api/v1/messaging/channels') {
      if (runScenario === 'retry' && !channelReadFailed) {
        channelReadFailed = true
        throw new ApiClientError('Channel read failed', 'UNAVAILABLE', 503)
      }
      const joined = {
        id: channelId, label: 'A very long rehearsal channel name that must wrap on a phone',
        type: persona === 'admin' ? 'standard' : 'dm', visibility: 'private', isGroupDm: false, dmUserId: null,
        systemChannelType: persona === 'admin' ? null
          : persona === 'personal-assistant' ? 'personal_assistant' : 'system_agent',
        viewerIsMember: true,
      }
      const publicRoom = { ...joined, id: makeUuid(962), label: 'Unjoined room', visibility: 'public', viewerIsMember: false }
      return persona !== 'admin' || !runScenario ? [joined]
        : runScenario === 'unjoined' ? [publicRoom] : [publicRoom, joined]
    }
    if (path === `/api/v1/workflows/agents/${agentId}/triggers?state=live`) {
      if (scheduleRetry && !scheduleFailed && location.pathname.includes('/todo-templates/')) {
        scheduleFailed = true
        throw new ApiClientError('Temporary failure', 'UNAVAILABLE', 503)
      }
      return [...schedules]
    }
    if (path.includes('/model-funding')) return {
      current: hostedModel, version: makeUuid(960), canRevoke: true, options: [hostedModel],
    }
    if (path.includes('/models?')) return [hostedModel]
    if (path.includes('/inference/tiers?')) return {
      residency: 'global', residencySource: 'organisation_default', surchargePercent: 0, referenceCredits: null, tiers: [],
    }
    if (path === `/api/v1/agents/${agentId}/docs`) return { documents: [], coreDocuments: [] }
    if (path.includes('/todo-templates')) {
      const id = path.split('/').at(-1)?.split('?')[0]
      if (id && id !== 'todo-templates') return structuredClone(store.templates.find((template) => template.id === id))
      return store.templates.filter((template) => path.includes('includeArchived=true') || template.status !== 'archived')
    }
    if (path.includes('/todos/')) {
      const id = path.split('/').at(-1)
      return structuredClone(store.todos.find((todo) => todo.id === id))
    }
    if (/\/api\/v1\/agents\/todos\//.test(path)) {
      const id = path.split('/').at(-1)
      return store.todos.find((todo) => todo.id === id)
    }
    return []
  },
  getPage: async (path: string) => {
    requests.push(`GET_PAGE ${path}`)
    if (path.startsWith('/api/v1/agents?')) return { data: [agent], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 1 } }
    return responseList(path)
  },
  post: async (path: string, body: Record<string, unknown> = {}) => {
    requests.push(`POST ${path}`)
    if (path === `/api/v1/workflows/agents/${agentId}/triggers`) {
      const schedule = { ...body, id: triggerId, agentId, status: 'active' }
      schedules.push(schedule)
      return schedule
    }
    if (path.endsWith('/todo-templates')) {
      const template = {
        id: crypto.randomUUID(), organizationId, agentId, name: String(body.name),
        visibility: body.visibility === 'private' ? 'private' : 'team',
        description: typeof body.description === 'string' ? body.description : null,
        steps: assignStepKeys(AgentTodoTemplateStepInputSchema.array().parse(body.steps)),
        version: 1, status: 'active', authorType: 'user', createdByUserId: userId,
        proposedByRunId: null, createdAt: time, updatedAt: time,
      } satisfies Template
      store.templates.unshift(template)
      saveStore()
      return template
    }
    if (path.endsWith('/todos')) {
      const todo = newTodo(body)
      store.todos.unshift(todo)
      saveStore()
      return todo
    }
    if (path.includes('/steps/')) {
      const [, todoId, , stepKey] = path.split('/').slice(-4)
      const todo = store.todos.find((entry) => entry.id === todoId)
      if (!todo) throw new Error(`Fixture todo not found: ${todoId}`)
      todo.steps = todo.steps.map((step) => step.key === stepKey
        ? { ...step, status: body.status as TodoStep['status'], note: (body.note as string | null) ?? step.note,
          updatedByActorType: 'user', updatedByActorId: userId, completedAt: body.status === 'completed' ? time : null }
        : step)
      todo.updatedAt = time
      saveStore()
      return todo
    }
    if (path.endsWith('/cancel')) {
      const todo = store.todos.find((entry) => entry.id === path.split('/').at(-2))
      if (todo) { todo.status = 'cancelled'; todo.activeRunId = null }
      saveStore()
      return todo
    }
    if (path.endsWith('/archive')) {
      const template = store.templates.find((entry) => entry.id === path.split('/').at(-2))
      if (template) template.status = 'archived'
      saveStore()
      return template
    }
    if (path.endsWith('/run')) {
      runTargets.push(body.channelId)
      if (runScenario === 'hold') {
        await new Promise<void>(resolve => { Object.assign(window, { releaseTodoRun: () => resolve() }) })
      }
      if (body.channelId !== channelId) throw new ApiClientError('Not joined', 'CHANNEL_NOT_FOUND', 404)
      const todo = store.todos.find((entry) => entry.id === path.split('/').at(-2))
      if (todo) { todo.status = 'running'; todo.activeRunId = activeRunId }
      saveStore()
      return todo
    }
    throw new Error(`Unexpected fixture mutation: ${path}`)
  },
  put: async (path: string, body: Record<string, unknown> = {}) => {
    requests.push(`PUT ${path}`)
    const template = store.templates.find((entry) => entry.id === path.split('/').at(-1))
    if (!template) throw new Error(`Fixture template not found: ${path}`)
    if (body.version !== template.version) throw new ApiClientError('Template changed', 'CONFLICT', 409)
    const steps = body.steps === undefined ? template.steps
      : assignStepKeys(AgentTodoTemplateStepInputSchema.array().parse(body.steps))
    Object.assign(template, body, { steps, updatedAt: time, version: template.version + 1 })
    saveStore()
    return structuredClone(template)
  },
} as unknown as ApiClient

const agent = {
  id: agentId,
  name: appRelease ? 'App Release Agent' : persona === 'personal-assistant' ? 'Personal Assistant' : 'Agent Designer',
  role: appRelease ? 'app release management' : persona === 'personal-assistant' ? 'Personal Assistant' : 'Agent Designer',
  status: 'idle',
  lastActivityAt: time,
  model: 'fixture-model',
  provider: 'openai',
  agentKind: persona === 'personal-assistant' ? 'personal_assistant' : 'shared',
  systemSlug: appRelease ? 'app-release-agent'
    : persona === 'personal-assistant' || persona === 'admin' ? null : 'agent-designer',
  systemManaged: persona !== 'admin',
  dmAddressable: appRelease,
  ownerUserId: persona === 'admin' ? userId : null,
  surfacePolicy: persona === 'personal-assistant' ? 'dm_only' : 'channel_and_dm',
  todosEnabled: true,
  // The first binding can be absent from the current reader's channel list.
  channelIds: persona === 'admin' ? [makeUuid(962), channelId] : [channelId],
} as unknown as AgentRecord

declare global {
  interface Window {
    __todoFixture: {
      storageKey: string
      snapshot: () => Store
      requests: string[]
      schedules: Record<string, unknown>[]
      runTargets: unknown[]
      reviseTemplate: (id: string) => Promise<void>
      reset: () => void
    }
  }
}

window.__todoFixture = {
  storageKey,
  snapshot: () => JSON.parse(localStorage.getItem(storageKey) ?? '{"todos":[],"templates":[]}') as Store,
  requests,
  schedules,
  runTargets,
  reviseTemplate: async (id) => {
    const template = store.templates.find((entry) => entry.id === id)
    if (!template) throw new Error('Expected an existing template')
    template.name = 'Revised in another window'
    template.version++
    saveStore()
    await queryClient.invalidateQueries({ queryKey: agentTodoKeys.template(agentId, id) })
  },
  reset: () => { localStorage.removeItem(storageKey); store = seedStore(); saveStore() },
}
saveStore()

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const cache = createReadQueryCache({ queryClient, storage: () => localStorage,
  project: () => undefined, deniedFamilies: deniedReadFamilies })
cache.activate(`agent-detail-fixture:${persona}`)
cache.start()

const session = { me: {
  user: { id: userId, email: 'todo-fixture@example.test', displayName: 'Todo Fixture', roleIds: persona === 'admin' ? ['owner'] : ['member'] },
  context: { organizationId, projectId: makeUuid(950), teamId: makeUuid(951), channelId: null, bootstrapMode: false },
  session: { sessionId: 'todo-fixture-session', issuedAt: time },
  auth: { providerId: 'fixture', providerType: 'local', autoRedirectToSso: false },
} } as unknown as AuthSessionContextValue
activateTeamContent({ apiOrigin: location.origin, userId, organizationId, teamId: makeUuid(951) })
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <BrowserRouter>
          <LocalBackProvider>
            <ShellStateProvider value={{ onCreateAgent: () => undefined, onCreateChannel: () => undefined,
              onSelectAgent: () => undefined, onLogout: () => undefined, openDrawer: () => undefined,
              controls: { team: <button type="button">Fixture team</button>, account: <button type="button">Fixture account</button> },
              shellItems: { items: [], handlers: {} }, rootItemsEnabled: false, teamLabel: 'Fixture team' }}>
            <PhoneNavigationProvider>
              <ToastProvider>
                <main className="min-h-screen bg-[color:var(--main)] p-4 text-[color:var(--tx)]">
                  <Routes>
                    <Route path="/e2e/personal-todos/index.html" element={<AgentsPage />} />
                    <Route path="/admin/agents" element={<AgentsPage />} />
                    <Route path="/admin/agents/:agentId" element={<AgentDetailPage />} />
                    <Route path="/admin/agents/:agentId/todos/:todoId" element={<AgentTodoDetailPage />} />
                    <Route path="/admin/agents/:agentId/todo-templates/:templateId" element={<AgentTodoDetailPage />} />
                  </Routes>
                </main>
              </ToastProvider>
            </PhoneNavigationProvider>
            </ShellStateProvider>
          </LocalBackProvider>
        </BrowserRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
