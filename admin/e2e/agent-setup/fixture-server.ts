import { deletionRead } from './deletion-fixture'
import type { ApiClient } from '@nessie/client-core'
import type { AgentModelFundingSchema } from '@nessie/schemas'
import type { z } from 'zod'
import { personalHost, personalModel } from './personal-model'

import {
  AGENT_ID,
  ORG,
  PROJECT,
  TEAM,
  USER,
  agent,
  modelOptions,
  tierOffers,
  tools,
} from './fixture-data'

/**
 * The agent-setup fixture's server: the API client's answers, the session,
 * and the Design Assistant's stream. Every write and every Designer request
 * lands on `window.__agentSetupFixture` for the runner, and a read nothing
 * here answers is listed on `unanswered` rather than left to fail silently.
 */

const params = new URLSearchParams(location.search)
const levels = params.get('levels') ?? 'three'
let refuseLevels = params.get('level-error') === 'once'
let refusePrivateModels = params.get('private-error') === 'once'
let refuseCatalogue = params.get('catalogue') === 'once'
const superAdmin = params.get('super') !== '0'
const staleGrant = { model: 'kimi-for-coding', provider: 'subscription/kimi', displayName: 'Kimi for Coding',
  providerDisplayName: 'Kimi for Coding', source: 'subscription' as const,
  modelSubscriptionId: '99999999-1111-4111-8111-999999999999', selectionDisabled: true }
const builtin = params.get('builtin') === '1'
const savedComputer = '71000000-0000-4000-8000-000000000009'
const savedPersonal = '71000000-0000-4000-8000-000000000007'
const codex = { provider: 'local/ollama', model: 'cli:codex', displayName: 'Codex', providerDisplayName: 'Codex',
  source: 'local', localCliEngine: 'codex', ownCodex: true, localManifestDigest: 'd'.repeat(64),
  contextWindowTokens: 100_000 }

type Recorded = { body: unknown; method: string; path: string }

const state = {
  agent: {
    ...agent(params.get('current') ?? 'level'),
    todosEnabled: params.get('page') === '1' && params.get('state') !== 'todos-off' && !builtin,
    ...(builtin ? { model: undefined, provider: undefined, systemManaged: true } : {}),
    ...(params.get('current') === 'codex' ? {
      model: codex.model, provider: codex.provider, localInferenceBindingId: savedComputer, modelTier: undefined,
    } : {}),
    ...(params.get('current') === 'personal' ? {
      model: personalModel.model, provider: personalModel.provider, visibility: 'private' as const,
      localInferenceBindingId: savedPersonal,
      channelIds: ['71000000-0000-4000-8000-000000000006'],
      homeChannelId: '71000000-0000-4000-8000-000000000006',
      ...(params.get('effort') === 'none' ? { effort: 'none' as const } : {}),
    } : {}),
  },
  funding: { current: builtin && params.get('grant') === 'stale' ? staleGrant : null,
    // A built-in's shared row runs on a level; a person's private choice sits over it.
    sharedTier: builtin ? 'medium' as const : null,
    version: builtin && params.get('grant') === 'stale' ? '88888888-1111-4111-8111-888888888888' : null,
    canRevoke: builtin && params.get('grant') === 'stale', options: [],
  } as z.infer<typeof AgentModelFundingSchema>,
  telephoneVoice: { enabled: false, provider: null as string | null,
    model: null as string | null, voice: null as string | null },
  telephoneReads: { choice: 0, models: 0 },
  toolReads: { builtins: 0, registry: 0 },
  listReads: [] as string[],
  designerRequests: [] as unknown[],
  preferences: (params.get('pref') === 'advanced' ? { agentSetupMode: 'advanced' } : {}) as Record<string, unknown>,
  unanswered: [] as string[],
  writes: [] as Recorded[],
  deleted: false,
}
Object.assign(window, { __agentSetupFixture: state })

