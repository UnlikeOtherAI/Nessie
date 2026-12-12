import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import {
  isWorkflowBranchTaken,
  listWorkflowClassifierPorts,
  readWorkflowStepBranch,
  WORKFLOW_CLASSIFY_STEP_TYPE,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { initializeLocalization } from '../../src/i18n/i18n'
import type {
  WorkflowStepRunRecord,
  WorkflowTemplateRecord,
} from '../../src/lib/api-client'
import { WorkflowTemplatePreviewCanvas } from '../../src/components/features/workflows/WorkflowTemplatePreviewCanvas'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { WorkflowDesignerPage } from '../../src/pages/WorkflowDesignerPage'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { requestUrl } from '../support/request-url'
import '../../src/styles.css'

/**
 * The real workflow designer over a stubbed API, for the classifier step
 * (docs/standards/workflow-classifier.md). Only the transport is fake: every
 * write lands on `window.__workflowClassifierFixture.writes` for the runner
 * to read, and a "test run" is answered by walking the saved graph the way
 * the worker does — the classifier takes `nextOutcome`, steps on its other
 * outcomes come back skipped.
 *
 * `?template=tree` opens a workflow an agent authored: a classifier with
 * steps on two outcomes, no saved layout anywhere. `?view=preview` draws that
 * workflow with the read-only canvas a chat card and a workflow's page use.
 */

const uuid = (digit: number) => `${String(digit).repeat(8)}-2222-4222-8222-222222222222`
const ORGANIZATION = uuid(1)
const TREE_TEMPLATE = uuid(2)
const NEW_TEMPLATE = uuid(3)
const INSTALLATION = uuid(4)
const RUN = uuid(5)
const CHANNEL = uuid(6)
const RESEARCHER = uuid(7)
const SPECIALIST = uuid(8)
const NOW = '2026-10-06T09:00:00.000Z'

const agents = [
  { id: RESEARCHER, name: 'Researcher', role: 'Finds the missing facts', status: 'idle', visibility: 'team' },
  { id: SPECIALIST, name: 'Specialist', role: 'Handles the hard cases', status: 'idle', visibility: 'team' },
].map((agent) => ({ ...agent, channelIds: [CHANNEL], lastActivityAt: NOW }))

const channels = [{ id: CHANNEL, label: 'support', type: 'standard', visibility: 'public' }]

const tools = ['change_detect', 'message_send', 'state_get', 'state_put', 'web_fetch', 'web_search']
  .map((id) => ({
    builtin: true,
    description: '',
    enabled: true,
    id,
    label: id.split('_').map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' '),
    safe: true,
  }))

const record = (id: string, name: string, graph: WorkflowTemplateRecord['graph'], triggers: unknown = [])
: WorkflowTemplateRecord => ({
  bindingSchema: {},
  createdAt: NOW,
  createdByActorId: uuid(9),
  createdByActorType: 'user',
  graph,
  id,
  name,
  organizationId: ORGANIZATION,
  requiredEnvironmentTemplateIds: [],
  triggers,
  updatedAt: NOW,
  variableSchema: {},
  version: 1,
})

const templates = new Map<string, WorkflowTemplateRecord>([[TREE_TEMPLATE, record(TREE_TEMPLATE, 'Support triage', {
  steps: [
    {
      id: 'read',
      input: { toolName: 'web_fetch', url: '{{workflow.input.url}}' },
      title: 'Read the request',
      type: 'tool_call',
    },
    {
      id: 'triage',
      input: {
        kind: 'choice',
        instructions: 'Co tahle žádost potřebuje? Count slang and mispelled requests too.',
        options: [
          { id: 'specialist', label: 'Needs a specialist', description: 'Hard, risky or multi-step.' },
          { id: 'research', label: 'Needs research', description: 'Facts are missing.' },
          { id: 'nothing', label: 'Nothing to do', description: 'Thanks, spam or already solved.' },
        ],
        source: '{{steps.read.output}}',
        stopOutcomes: ['nothing'],
      },
      title: 'What does it need?',
      type: WORKFLOW_CLASSIFY_STEP_TYPE,
    },
    {
      branch: { outcome: 'specialist', step: 'triage' },
      id: 'specialist',
      input: { agentId: SPECIALIST, channelId: CHANNEL, prompt: 'Take this request on.' },
      title: 'Specialist',
      type: 'agent_task',
    },
    {
      branch: { outcome: 'research', step: 'triage' },
      id: 'look',
      input: { query: '{{steps.read.output.result.title}}', toolName: 'web_search' },
      title: 'Search the web',
      type: 'tool_call',
    },
    {
      branch: { outcome: 'research', step: 'triage' },
      id: 'researcher',
      input: { agentId: RESEARCHER, channelId: CHANNEL, prompt: 'Summarise what you found.' },
      title: 'Researcher',
      type: 'agent_task',
    },
  ],
})]])

