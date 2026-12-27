import type { AgentState, FixtureCall, Row, TeamState } from './fixture-state'
export type { FixtureCall } from './fixture-state'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import {
  AgentClientsChannelsSchema,
  AppDetailRecordSchema,
  DeepCrmAgentToolsResponseSchema,
  DeepCrmToolGroupsResponseSchema,
  type AppDetailRecord,
  type DeepCrmAgentToolsResponse,
} from '@nessie/schemas'

import {
  AGENT, APPROVAL_CASES, OUTREACH_AGENT, ONDREJ, ORG, PA, PEOPLE, PROJECT, SALES, SALES_INSTANCE, SUPPORT,
  SUPPORT_INSTANCE, VIEWERS, ago, approvalRecord, everythingHoldings, readinessFor, rowId, salesHoldings,
  supportHoldings, type Holdings, type Viewer,
} from './fixture-data'
import { THOUGHT_LOG_PATH, thoughtLog } from './fixture-thought'
import { DEEP_CRM_GROUPS, type FixtureTool } from './fixture-tools'

/**
 * The server side of the DeepCRM fixture: a stubbed ApiClient that answers as
 * the API does — the member-safe agent-tools read computed from grants and the
 * agent's policy exactly as the worker decides it, the batch and single grant
 * writers, the generic agent PUT, the products list's `crm` verdict, the sync
 * route, the approval read and resolve — and the hooks the runner drives it
 * with (`window.__deepCrmTools`). Every write lands on `calls` in order; every
 * read the fixture does not know lands on `unknown`, so a component that
 * starts asking for something new is noticed rather than silently 404'd.
 *
 * The session and the realtime stream are the browser's own: `/api/auth/me`
 * and `/api/v1/messaging/events/stream` are answered by `window.fetch`, so the shell's
 * stream reader carries an `integration.product.updated` frame to whatever
 * the admin mounts for it — case 46 needs no knowledge of that handler.
 */

const params = new URLSearchParams(location.search)
let approvalUnavailable = params.get('approvalOutage') === 'true'
export const viewer = (params.get('viewer') ?? 'owner') as Viewer
const standing = VIEWERS[viewer]
const teamCount = Number(params.get('teams') ?? '1')
const readinessState = params.get('state') ?? 'ready'

// ─── The session and the event stream ───────────────────────────────────────

const encoder = new TextEncoder()
let stream: ReadableStreamDefaultController<Uint8Array> | null = null