const navigationReader = params.get('navigation') === '1' && params.get('readonly') === '1'
const member = navigationReader || params.get('billing') === 'member'
const me = () => ({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
  context: { bootstrapMode: false, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
  session: { issuedAt: new Date(Date.now() - 60_000).toISOString(), sessionId: 'agent-setup-e2e' },
  user: {
    displayName: 'Ondrej Rafaj',
    email: 'ondrej@example.test',
    id: navigationReader ? '71000000-0000-4000-8000-000000000099' : USER,
    preferences: state.preferences,
    roleIds: member ? ['member'] : ['owner'],
    superAdmin: !member && superAdmin,
  },
})

const telephoneRead = (part: 'choice' | 'models') => {
  const failure = params.get('telephone-error')
  state.telephoneReads[part]++
  if ((failure === part || failure === 'both') && state.telephoneReads[part] === 1) {
    throw new Error('Fixture telephone read refused')
  }
}
let refuseVoice = params.get('refuse') === 'telephone'

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  const deletion = deletionRead(url.pathname, params.get('zip'))
  if (deletion !== undefined) return deletion
  switch (url.pathname) {
    case `/api/v1/agents/recruits/agents/${AGENT_ID}/setup`: return { recruitKey: null, items: [] }
    case '/api/v1/executors': return []
    case '/api/v1/agents/retired-identities': return state.deleted || params.get('retired') === '1' ? [AGENT_ID] : []
    case '/api/v1/agents/models':
      if (url.searchParams.get('agentId') === AGENT_ID && params.get('current') === 'codex') {
        const laptop = { ...codex, localComputerLabel: 'Laptop', localInferenceHostId: '71000000-0000-4000-8000-000000000010' }
        const desktop = { ...codex, localComputerLabel: 'Office Mac', localInferenceHostId: '71000000-0000-4000-8000-000000000011',
          localInferenceBindingId: savedComputer }
        return params.has('offline') ? [laptop] : [laptop, desktop]
      }
      if (url.searchParams.get('scope') === 'private_create') {
        if (refusePrivateModels) {
          refusePrivateModels = false
          throw new Error('Fixture private catalogue unavailable')
        }
        return params.get('personal') ? [personalModel] : []
      }
      if (refuseCatalogue || params.get('catalogue') === 'unavailable') {
        refuseCatalogue = false
        throw new Error('The ordinary model catalogue is unavailable.')
      }
      if (url.searchParams.has('agentId') && params.get('personal')) {
        return [{ ...personalModel, localInferenceBindingId: savedPersonal }]
      }
      return [...modelOptions(), ...(state.funding.current ? [state.funding.current] : [])]
    case '/api/v1/inference/local/hosts': return { hosts: params.get('personal') ? [personalHost] : [] }
    case `/api/v1/agents/${AGENT_ID}/model-funding`: return state.funding
    case '/api/v1/agents/voice/telephone/models':
      telephoneRead('models')
      return {
        protocolVersion: '2',
        models: [{ provider: 'openai', model: 'gpt-realtime',
          voices: ['marin', 'alloy'].map(voice => ({ provider: 'openai', voice })),
          transport: '/v1/voice/openai/session', protocolVersion: '2', format: 'audio/pcmu',
          limits: { maxResponses: 32, maxOutputTokens: 4096, maxDurationSeconds: 900 } }],
        unavailable: [{ provider: 'gemini', reason: 'final_usage_evidence_unverified' },
          { provider: 'inception', reason: 'metered_speech_pipeline_unavailable' }],
      }
    case `/api/v1/agents/${AGENT_ID}/telephone-voice`:
      telephoneRead('choice')
      return state.telephoneVoice
    case '/api/v1/inference/tiers':
      if (refuseLevels) {
        refuseLevels = false
        throw new Error('Fixture levels unavailable')
      }
      return tierOffers(levels)
    case '/api/v1/workflows/settings/scoped': return { settings: [] }
    case '/api/v1/integrations/tools':
      state.toolReads.builtins++
      if (params.get('tools-error') === 'once' && state.toolReads.builtins === 1) {
        throw new Error('Fixture tools unavailable')
      }
      return tools
    case '/api/v1/integrations/mcp/tools':
      state.toolReads.registry++
      return []
    case '/api/auth/me': return me()
    case '/api/v1/identity/organizations/current': return {
      administration: { status: 'allowed' },
      id: ORG,
      logoAttachmentId: null,
      name: 'Kilo Mayo',
      nameManagedExternally: false,
      role: 'owner',
      stripImageMetadata: false,
    }
    case `/api/v1/agents/${AGENT_ID}`: return state.agent
    case `/api/v1/agents/recruits/agents/${AGENT_ID}/setup`: return { items: [], recruitKey: null }
    case `/api/v1/agents/${AGENT_ID}/status`: return null
    case `/api/v1/comms/agents/${AGENT_ID}/mailbox`: return null
    case `/api/v1/workflows/agents/${AGENT_ID}/triggers`: return []
    case `/api/v1/agents/${AGENT_ID}/run-failures`: return { failures: [] }
    case `/api/v1/agents/${AGENT_ID}/availability`: return null
    case `/api/v1/agents/${AGENT_ID}/docs`:
      if (params.get('instructions') === 'refused') throw new Error('The instructions could not be read.')
      return { documents: [], coreDocuments: [] }
    case `/api/v1/agents/${AGENT_ID}/store`: return null
    case '/api/v1/identity/users': return []
    case '/api/v1/messaging/channels': return []
    case '/api/v1/tasks/projects': return []
    // A credit refusal has the same message for everyone. Only a manager can follow it to billing.
    case '/api/v1/billing-platform/billing/capability': return {
      canManageBilling: !member,
      canReadTeamUsage: false, canReadStatement: !member,
      scope: { organisationId: ORG, teamId: TEAM, tokenVersion: 1, userId: me().user.id },
    }
    // The shell's own reads, which these screens do not draw from.
    case '/api/v1/agents': {
      if (state.deleted) return []
      if (params.get('scenario') !== 'list') return []
      const tab = url.searchParams.get('listTab') ?? 'shared'
      state.listReads.push(path)
      if (params.get('empty') === tab) return []
      const listedAgent = { ...state.agent,
        name: tab === 'built-in' ? 'Built-in Helper' : tab === 'mine' ? 'My Helper' : 'Shared Helper',
        systemManaged: tab === 'built-in', visibility: tab === 'mine' ? 'private' : 'team',
      }
      return [listedAgent]
    }
    case '/api/v1/comms/site-agents': return []
    case '/api/v1/messaging/personal-assistant': return null
    default:
      if (url.pathname.includes('/deep-crm/')) return { teams: [] }
      state.unanswered.push(`GET ${path}`)
      return []
  }
}