type Write = { body: unknown; method: string; path: string }
const writes: Write[] = []
const fixture = {
  /** The outcome the next test run's classifiers take; unset takes each one's first. */
  nextOutcome: undefined as string | undefined,
  newTemplateId: NEW_TEMPLATE,
  saved: (id: string) => templates.get(id),
  treeTemplateId: TREE_TEMPLATE,
  writes,
}
Object.assign(window, { __workflowClassifierFixture: fixture })

/** The step rows a run of this graph leaves, decided the way the worker decides them. */
const simulateRun = (template: WorkflowTemplateRecord): WorkflowStepRunRecord[] => {
  const rows: WorkflowStepRunRecord[] = []
  for (const [sequence, step] of template.graph.steps.entries()) {
    const branch = readWorkflowStepBranch(step.branch)
    const classifier = branch ? rows.find((row) => row.stepKey === branch.step) : undefined
    const runs = !branch || isWorkflowBranchTaken(branch, classifier)
    const ports = step.type === WORKFLOW_CLASSIFY_STEP_TYPE ? listWorkflowClassifierPorts(step.input) : []
    const taken = ports.find((port) => port.id === fixture.nextOutcome) ?? ports[0]
    rows.push({
      createdAt: NOW,
      errorMessage: runs ? null : 'Skipped: this path was not taken.',
      id: `${RUN}-${sequence}`,
      input: step.input ?? {},
      output: !runs ? null : taken
        ? { confident: true, kind: step.input?.kind, label: taken.label, outcome: taken.id, value: 87 }
        : { result: 'ok' },
      sequence,
      status: runs ? 'completed' : 'skipped',
      stepKey: step.id,
      stepType: step.type,
      title: step.title ?? step.id,
      updatedAt: NOW,
      workflowRunId: RUN,
    })
  }
  return rows
}

const notFound = () => Object.assign(new Error('Not found'), { code: 'NOT_FOUND', status: 404 })
const run = { createdAt: NOW, id: RUN, input: {}, installationId: INSTALLATION, organizationId: ORGANIZATION, output: {}, startedByActorId: uuid(9), startedByActorType: 'user', updatedAt: NOW }
let lastRunTemplateId = NEW_TEMPLATE

