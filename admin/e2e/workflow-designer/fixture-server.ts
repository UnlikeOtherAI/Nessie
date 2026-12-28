import { workflowCommands, workflowStarter } from '@nessie/schemas'
import { ApiClientError, type ApiClient } from '@nessie/client-core'

import type { WorkflowTemplateRecord } from '../../src/lib/api-client'
import {
  agents,
  channels,
  ORG,
  PROJECT,
  savedStepSamples,
  TEAM,
  TEMPLATE_IDS,
  templates,
  tools,
  USER,
} from './fixture-data'

/**
 * The workflow designer fixture's server: the API client's answers and the
 * session. Every write lands on `window.__workflowDesignerFixture.writes` for
 * the runner, and a read nothing here answers is listed on `unanswered`
 * rather than left to fail silently. A save answers with the next version of
 * the template, as the API does, so autosave and Save settle the way they do
 * against a real server.
 */

type Recorded = { body: unknown; method: string; path: string; ifMatch?: string }

const state = {
  releaseWrite: undefined as (() => void) | undefined,
  templateReads: 0,
  templates: structuredClone(templates) as Record<string, WorkflowTemplateRecord>,
  unanswered: [] as string[],
  writes: [] as Recorded[],
}
Object.assign(window, { __workflowDesignerFixture: state })

const me = () => ({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
  context: { bootstrapMode: false, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
  session: { issuedAt: new Date(Date.now() - 60_000).toISOString(), sessionId: 'workflow-designer-e2e' },
  user: {
    displayName: 'Ondrej Rafaj',
    email: 'ondrej@example.test',
    id: USER,
    preferences: {},
    roleIds: ['owner'],
    superAdmin: true,
  },
})

const templateFromPath = (pathname: string): WorkflowTemplateRecord | undefined => {
  const match = /^\/api\/v1\/workflows\/([^/]+)(?:\/(.*))?$/.exec(pathname)
  return match ? state.templates[match[1]!] : undefined
}

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  switch (url.pathname) {
    case '/api/auth/me': return me()
    case '/api/v1/agents': return agents
    case '/api/v1/messaging/channels': return channels
    case '/api/v1/integrations/tools': return tools
    case '/api/v1/integrations/mcp/tools': return []
    case '/api/v1/workflows': return Object.values(state.templates)
    case '/api/v1/workflows/workflow-installations': return []
    case '/api/v1/messaging/personal-assistant': return null
    case '/api/v1/identity/organizations/current': return {
      administration: { status: 'allowed' },
      id: ORG,
      logoAttachmentId: null,
      name: 'Kilo Mayo',
      nameManagedExternally: false,
      role: 'owner',
      stripImageMetadata: false,
    }
    default: {
      if (url.pathname === `/api/v1/workflows/${TEMPLATE_IDS.saved}/step-samples`) return savedStepSamples
      if (url.pathname.endsWith('/step-samples')) throw Object.assign(new Error('No samples yet'), { status: 404 })
      const template = templateFromPath(url.pathname)
      if (template) {
        state.templateReads++
        const load = new URLSearchParams(location.search).get('load')
        if (load === 'retry' && state.templateReads === 1) throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
        if (load === 'denied') throw new ApiClientError('Not found', 'NOT_FOUND', 404)
        if (load === 'mismatch') return state.templates[TEMPLATE_IDS.wide]
        return template
      }
      state.unanswered.push(`GET ${path}`)
      return []
    }
  }
}

type FixtureRevision = { id: string; version: number; installations: never[] }
const definitions = new Map<string, {
  id: string; name: string; graph: unknown; version: number; revisions: FixtureRevision[]
}>()