const write = (method: string) => async (path: string, body: unknown): Promise<unknown> => {
  state.writes.push({ body, method, path })
  if (path.startsWith(`/api/v1/agents/${AGENT_ID}/model-funding`)) {
    const request = body as { expectedVersion: string | null; selection: unknown }
    if (request.selection !== null || request.expectedVersion !== state.funding.version) {
      throw new Error('The fixture refused an invalid funding revocation.')
    }
    state.funding = { ...state.funding, current: null, version: null, canRevoke: false }
    return state.funding
  }
  if (path === `/api/v1/agents/${AGENT_ID}/telephone-voice`) {
    if (refuseVoice) {
      refuseVoice = false
      throw new Error('Fixture telephone save refused')
    }
    state.telephoneVoice = body as typeof state.telephoneVoice
    return state.telephoneVoice
  }
  if (path === '/api/auth/me/preferences') {
    state.preferences = { ...state.preferences, ...(body as Record<string, unknown>) }
    return me()
  }
  if (path === `/api/v1/agents/${AGENT_ID}`) {
    if (params.get('pending') === 'todos' && body && typeof body === 'object' && 'todosEnabled' in body) {
      return new Promise(() => undefined)
    }
    if (params.get('refuse') === 'web') throw new Error('The fixture refused this write.')
    state.agent = { ...state.agent, ...(body as object) }
    // A tier-only update replaces the previously selected model and account.
    if (body && typeof body === 'object' && 'modelTier' in body && !('model' in body) && !('provider' in body)) {
      delete state.agent.model
      delete state.agent.provider
      delete state.agent.modelSubscriptionId
    }
    return state.agent
  }
  if (path === '/api/v1/agents') return { ...state.agent, ...(body as object), id: AGENT_ID }
  return { ok: true }
}

export const client = {
  delete: async (path: string) => {
    state.writes.push({ path, method: 'DELETE', body: null })
    if (params.get('delete') === 'refused') throw new Error('The fixture refused deletion.')
    state.deleted = true
    return { ok: true }
  },
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: write('PATCH'),
  post: write('POST'),
  put: write('PUT'),
} as unknown as ApiClient