const client = {
  delete: async () => ({ ok: true }),
  getPage: async (path: string) => ({ data: await client.get(path), meta: { hasMore: false } }),
  patch: async () => ({ ok: true }),
  get: async (path: string): Promise<unknown> => {
    const route = new URL(path, window.location.origin).pathname
    if (route === '/api/v1/agents') return agents
    if (route === '/api/v1/messaging/channels') return channels
    if (route === '/api/v1/integrations/tools') return tools
    if (route === '/api/v1/messaging/personal-assistant') return null
    if (route === '/api/v1/identity/organizations/current') {
      return {
        administration: { status: 'allowed' }, id: ORGANIZATION, logoAttachmentId: null, name: 'Fixture',
        nameManagedExternally: false, role: 'owner', stripImageMetadata: false,
      }
    }
    if (route === `/api/v1/workflows/workflow-runs/${RUN}`) {
      return { run: { ...run, status: 'completed' }, steps: simulateRun(templates.get(lastRunTemplateId)!) }
    }
    const template = /^\/api\/v1\/workflows\/([^/]+)$/.exec(route)
    if (template) {
      const found = templates.get(template[1]!)
      if (!found) throw notFound()
      return found
    }
    if (route.endsWith('/step-samples')) throw notFound()
    return []
  },
  post: async (path: string, body: Record<string, unknown>) => {
    writes.push({ body, method: 'POST', path })
    if (path === '/api/v1/workflows') {
      const created = record(NEW_TEMPLATE, String(body.name), body.graph as WorkflowTemplateRecord['graph'], body.triggers)
      templates.set(created.id, created)
      return created
    }
    const install = /^\/api\/v1\/workflows\/([^/]+)\/install$/.exec(path)
    if (install) {
      lastRunTemplateId = install[1]!
      return {
        active: true, config: {}, createdAt: NOW, createdByActorId: uuid(9), createdByActorType: 'user',
        id: INSTALLATION, organizationId: ORGANIZATION, resolvedBindings: {}, status: 'active', updatedAt: NOW,
        workflowTemplateId: install[1], workflowTemplateVersion: 1,
      }
    }
    if (path.endsWith('/run')) return { ...run, status: 'pending' }
    return {}
  },
  put: async (path: string, body: Record<string, unknown>) => {
    writes.push({ body, method: 'PUT', path })
    const id = path.split('/').pop()!
    const current = templates.get(id)
    if (!current) throw notFound()
    const updated = {
      ...current,
      graph: body.graph as WorkflowTemplateRecord['graph'],
      name: String(body.name),
      triggers: body.triggers,
      version: current.version + 1,
    }
    templates.set(id, updated)
    return updated
  },
}
const apiClient = client as unknown as ApiClient

// An organisation owner: the designer's template read and test run are owner-gated.
const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
  context: { bootstrapMode: false, organizationId: ORGANIZATION, projectId: uuid(9), teamId: ORGANIZATION },
  session: { issuedAt: NOW, sessionId: 'workflow-classifier-e2e' },
  user: {
    displayName: 'Owner', email: 'owner@example.test', id: uuid(9), preferences: {}, roleIds: ['owner'],
    superAdmin: false,
  },
}
window.localStorage.setItem('nessie.admin.token', 'workflow-classifier-e2e')
const passThrough = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const route = new URL(requestUrl(input), window.location.origin).pathname
  if (route === '/api/auth/me') return Response.json({ data: me })
  if (route === '/api/v1/messaging/events/stream') {
    return new Response(new ReadableStream<Uint8Array>(), { headers: { 'content-type': 'text/event-stream' } })
  }
  return passThrough(input, init)
}

const params = new URLSearchParams(window.location.search)
// `?theme=` shows the canvas under another palette; the whiteboard stays light in all of them.
const theme = params.get('theme')
if (theme) document.documentElement.dataset.theme = theme
const designer = '/admin/automations/workflows/designer'
const framed = (body: ReactNode) => (
  <LocalBackProvider>
    <ToastProvider>
      <div className="h-screen" style={{ background: 'var(--main)', color: 'var(--tx)' }}>{body}</div>
    </ToastProvider>
  </LocalBackProvider>
)
const page = framed(<WorkflowDesignerPage />)
const preview = framed(
  <main className="grid gap-6 p-6">
    <section className="w-[480px] rounded-[var(--radius-md)] border border-[var(--line)] p-2" data-testid="compact-preview">
      <WorkflowTemplatePreviewCanvas compact template={templates.get(TREE_TEMPLATE)!} />
    </section>
    <section data-testid="full-preview">
      <WorkflowTemplatePreviewCanvas template={templates.get(TREE_TEMPLATE)!} />
    </section>
  </main>,
)
const router = createMemoryRouter(
  [
    { element: params.get('view') === 'preview' ? preview : page, path: designer },
    { element: page, path: `${designer}/:workflowTemplateId` },
    { element: framed(<div data-testid="left-designer" />), path: '*' },
  ],
  { initialEntries: [params.get('template') === 'tree' ? `${designer}/${TREE_TEMPLATE}` : designer] },
)

/** The page mounts once the session is in, as it does in the app. */
const SignedIn = ({ children }: { children: ReactNode }) =>
  useAuthSession().sessionState === 'authenticated' ? <>{children}</> : null

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider>
      <ApiClientProvider client={apiClient}>
        <SignedIn>
          <AgentIdentityProvider>
            <RouterProvider router={router} />
          </AgentIdentityProvider>
        </SignedIn>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
