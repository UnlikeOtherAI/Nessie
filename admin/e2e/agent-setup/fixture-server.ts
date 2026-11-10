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
  effectiveTiers,
  installationSettings,
  modelOptions,
  organisationSettings,
  tools,
  withEstimates,
} from './fixture-data'

/**
 * The agent-setup fixture's server: the API client's answers, the session,
 * and the Design Assistant's stream. Every write and every Designer request
 * lands on `window.__agentSetupFixture` for the runner, and a read nothing
 * here answers is listed on `unanswered` rather than left to fail silently.
 */

const params = new URLSearchParams(location.search)
const levels = params.get('levels') ?? 'three'
const superAdmin = params.get('super') !== '0'
const sharedDefault = { model: 'meta/muse-spark-1.3-contributor', provider: 'openrouter',
  displayName: 'meta/muse-spark-1.3-contributor', providerDisplayName: 'openrouter', source: 'ledger' as const }
const staleGrant = { model: 'kimi-for-coding', provider: 'subscription/kimi', displayName: 'Kimi for Coding',
  providerDisplayName: 'Kimi for Coding', source: 'subscription' as const,
  modelSubscriptionId: '99999999-1111-4111-8111-999999999999', selectionDisabled: true }
const builtin = params.get('builtin') === '1'

type Recorded = { body: unknown; method: string; path: string }

const state = {
  agent: { ...agent(params.get('current') ?? 'level'), ...(builtin ? {
    model: undefined, provider: undefined, systemManaged: true,
  } : {}), ...(params.get('current') === 'personal' ? {
    model: personalModel.model, provider: personalModel.provider, visibility: 'private' as const,
    localInferenceBindingId: '71000000-0000-4000-8000-000000000007',
    channelIds: ['71000000-0000-4000-8000-000000000006'],
    homeChannelId: '71000000-0000-4000-8000-000000000006',
    ...(params.get('effort') === 'none' ? { effort: 'none' as const } : {}),
  } : {}) },
  funding: { current: builtin && params.get('grant') === 'stale' ? staleGrant : null,
    sharedDefault: builtin ? sharedDefault : null,
    version: builtin && params.get('grant') === 'stale' ? '88888888-1111-4111-8111-888888888888' : null,
    canRevoke: builtin && params.get('grant') === 'stale', options: [],
  } as z.infer<typeof AgentModelFundingSchema>,
  telephoneVoice: { enabled: false, provider: null as string | null,
    model: null as string | null, voice: null as string | null },
  listReads: [] as string[],
  designerRequests: [] as unknown[],
  installation: installationSettings(params.get('installation') === 'empty'),
  organisation: organisationSettings(
    params.get('locked') === 'installation',
    params.get('own') === '1',
    params.get('installation') !== 'empty',
  ),
  preferences: (params.get('pref') === 'advanced' ? { agentSetupMode: 'advanced' } : {}) as Record<string, unknown>,
  unanswered: [] as string[],
  writes: [] as Recorded[],
  deleted: false,
}
Object.assign(window, { __agentSetupFixture: state })

