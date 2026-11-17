import { deletionRead } from './deletion-fixture'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'
import type { ApiClient } from '@nessie/client-core'
import type { AgentModelFundingSchema, MeResponse, ShellBoot } from '@nessie/schemas'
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
const superAdmin = params.get('super') !== '0'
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
    // A built-in's shared row runs on a level; a person's private choice sits over it.
    sharedTier: builtin ? 'medium' as const : null,
    version: builtin && params.get('grant') === 'stale' ? '88888888-1111-4111-8111-888888888888' : null,
    canRevoke: builtin && params.get('grant') === 'stale', options: [],
  } as z.infer<typeof AgentModelFundingSchema>,
  telephoneVoice: { enabled: false, provider: null as string | null,
    model: null as string | null, voice: null as string | null },
  listReads: [] as string[],
  /** Every read in the order the screen asked, so a walk can count what a first paint costs. */
  reads: [] as string[],
  designerRequests: [] as unknown[],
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

const currentFunding = () => ({ ...state.funding,
      displayModel: state.funding.current ?? (state.agent.provider
        ? (state.agent.provider === 'executor/chatgpt' ? personalModel
          : modelOptions().find(option => option.model === state.agent.model
            && option.provider === state.agent.provider))
        : null),
      displayTier: tierOffers(levels).tiers.find(row =>
        row.tier === (state.funding.currentTier ?? state.agent.modelTier ?? 'medium')) ?? null,})

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  state.reads.push(path)
  const deletion = deletionRead(url.pathname, params.get('zip'))
  if (deletion !== undefined) return deletion
  switch (url.pathname) {
    case '/api/agents/retired-identities': return state.deleted || params.get('retired') === '1' ? [AGENT_ID] : []
    case '/api/agents/models':
      if (url.searchParams.get('scope') === 'private_create') return params.get('personal') ? [personalModel] : []
      if (url.searchParams.has('agentId') && params.get('personal')) return [personalModel]
      if (params.get('catalogue') === 'unavailable') throw new Error('The ordinary model catalogue is unavailable.')
      return [...modelOptions(), ...(state.funding.current ? [state.funding.current] : [])]
    // The model field names the computer a personal plan runs on from the reader's computers.
    case '/api/executors': return []
    case '/api/local-inference/hosts': return { hosts: params.get('personal') ? [personalHost] : [], meta: { total: 1 } }
    case `/api/agents/${AGENT_ID}/model-funding`: return currentFunding()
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
    case '/api/inference/tiers': return tierOffers(levels)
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
      theme: null,
    }
    case `/api/agents/${AGENT_ID}/page`: return { record: state.agent,
      documents: { space: null, coreDocuments: [] },
      attention: { mailboxSuspended: null, stoppedSchedules: 0, failedRuns: 0 },
      funding: currentFunding(),
      publicationStanding: { publishable: false, notPublishableReason: 'not_yours_to_edit', audiences: [],
        listing: null, openVersion: null, origin: null },
      refusals: { status: { status: 404, code: 'AGENT_NOT_FOUND', message: 'Agent not found' },
        availability: { status: 404, code: 'AGENT_NOT_FOUND', message: 'Agent not found' },
        mailbox: { status: 404, code: 'NOT_FOUND', message: 'Mailbox not found.' } },
    }
    case `/api/agents/${AGENT_ID}`: return state.agent
    case `/api/agents/${AGENT_ID}/status`: return null
    case `/api/agents/${AGENT_ID}/mailbox`: return null
    case `/api/agents/${AGENT_ID}/triggers`: return []
    case `/api/agents/${AGENT_ID}/run-failures`: return { failures: [] }
    case `/api/agents/${AGENT_ID}/attention`: return { mailboxSuspended: null, stoppedSchedules: 0, failedRuns: 0 }
    case `/api/agents/${AGENT_ID}/availability`: return null
    case `/api/agents/${AGENT_ID}/docs`:
      if (params.get('instructions') === 'refused') throw new Error('The instructions could not be read.')
      return { documents: [], coreDocuments: [] }
    case `/api/agents/${AGENT_ID}/publish-standing`:
      return { publishable: false, notPublishableReason: 'not_yours_to_edit' }
    case `/api/agents/${AGENT_ID}/store`: return { publishable: false,
      notPublishableReason: 'not_yours_to_edit', audiences: [], listing: null, openVersion: null, origin: null }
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
    case '/api/agents/availability': return {}
    case '/api/agents/identities': return []
    // Hired recruits keep a setup list; this agent is not one, which is what the API answers then.
    case `/api/recruits/agents/${AGENT_ID}/setup`: return { items: [], recruitKey: null }
    case '/api/agents': {
      if (state.deleted) return []
      if (params.get('scenario') !== 'list') return []
      const tab = url.searchParams.get('listTab')
      // The shell's unpaged catalogue: these screens do not draw from it.
      if (!tab) return []
      state.listReads.push(path)
      if (params.get('empty') === tab) return []
      // The one list: the reader's own, the team's and one every team starts with, by name.
      const listed = [
        { ...state.agent, id: '71000000-0000-4000-8000-000000000021', name: 'Built-in Helper',
          systemManaged: true, visibility: 'team' as const, role: 'Librarian' },
        { ...state.agent, id: '71000000-0000-4000-8000-000000000022', name: 'My Helper',
          visibility: 'private' as const, role: 'Note taker' },
        { ...state.agent, name: 'Shared Helper', visibility: 'team' as const },
      ]
      const q = url.searchParams.get('q')?.toLowerCase()
      return q ? listed.filter((row) => `${row.name} ${row.role}`.toLowerCase().includes(q)) : listed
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
    // The shell starts from one boot answer: this account and the organisation `get` answers with.
    if (path === '/api/shell/boot') {
      return Response.json({ data: shellBootFixture(me() as unknown as MeResponse, {
        organization: await get('/api/organizations/current') as ShellBoot['organization'] }) })
    }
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