const encoder = new TextEncoder()
const frame = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

const INSTRUCTIONS = [
  'You answer customers\' questions about delivery times for Kilo Mayo.',
  '',
  '- Look the order up before you answer, and give the date the carrier gives.',
  '- If an order has gone missing, say so plainly and hand over to a person.',
  '- Keep replies short and friendly.',
].join('\n')

/**
 * The Design Assistant answering a quick setup: every tool it would call, then
 * its closing words. It ends the way a real response does when the request is
 * aborted, so Stop is tested against the same failure the hook handles live.
 * `&designer=slow` names the agent and then holds until it is stopped.
 */
const designerStream = (signal: AbortSignal | null | undefined): ReadableStream<Uint8Array> => new ReadableStream({
  start: async (controller) => {
    let aborted = false
    signal?.addEventListener('abort', () => {
      aborted = true
      controller.error(new DOMException('The run was stopped.', 'AbortError'))
    }, { once: true })
    const send = (event: string, data: unknown) => {
      if (!aborted) controller.enqueue(frame(event, data))
    }
    const call = async (id: string, name: string, args: Record<string, unknown>) => {
      send('tool_call.start', { id, name })
      await pause(250)
      send('tool_call.done', { args, id, name })
      await pause(150)
    }
    await pause(300)
    if (params.get('designer') === 'selection') {
      await call('1', 'set_tool_selection', { toolIds: ['kb_search', 'kb_document_read', 'file_read'] })
      await call('2', 'batch_toggle_tools', { tools: [
        { toolId: 'message_send', enabled: true }, { toolId: 'file_read', enabled: false },
      ] })
      send('text.delta', { content: 'Review the suggested tools under Access.' })
      if (!aborted) controller.close()
      return
    }
    await call('1', 'set_name', { name: params.get('assistantFixture') === '1' ? 'Launch Scout' : 'Delivery Helper' })
    if (params.get('designer') === 'slow') {
      while (!aborted) await pause(200)
      return
    }
    if (aborted) return
    await call('2', 'set_role', { role: 'Customer support' })
    await call('3', 'set_system_prompt', { content: INSTRUCTIONS })
    await call('4', 'set_model', { model: 'medium', provider: 'nessie/tier' })
    await call('5', 'batch_toggle_tools', {
      tools: ['web_search', 'web_fetch', 'http_fetch'].map((toolId) => ({ enabled: false, toolId })),
    })
    send('text.delta', {
      content: 'I chose Medium: answering from order details is routine, but it has to read them carefully. '
        + 'I left the web off, because everything it needs is in your own systems.',
    })
    if (!aborted) controller.close()
  },
})

/** The session read and the Designer's stream, which the app fetches without the API client. */
export const installSession = ({ preserveStorage = false }: { preserveStorage?: boolean } = {}) => {
  try {
    if (!preserveStorage) window.localStorage.clear()
    window.localStorage.setItem('nessie.admin.token', 'agent-setup-e2e')
  } catch {
    // A fixture without storage still renders.
  }
  const passThrough = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    if (path === '/api/auth/me') return Response.json({ data: me() })
    if (path === '/api/auth/me/preferences') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      state.writes.push({ body, method: 'PATCH', path })
      state.preferences = { ...state.preferences, ...body }
      return Response.json({ data: me() })
    }
    if (params.get('navigation') === '1' && path.startsWith('/api/v1/messaging/threads/') && path.endsWith('/thinking')) {
      return Response.json({ data: { runs: [] } })
    }
    if (path === '/api/v1/messaging/events/stream' || (params.get('navigation') === '1'
      && path.startsWith('/api/v1/messaging/threads/') && path.endsWith('/stream'))) {
      return new Response(new ReadableStream<Uint8Array>(), { headers: { 'content-type': 'text/event-stream' } })
    }
    if (path === '/api/v1/agents/designer/chat') {
      state.designerRequests.push(JSON.parse(String(init?.body ?? '{}')))
      if (params.get('designer') === 'no-credits') {
        return Response.json({ error: { code: 'CREDITS_EXHAUSTED' } }, { status: 402 })
      }
      return new Response(designerStream(init?.signal), { headers: { 'content-type': 'text/event-stream' } })
    }
    return passThrough(input, init)
  }
}