const navigationReader = params.get('navigation') === '1' && params.get('readonly') === '1'
const me = () => ({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
  context: { bootstrapMode: false, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
  session: { issuedAt: new Date(Date.now() - 60_000).toISOString(), sessionId: 'agent-setup-e2e' },
  user: {
    displayName: 'Ondrej Rafaj',
    email: 'ondrej@example.test',
    id: navigationReader ? '71000000-0000-4000-8000-000000000099' : USER,
    preferences: state.preferences,
    roleIds: navigationReader ? ['member'] : ['owner'],
    superAdmin: navigationReader ? false : superAdmin,
  },
})

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  const deletion = deletionRead(url.pathname, params.get('zip'))
  if (deletion !== undefined) return deletion
  switch (url.pathname) {
    case '/api/agents/retired-identities': return state.deleted || params.get('retired') === '1' ? [AGENT_ID] : []
    case '/api/agents/models':
      if (url.searchParams.get('scope') === 'private_create') return params.get('personal') ? [personalModel] : []
      if (url.searchParams.has('agentId') && params.get('personal')) return [personalModel]
      if (params.get('catalogue') === 'unavailable') throw new Error('The ordinary model catalogue is unavailable.')
      return [...modelOptions(levels), ...(state.funding.current ? [state.funding.current] : [])]
    case '/api/local-inference/hosts': return { hosts: params.get('personal') ? [personalHost] : [], meta: { total: 1 } }
    case '/api/inference/routing-profiles/offered': return []
    case `/api/agents/${AGENT_ID}/model-funding`: return state.funding
    case '/api/voice/telephone/models': return {
      protocolVersion: '2',
      models: [{ provider: 'openai', model: 'gpt-realtime',
        voices: ['marin', 'alloy'].map(voice => ({ provider: 'openai', voice })),
        transport: '/v1/voice/openai/session', protocolVersion: '2', format: 'audio/pcmu',
        limits: { maxResponses: 32, maxOutputTokens: 4096, maxDurationSeconds: 900 } }],
      unavailable: [{ provider: 'gemini', reason: 'final_usage_evidence_unverified' },
        { provider: 'inception', reason: 'metered_speech_pipeline_unavailable' }],
    }
    case `/api/agents/${AGENT_ID}/telephone-voice`: return state.telephoneVoice
    case '/api/inference/model-tiers': return effectiveTiers(levels)
    case '/api/inference/model-tiers/installation': return state.installation
    case '/api/inference/model-tiers/settings': return state.organisation
    case '/api/settings/scoped': return { settings: [] }
    case '/api/tools': return tools
    case '/api/mcp/tools': return []
    case '/api/auth/me': return me()
    case '/api/organizations/current': return {
      administration: { status: 'allowed' },
      id: ORG,
      logoAttachmentId: null,
      name: 'Kilo Mayo',
      nameManagedExternally: false,
      role: 'owner',
      stripImageMetadata: false,
    }
    case `/api/agents/${AGENT_ID}`: return state.agent
    case `/api/agents/${AGENT_ID}/status`: return null
    case `/api/agents/${AGENT_ID}/mailbox`: return null
    case `/api/agents/${AGENT_ID}/triggers`: return []
    case `/api/agents/${AGENT_ID}/run-failures`: return { failures: [] }
    case `/api/agents/${AGENT_ID}/availability`: return null
    case `/api/agents/${AGENT_ID}/docs`:
      if (params.get('instructions') === 'refused') throw new Error('The instructions could not be read.')
      return { documents: [], coreDocuments: [] }
    case `/api/agents/${AGENT_ID}/store`: return null
    case '/api/users': return []
    case '/api/channels': return []
    case '/api/projects': return []
    // The credit refusal's way to billing: this person manages it.
    case '/api/billing/capability': return {
      canManageBilling: true,
      canReadTeamUsage: false, canReadStatement: true,
      scope: { organisationId: ORG, teamId: TEAM, tokenVersion: 1, userId: USER },
    }
    // The shell's own reads, which these screens do not draw from.
    case '/api/agents': {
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
    case '/api/site-agents': return []
    case '/api/personal-assistant': return null
    default:
      if (url.pathname.includes('/deep-crm/')) return { teams: [] }
      state.unanswered.push(`GET ${path}`)
      return []
  }
}

const write = (method: string) => async (path: string, body: unknown): Promise<unknown> => {
  state.writes.push({ body, method, path })
  if (path.startsWith(`/api/agents/${AGENT_ID}/model-funding`)) {
    const request = body as { expectedVersion: string | null; selection: unknown }
    if (request.selection !== null || request.expectedVersion !== state.funding.version) {
      throw new Error('The fixture refused an invalid funding revocation.')
    }
    state.funding = { ...state.funding, current: null, version: null, canRevoke: false }
    return state.funding
  }
  if (path === `/api/agents/${AGENT_ID}/telephone-voice`) {
    state.telephoneVoice = body as typeof state.telephoneVoice
    return state.telephoneVoice
  }
  if (path === '/api/auth/me/preferences') {
    state.preferences = { ...state.preferences, ...(body as Record<string, unknown>) }
    return me()
  }
  if (path === '/api/inference/model-tiers/installation') {
    const next = body as { locked?: boolean; value: typeof state.installation.value }
    state.installation = {
      ...state.installation,
      locked: next.locked ?? false,
      // The server answers a save with the estimates the new setup produces.
      preview: next.value ? withEstimates(next.value.tiers, next.value) : [],
      value: next.value,
    }
    return state.installation
  }
  if (path === '/api/inference/model-tiers/settings') {
    const next = body as { value: typeof state.organisation.own.value }
    state.organisation = {
      ...state.organisation,
      own: { locked: false, value: next.value },
      resolved: {
        ...state.organisation.resolved,
        setAtScope: next.value ? 'organization' : 'installation',
        value: next.value ?? state.organisation.above.value,
      },
    }
    return state.organisation
  }
  if (path === `/api/agents/${AGENT_ID}`) {
    if (params.get('refuse') === 'web') throw new Error('The fixture refused this write.')
    state.agent = { ...state.agent, ...(body as object) }
    return state.agent
  }
  if (path === '/api/agents') return { ...state.agent, ...(body as object), id: AGENT_ID }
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
    await call('1', 'set_name', { name: params.get('assistantFixture') === '1' ? 'Launch Scout' : 'Delivery Helper' })
    if (params.get('designer') === 'slow') {
      while (!aborted) await pause(200)
      return
    }
    if (aborted) return
    await call('2', 'set_role', { role: 'Customer support' })
    await call('3', 'set_system_prompt', { content: INSTRUCTIONS })
    await call('4', 'set_model', { model: 'gpt-5-mini', provider: 'openai' })
    await call('5', 'batch_toggle_tools', {
      tools: ['web_search', 'web_fetch', 'http_fetch'].map((toolId) => ({ enabled: false, toolId })),
    })
    send('text.delta', {
      content: 'I chose Standard: answering from order details is routine, but it has to read them carefully. '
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
    if (params.get('navigation') === '1' && path.startsWith('/api/threads/') && path.endsWith('/thinking')) {
      return Response.json({ data: { runs: [] } })
    }
    if (path === '/api/events/stream' || (params.get('navigation') === '1'
      && path.startsWith('/api/threads/') && path.endsWith('/stream'))) {
      return new Response(new ReadableStream<Uint8Array>(), { headers: { 'content-type': 'text/event-stream' } })
    }
    if (path === '/api/designer/chat') {
      state.designerRequests.push(JSON.parse(String(init?.body ?? '{}')))
      if (params.get('designer') === 'no-credits') {
        return Response.json({ error: { code: 'CREDITS_EXHAUSTED' } }, { status: 402 })
      }
      return new Response(designerStream(init?.signal), { headers: { 'content-type': 'text/event-stream' } })
    }
    return passThrough(input, init)
  }
}