export const installSession = () => {
  const me = {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
    context: { bootstrapMode: false, organizationId: ORG, projectId: PROJECT, teamId: SALES },
    session: { issuedAt: ago(60), sessionId: 'deepcrm-tools-e2e' },
    user: {
      displayName: standing.person.name, email: standing.person.email, id: standing.person.id,
      roleIds: [standing.orgRole], superAdmin: false,
    },
  }
  try {
    window.localStorage.clear()
    window.localStorage.setItem('nessie.admin.token', 'deepcrm-tools-e2e')
  } catch {
    // A fixture without storage still renders; the stream then never opens.
  }
  const passThrough = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    if (path === '/api/auth/me') return Response.json({ data: me })
    if (path === '/api/v1/messaging/events/stream') {
      // The shell's one stream: held open, fed by `announce`.
      const body = new ReadableStream<Uint8Array>({
        cancel: () => { stream = null },
        start: (controller) => { stream = controller },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' }, status: 200 })
    }
    return passThrough(input, init)
  }
}

let eventSerial = 0
/** One content-free `integration.product.updated`, framed as the realtime hub sends it. */
const announce = (teamId: string) => {
  eventSerial += 1
  const data = JSON.stringify({
    data: { productSlug: 'deep-crm', teamId },
    event: 'integration.product.updated',
    ts: new Date().toISOString(),
    type: 'event',
  })
  stream?.enqueue(encoder.encode(`id: fixture-${eventSerial}\nevent: integration.product.updated\ndata: ${data}\n\n`))
}

// ─── DeepCRM's projection, per team ─────────────────────────────────────────

const teamState = (index: number, teamId: string, teamName: string, instanceId: string): TeamState => {
  let serial = 0
  const row = ([name, access, description]: FixtureTool): Row => ({
    access, description, id: rowId(index, ++serial), name,
  })
  return {
    groups: DEEP_CRM_GROUPS.map((group) => ({ id: group.id, label: group.label, rows: group.tools.map(row) })),
    index, instanceId, teamId, teamName,
  }
}

const teams: TeamState[] = [
  teamState(1, SALES, 'Sales', SALES_INSTANCE),
  ...(teamCount === 2 ? [teamState(2, SUPPORT, 'Support', SUPPORT_INSTANCE)] : []),
]
const allRows = () => teams.flatMap((team) => team.groups.flatMap((group) => group.rows))
const rowById = (id: string) => allRows().find((row) => row.id === id) ?? null

// ─── Agents, their policies and grants ──────────────────────────────────────

const agentRecord = (id: string, name: string, extra: Record<string, unknown>) => ({
  agentKind: 'shared', browserEnabled: false, channelIds: [], id, name, organizationId: ORG, ownerUserId: null,
  role: 'Account research', status: 'idle', systemManaged: false, todosEnabled: true, toolPolicy: {},
  visibility: 'team', ...extra,
})

const seedAgent = (record: Record<string, unknown>, holdingsFor: (team: TeamState) => Holdings): AgentState => {
  const state: AgentState = { grants: new Map(), policy: {}, record }
  for (const team of teams) {
    const holdings = holdingsFor(team)
    for (const row of team.groups.flatMap((group) => group.rows)) {
      if (row.access === 'standard') {
        if (!holdings.standardOn.has(row.name)) state.policy[row.id] = false
      } else if (holdings.granted.has(row.name) || holdings.stale.has(row.name)) {
        state.grants.set(row.id, holdings.stale.has(row.name) ? 'stale' : 'current')
        state.policy[row.id] = true
      }
    }
  }
  return state
}

const agents = new Map<string, AgentState>([
  [AGENT, seedAgent(agentRecord(AGENT, 'Sales Assistant', {}),
    (team) => (team.teamId === SALES ? salesHoldings() : supportHoldings()))],
  // Person-owned by Ondrej: the Access tab is read-only for anyone else but an organisation admin.
  [OUTREACH_AGENT, seedAgent(agentRecord(OUTREACH_AGENT, 'Outreach', { ownerUserId: ONDREJ.id }),
    () => salesHoldings())],
  [PA, seedAgent(agentRecord(PA, 'Personal Assistant', {
    agentKind: 'personal_assistant', role: 'Assistant', systemManaged: true,
  }), () => everythingHoldings())],
])
const agentState = (id: string): AgentState => {
  const found = agents.get(id)
  if (!found) throw new ApiClientError('Agent not found', 'AGENT_NOT_FOUND', 404)
  return found
}
export const agentRecordFor = (id: string) => ({ ...agentState(id).record, toolPolicy: { ...agentState(id).policy } })

const isEnabled = (agent: AgentState, row: Row): boolean => (row.access === 'standard'
  ? agent.policy[row.id] !== false
  : agent.grants.get(row.id) === 'current')

const viewerCanEdit = (agentId: string): boolean => {
  if (agentId === PA) return false
  const owner = agentState(agentId).record.ownerUserId
  return !owner || owner === standing.person.id || standing.orgRole !== 'member'
}

const agentTools = (agentId: string): DeepCrmAgentToolsResponse => {
  const agent = agentState(agentId)
  return {
    agentId,
    agentKind: agentId === PA ? 'personal_assistant' : 'shared',
    teams: teams.map((team) => {
      const groups = team.groups.map((group, index) => {
        const tools = group.rows.map((row) => ({
          access: row.access,
          description: row.description,
          enabled: isEnabled(agent, row),
          exposedName: `mcp_${row.name}`,
          name: row.name,
          registryEntryId: row.id,
          stale: row.access === 'explicit' && agent.grants.get(row.id) === 'stale',
        }))
        return {
          counts: { enabled: tools.filter((tool) => tool.enabled).length, tools: tools.length },
          id: group.id, label: group.label, order: index + 1, tools,
        }
      })
      const rows = groups.flatMap((group) => group.tools)
      return {
        counts: {
          enabled: rows.filter((tool) => tool.enabled).length,
          explicit: rows.filter((tool) => tool.access === 'explicit').length,
          tools: rows.length,
        },
        groups, instanceId: team.instanceId, lastSyncedAt: ago(5), teamId: team.teamId, teamName: team.teamName,
      }
    }),
    viewerCanEdit: viewerCanEdit(agentId),
    viewerCanGrant: standing.orgRole === 'owner',
  }
}

/** One explicit grant, as `setAgentToolPolicyForRegistryEntry` writes it. */
const grant = (agentId: string, entry: { enabled: boolean; toolRegistryEntryId: string }) => {
  const row = rowById(entry.toolRegistryEntryId)
  // Keep serving the older catalogue while the grant writer already knows the tool has gone.
  if (!row || row.name === params.get('retired')) {
    throw new ApiClientError('DeepCRM no longer offers this tool.', 'TOOL_REGISTRY_ENTRY_NOT_FOUND', 404,
      { toolRegistryEntryId: entry.toolRegistryEntryId })
  }
  if (row.access !== 'explicit') {
    throw new ApiClientError('Only an explicit tool is granted here.', 'TOOL_EXPLICIT_POLICY_NOT_SUPPORTED', 400,
      { toolRegistryEntryId: row.id })
  }
  const agent = agentState(agentId)
  if (entry.enabled) {
    agent.grants.set(row.id, 'current')
    agent.policy[row.id] = true
  } else {
    agent.grants.delete(row.id)
    delete agent.policy[row.id]
  }
}

const policyTarget = (agentId: string) => {
  const agent = agentState(agentId)
  return {
    agentKind: agentId === PA ? 'personal_assistant' : 'shared', id: agentId,
    name: String(agent.record.name), role: String(agent.record.role), toolPolicy: { ...agent.policy },
  }
}

// ─── The app page ───────────────────────────────────────────────────────────

/** `/api/v1/integrations/apps/deep-crm` shows Sales members one connection, the team's managed instance. */
const deepCrmApp = (): AppDetailRecord => AppDetailRecordSchema.parse({
  agentsWithAccess: [
    { agentId: AGENT, name: 'Sales Assistant', role: 'Account research' },
    { agentId: PA, name: 'Personal Assistant', role: 'Assistant' },
  ],
  aliases: [], appSource: 'nessie', authMethod: 'bearer', canEditTransport: false,
  capabilities: { tools: teams[0]!.groups.flatMap((group) => group.rows)
    .map((row) => ({ description: row.description, name: row.name })) },
  categories: ['crm_sales'], connectionCount: 1,
  connections: [{
    canDisconnect: false, canReconnect: false, canRefreshCapabilities: false, displayName: 'DeepCRM',
    errorMessage: null, id: SALES_INSTANCE, lastConnectedAt: ago(5), scopeId: SALES, scopeType: 'team',
    status: 'connected',
  }],
  displayName: 'DeepCRM', distribution: 'builtin', documentationUrl: null, featured: false, featuredOrder: null,
  iconUrl: null, id: '73000000-0000-4000-8000-000000000001', locked: false,
  longDescription: 'The team’s customer records — people, companies, deals and their history — as the CRM '
    + 'Clients reads and agents work in.',
  managedByIntegration: true, name: 'deep-crm', primaryCategory: 'crm_sales', promptCount: null,
  repositoryUrl: null, resourceCount: null, setupSurface: null, shortDescription: 'Customer records.',
  slug: 'deep-crm', state: 'connected', tags: [], toolCount: 75, trustLevel: 'nessie', vendor: 'UnlikeOtherAI',
  websiteUrl: null,
})

/** `/api/v1/integrations/mcp/tools` lists the Sales instance's explicit and standard tools for the owner. */
const registryRows = () => teams[0]!.groups.flatMap((group) => group.rows).map((row) => ({
  builtin: false, bundleId: null, createdAt: ago(600), createdBy: 'system', description: row.description,
  enabled: true, grants: [], id: row.id, inputSchema: { type: 'object' }, label: row.name,
  managedProductSlug: 'deep-crm', mcpInstanceId: SALES_INSTANCE, organizationId: ORG, outputSchema: null,
  policyKey: row.id, requiresExplicitGrant: row.access === 'explicit',
  scopeKey: `mcp:${ORG}:team:${SALES}`, source: 'mcp-remote', status: 'active', tags: [],
  toolId: `mcp:${SALES_INSTANCE}:${row.name}`, transport: 'mcp', transportConfig: {}, updatedAt: ago(5),
  version: '1',
}))

/**
 * The About tab's groups for the session team (Sales): DeepCRM's groups with
 * their counts, no agent. Null until the team's tools have been read — not
 * this team's CRM, or chosen but never synced.
 */
const toolGroups = () => {
  if (['not_selected', 'not_synced'].includes(store.readiness)) return { team: null }
  const sales = teams[0]!
  const groups = sales.groups.map((group, index) => ({
    counts: {
      explicit: group.rows.filter((row) => row.access === 'explicit').length,
      tools: group.rows.length,
    },
    id: group.id, label: group.label, order: index + 1,
  }))
  return {
    team: {
      counts: {
        explicit: groups.reduce((sum, group) => sum + group.counts.explicit, 0),
        tools: groups.reduce((sum, group) => sum + group.counts.tools, 0),
      },
      groups, lastSyncedAt: ago(5), teamId: sales.teamId, teamName: sales.teamName,
    },
  }
}

// ─── The runner's hooks ─────────────────────────────────────────────────────

const calls: FixtureCall[] = []
const unknown: string[] = []
const store = {
  failNextBatch: false,
  readiness: readinessState,
  resolved: new Map<string, { note: string | null; status: string }>(),
  syncGate: null as null | ((outcome: string) => void),
}

const hooks = {
  calls,
  unknown,
  /** Every `integration.product.updated` the stream has carried. */
  get announced() { return eventSerial },
  get streamOpen() { return stream !== null },
  /** The next batch grant is refused, as a DeepWater guard or a lost race would refuse it. */
  failNextBatch: () => { store.failNextBatch = true },
  /** Answer the Refresh or Sync as me that is in flight: `ok`, `unreachable` or `sign-in`. */
  releaseSync: (outcome: string) => {
    const gate = store.syncGate
    store.syncGate = null
    gate?.(outcome)
  },
  get syncPending() { return store.syncGate !== null },
  /**
   * DeepCRM shipped a build: Records gains `crm_record_compare` and loses
   * `crm_record_at` (its grants and policy key with it, as the projection
   * prunes them), and the team's lane hears one content-free frame.
   */
  changeTools: () => {
    const records = teams[0]!.groups.find((group) => group.id === 'records')!
    const retired = records.rows.find((row) => row.name === 'crm_record_at')
    const revised = records.rows.find((row) => row.name === 'crm_record_delete')
    const grants = agentState(AGENT).grants
    if (revised && grants.get(revised.id) === 'current') grants.set(revised.id, 'stale')
    records.rows = records.rows.filter((row) => row !== retired)
    records.rows.push({
      access: 'standard', description: 'Compare two visible records attribute by attribute before a merge.',
      id: rowId(1, 900), name: 'crm_record_compare',
    })
    for (const agent of agents.values()) {
      if (retired) delete agent.policy[retired.id]
    }
    announce(SALES)
  },
}
;(window as unknown as { __deepCrmTools: typeof hooks }).__deepCrmTools = hooks

// ─── The transport ──────────────────────────────────────────────────────────

type Schema = { safeParse: (input: unknown) => { success: true; data: unknown } | { success: false; error: unknown } }
const parsed = (value: unknown, schema?: Schema): unknown => {
  if (!schema) return value
  const result = schema.safeParse(value)
  if (!result.success) throw new Error(`fixture answer broke the contract: ${JSON.stringify(result.error)}`)
  return result.data
}

const notFound = () => new ApiClientError('Not in fixture', 'NOT_FOUND', 404)

const read = (rawPath: string): unknown => {
  if (rawPath === '/api/v1/identity/accounts/access-check-capability') return { allowed: params.get('system-admin') === '1' }
  if (rawPath.startsWith('/api/v1/identity/accounts?')) return { accounts: [] }
  if (rawPath === '/api/v1/messaging/channels') return []
  const url = new URL(rawPath, window.location.origin)
  const path = url.pathname
  if (path === '/api/v1/integrations/products') {
    return [{ crm: readinessFor(store.readiness, viewer), name: 'DeepCRM', slug: 'deep-crm' }]
  }
  if (path === '/api/v1/integrations/products/deep-crm/agent-tools') {
    const agentId = url.searchParams.get('agentId') ?? ''
    return DeepCrmAgentToolsResponseSchema.parse(
      teamCount === 0 ? { ...agentTools(agentId), teams: [] } : agentTools(agentId),
    )
  }
  if (path === '/api/v1/integrations/products/deep-crm/tool-groups') return DeepCrmToolGroupsResponseSchema.parse(toolGroups())
  if (path === '/api/v1/integrations/tools') {
    return [
      ['web_search', 'Web search', 'Search the web.', 'web'],
      ['send_message', 'Send message', 'Post a message in a conversation.', 'conversation'],
      ['kb_search', 'Search knowledge', 'Search the organisation knowledge base.', 'knowledge'],
    ].map(([id, label, description, category]) => ({
      builtin: true, category, description, enabled: true, id, label, personalAssistantOnly: false,
      projectDelegatedOnly: false, requiresExplicitGrant: false,
      heldByPersonalAssistant: true,
    }))
  }
  if (path === '/api/v1/integrations/mcp/tools') return registryRows()
  if (path === '/api/v1/integrations/mcp/tools/policy-targets') return [policyTarget(AGENT), policyTarget(PA)]
  if (path === '/api/v1/identity/teams') return [{ id: SALES, name: 'Sales' }, { id: SUPPORT, name: 'Support' }]
  if (path === '/api/v1/identity/users') return PEOPLE.map((person) => ({ displayName: person.name, id: person.id }))
  if (path === '/api/v1/agents') return [agentRecordFor(AGENT), agentRecordFor(OUTREACH_AGENT)]
  if (path.startsWith('/api/v1/agents/')) return agentRecordFor(path.split('/')[4] ?? '')
  if (path === '/api/v1/messaging/personal-assistant') return agentRecordFor(PA)
  if (rawPath === '/api/v1/comms/agent-email/config') return { available: false }
  // Access reads mail even when the server has no email configured. No
  // fixture agent has an existing mailbox, so the API allocates nothing.
  for (const [id, agent] of agents) {
    const base = `/api/v1/comms/agents/${id}`
    if (rawPath === `${base}/mailbox`) throw new ApiClientError('Mailbox not found.', 'NOT_FOUND', 404)
    if (!agent.record.systemManaged && rawPath === `${base}/clients-channels`) {
      return AgentClientsChannelsSchema.parse({ channels: [] })
    }
  }
  if (path === '/api/v1/integrations/apps/deep-crm') return deepCrmApp()
  if (path === THOUGHT_LOG_PATH) return thoughtLog()
  if (path.startsWith('/api/v1/workflows/approvals/')) {
    const found = APPROVAL_CASES.find((entry) => path.endsWith(entry.id))
    if (found) {
      if (approvalUnavailable && found.name === 'merge-pending') {
        approvalUnavailable = false
        throw new ApiClientError('Directory unavailable', 'UOA_DIRECTORY_UNAVAILABLE', 503)
      }
      const shown = params.get('labels') === 'unavailable'
        ? { ...found, deepCrm: { ...found.deepCrm, requesterName: null, teamName: null } } : found
      const decided = store.resolved.get(found.id)
      return approvalRecord(decided
        ? { ...shown, note: decided.note, resolverId: standing.person.id,
          status: decided.status as 'approved' | 'rejected' }
        : shown)
    }
  }
  if (path === '/api/v1/comms/crm-authorities') {
    return {
      authorities: [{
        displayNameAttribute: 'name', emailAttribute: 'email', externalOrgId: 'uoa-org', externalTeamId: 'uoa-sales',
        objectType: 'person', provider: 'deepcrm', providerAccountId: null, teamId: SALES,
      }],
      canLink: true, catalogEntryId: SALES_INSTANCE, deepCrmAvailable: true,
      teams: [{
        canConfigure: standing.teamRole !== 'member', externalOrgId: 'uoa-org', externalTeamId: 'uoa-sales',
        id: SALES, name: 'Sales',
      }],
    }
  }
  unknown.push(path)
  throw notFound()
}

const write = async (method: string, path: string, body: unknown): Promise<unknown> => {
  calls.push({ body, method, path })
  const batch = path.match(/^\/api\/v1\/integrations\/mcp\/tools\/policy-targets\/([^/]+)$/)
  if (method === 'PATCH' && batch) {
    if (store.failNextBatch) {
      store.failNextBatch = false
      throw new ApiClientError('Another change to this agent’s tools is in progress.', 'AGENT_TOOL_POLICY_BUSY', 409)
    }
    const entries = (body as { entries: Array<{ enabled: boolean; toolRegistryEntryId: string }> }).entries
    // All or nothing: a refused entry leaves every grant as it was.
    const before = new Map(agentState(batch[1]!).grants)
    const policy = { ...agentState(batch[1]!).policy }
    try {
      for (const entry of entries) grant(batch[1]!, entry)
    } catch (error) {
      agentState(batch[1]!).grants = before
      agentState(batch[1]!).policy = policy
      throw error
    }
    return policyTarget(batch[1]!)
  }
  const single = path.match(/^\/api\/v1\/integrations\/mcp\/tools\/([^/]+)\/policy-targets\/([^/]+)$/)
  if (method === 'PATCH' && single) {
    grant(single[2]!, { enabled: (body as { enabled: boolean }).enabled, toolRegistryEntryId: single[1]! })
    return policyTarget(single[2]!)
  }
  const agentPut = path.match(/^\/api\/v1\/agents\/([^/]+)$/)
  if (method === 'PUT' && agentPut) {
    // The generic PUT replaces the ordinary policy and never touches an explicit grant's key.
    const agent = agentState(agentPut[1]!)
    const explicitKeys = Object.fromEntries(Object.entries(agent.policy)
      .filter(([key]) => rowById(key)?.access === 'explicit'))
    agent.policy = { ...(body as { toolPolicy?: Record<string, boolean> }).toolPolicy, ...explicitKeys }
    return agentRecordFor(agentPut[1]!)
  }
  if (method === 'POST' && path === '/api/v1/integrations/products/deep-crm/sync') {
    const outcome = await new Promise<string>((resolve) => { store.syncGate = resolve })
    if (outcome === 'unreachable') {
      throw new ApiClientError('DeepCRM could not be reached.', 'DEEP_CRM_UNAVAILABLE', 503,
        { reason: 'deepcrm_unreachable' })
    }
    if (outcome === 'sign-in') {
      throw new ApiClientError('Sign in with UnlikeOtherAI.', 'DEEPCRM_SIGN_IN_REQUIRED', 403)
    }
    store.readiness = 'ready'
    return { crm: readinessFor('ready', viewer), name: 'DeepCRM', slug: 'deep-crm' }
  }
  const resolve = path.match(/^\/api\/v1\/workflows\/approvals\/([^/]+)\/resolve$/)
  if (method === 'POST' && resolve) {
    const answer = body as { note?: string; resolution: string }
    store.resolved.set(resolve[1]!, { note: answer.note ?? null, status: answer.resolution })
    return { id: resolve[1] }
  }
  if (method === 'PUT' && path === `/api/v1/comms/crm-authorities/${SALES}`) return { teamId: SALES }
  unknown.push(`${method} ${path}`)
  throw notFound()
}

export const client = {
  delete: async (path: string) => write('DELETE', path, undefined),
  get: async (path: string, schema?: Schema) => parsed(read(path), schema),
  getPage: async (path: string, schema?: Schema) => ({ data: parsed(read(path), schema) }),
  patch: async (path: string, body?: unknown) => write('PATCH', path, body),
  post: async (path: string, body?: unknown) => write('POST', path, body),
  postPage: async (path: string, body?: unknown) => ({ data: await write('POST', path, body) }),
  put: async (path: string, body?: unknown) => write('PUT', path, body),
} as unknown as ApiClient