const pinnedRun = () => {
  const definitionId = '61000000-0000-4000-8000-00000000000b'
  const revisionId = '61000000-0000-4000-8000-00000000000d'
  const installationId = '61000000-0000-4000-8000-00000000000e'
  const id = '61000000-0000-4000-8000-00000000000c'
  const graph = workflowStarter('Quick Bugfix')
  const revision = { id: revisionId, definitionId, version: 1, graph, installations: [{ id: installationId, revokedAt: null }] }
  const definition = { id: definitionId, name: 'Delivery', version: 2, graph: workflowStarter('Security Audit'),
    revisions: [{ id: '61000000-0000-4000-8000-00000000000f', version: 2, installations: [] }, revision] }
  const base = { ticketId: '61000000-0000-4000-8000-000000000001', graph, revisionId,
    workUnits: ['api', 'admin', 'docs'].map((branch, index) => ({
      id: '61000000-0000-4000-8000-00000000000' + (index + 2),
      branch: 'ticket/' + branch, repository: 'forge.example/7', workspace: 'project',
    })),
  }
  let ticket = workflowCommands.workflow_plan_validate.schema.parse({ plan: { ...base, dependencies: [
    { from: base.workUnits[0]!.id, to: base.workUnits[1]!.id, requiredState: 'completed' },
  ] } }).plan
  let planVersion = 1
  let decided = false
  let status = 'waiting'
  let version = 3
  let failRead = new URLSearchParams(location.search).get('failRead')
  return (command: string, args: unknown): unknown => {
    if (command === failRead && (command.endsWith('_get') || command.endsWith('_list'))) {
      failRead = null
      throw new ApiClientError('Could not read this workflow', 'INTERNAL', 503)
    }
    if (command === 'workflow_capabilities_list') return { canManage: !location.search.includes('v2-member') }
    if (command === 'workflow_list') return [definition]
    if (command === 'workflow_get') return definition
    if (command === 'workflow_revision_get') return revision
    if (command === 'workflow_context_preview') return { ticket: { title: 'Split work' } }
    if (command === 'workflow_plan_get') return { version: planVersion, plan: ticket }
    if (command === 'workflow_plan_update') {
      const input = workflowCommands.workflow_plan_update.schema.parse(args)
      if (input.expectedVersion !== planVersion) throw new Error('WORKFLOW_REVISION_CONFLICT')
      ticket = input.plan
      return { version: ++planVersion, plan: ticket }
    }
    // Pause and Cancel leave the waiting step in the cursor. The run itself
    // no longer accepts a decision, even though the question is still present.
    if (command === 'workflow_run_get') return { id, revisionId, installationId, version,
      graph, status, questions: { approval: 'Approve this revision?' },
      results: decided ? {} : { approval: { state: 'waiting', outcome: 'human_approval' } } }
    if (command === 'workflow_pause' || command === 'workflow_cancel') {
      const input = workflowCommands[command].schema.parse(args)
      if (input.runId !== id || input.expectedVersion !== version || status === 'cancelled'
        || (command === 'workflow_pause' && status === 'paused')) throw new Error('WORKFLOW_REVISION_CONFLICT')
      status = command === 'workflow_pause' ? 'paused' : 'cancelled'
      if (new URLSearchParams(location.search).get('failAfter') === command) failRead = 'workflow_run_get'
      return { id, version: ++version, status }
    }
    if (command === 'approvals/decision') {
      const input = args as { runId: string; expectedVersion: number; nodeId: string; outcome: string }
      if (status !== 'waiting' || input.expectedVersion !== version || input.runId !== id || input.nodeId !== 'approval' ||
        !['approved', 'changes'].includes(input.outcome)) throw new Error('WORKFLOW_REVISION_CONFLICT')
      decided = true
      status = 'pending'
      version++
      return input
    }
    throw new Error('Unexpected pinned workflow request')
  }
}
const readRun = ['v2-ticket', 'v2-run', 'v2-member'].includes(new URLSearchParams(location.search).get('scenario') ?? '') ? pinnedRun() : null

const write = (method: string) => async (path: string, body: unknown, headers?: Record<string, string>): Promise<unknown> => {
  const ifMatch = headers?.['if-match']
  state.writes.push({ body, method, path, ...(ifMatch ? { ifMatch } : {}) })
  const url = new URL(path, location.origin)
  if (readRun && url.pathname.startsWith('/api/v1/workflows/v2/')) return readRun(url.pathname.slice('/api/v1/workflows/v2/'.length), body)
  if (url.pathname === '/api/v1/workflows/v2/workflow_capabilities_list') return { canManage: true }
  if (url.pathname === '/api/v1/workflows/v2/workflow_list') return [...definitions.values()]
  if (url.pathname === '/api/v1/workflows/v2/workflow_get')
    return definitions.get(workflowCommands.workflow_get.schema.parse(body).definitionId)
  if (url.pathname === '/api/v1/workflows/v2/workflow_create') {
    const { name, graph } = workflowCommands.workflow_create.schema.parse(body)
    const row = { id: '61000000-0000-4000-8000-00000000000b', name, graph, version: 1, revisions: [] }
    definitions.set(row.id, row)
    return row
  }
  if (url.pathname === '/api/v1/workflows/v2/workflow_update') {
    const { name, graph, definitionId, expectedVersion } = workflowCommands.workflow_update.schema.parse(body)
    const current = definitions.get(definitionId)
    if (!current || current.version !== expectedVersion) throw new Error('WORKFLOW_REVISION_CONFLICT')
    const row = { ...current, name, graph, version: expectedVersion + 1 }
    definitions.set(row.id, row)
    return row
  }
  if (url.pathname === '/api/v1/workflows/v2/workflow_publish') {
    const { definitionId, expectedVersion } = workflowCommands.workflow_publish.schema.parse(body)
    const current = definitions.get(definitionId)
    if (!current || current.version !== expectedVersion || current.revisions.some(row => row.version === expectedVersion)) {
      throw new Error('WORKFLOW_REVISION_CONFLICT')
    }
    const revision: FixtureRevision = { id: crypto.randomUUID(), version: current.version, installations: [] }
    definitions.set(definitionId, { ...current, revisions: [revision, ...current.revisions] })
    return { id: revision.id, version: revision.version, definitionId, graph: current.graph }
  }
  if (url.pathname === '/api/v1/workflows' && method === 'POST') {
    const input = body as Pick<WorkflowTemplateRecord, 'graph' | 'name' | 'triggers'>
    const created: WorkflowTemplateRecord = {
      ...state.templates[TEMPLATE_IDS.saved]!,
      ...input,
      id: '61000000-0000-4000-8000-00000000000a',
      version: 1,
    }
    state.templates[created.id] = created
    return created
  }
  const template = templateFromPath(url.pathname)
  if (template && (method === 'PUT' || method === 'PATCH')) {
    const save = new URLSearchParams(location.search).get('save')
    if (state.writes.length === 1 && (save === 'retry' || save === 'changed')) {
      if (save === 'changed') {
        const steps = template.graph.steps.map(step =>
          step.id === 'fetch' ? { ...step, title: 'Read the new releases' } : step)
        state.templates[template.id] = {
          ...template, name: 'Another revision', version: 4, graph: { ...template.graph, steps },
        }
      }
      throw new ApiClientError('Temporary failure', 'UNAVAILABLE', 503)
    }
    if (new URLSearchParams(location.search).has('holdWrite') && state.writes.length === 1) {
      await new Promise<void>((resolve) => { state.releaseWrite = resolve })
      state.releaseWrite = undefined
    }
    if (ifMatch && ifMatch !== String(template.version)) {
      throw new ApiClientError('Newer workflow', 'WORKFLOW_TEMPLATE_VERSION_CONFLICT', 409)
    }
    const input = body as Partial<WorkflowTemplateRecord>
    const next = { ...template, ...input, version: template.version + 1 }
    state.templates[template.id] = next
    return next
  }
  return { ok: true }
}

export const client = {
  delete: async () => ({ ok: true }),
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: write('PATCH'),
  post: write('POST'),
  put: write('PUT'),
} as unknown as ApiClient

/** The session read, which the app fetches without the API client. */
export const installSession = () => {
  try {
    if (!new URLSearchParams(location.search).has('resume')) window.localStorage.clear()
    window.localStorage.setItem('nessie.admin.token', 'workflow-designer-e2e')
  } catch {
    // A fixture without storage still renders.
  }
  const passThrough = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    if (path === '/api/auth/me') return Response.json({ data: me() })
    if (path === '/api/v1/messaging/events/stream') {
      return new Response(new ReadableStream<Uint8Array>(), { headers: { 'content-type': 'text/event-stream' } })
    }
    return passThrough(input, init)
  }
}
