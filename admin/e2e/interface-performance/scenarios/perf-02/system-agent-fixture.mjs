import assert from 'node:assert/strict'
import { installIdleActivitySocket } from '../perf-00/baseline-fixture.mjs'
import { installShellFixture, channels, ids, uid } from './shell-fixture.mjs'

const at = '2026-10-16T09:00:00.000Z'
export const operationalFields = ['status', 'lastActivityAt', 'updatedAt', 'currentRunId',
  'currentToolName', 'currentToolStartedAt']
export const configurationFields = ['systemPrompt', 'toolPolicy', 'speakingStyle', 'voiceName']
const model = { provider: 'fixture', providerDisplayName: 'Fixture', model: 'fixture-model',
  displayName: 'Fixture model' }
export const builtIn = { id: uid(60_001), name: 'Agent Designer', role: 'agent designer',
  visibility: 'team', agentKind: 'shared', systemManaged: true, systemSlug: 'agent-designer',
  channelIds: [channels[0].id], teamId: ids.team, createdAt: at, todosEnabled: false,
  browserEnabled: false, surfacePolicy: 'shared', provider: model.provider, model: model.model }
export const assistant = { ...builtIn, id: uid(60_002), name: 'Personal Assistant',
  role: 'personal assistant', agentKind: 'personal_assistant', systemSlug: 'personal-assistant',
  surfacePolicy: 'dm_only', channelIds: [uid(60_003)] }
export const fullConfiguration = (agent) => ({ ...agent,
  systemPrompt: `Stored ${agent.name} instructions. Preserve these exact instructions.`,
  speakingStyle: 'Warm and brief. Preserve this stored manner.', voiceName: 'Kore',
  toolPolicy: { web_search: true, browser_open: false }, effort: 'medium' })

/** Only HTTP and a routed socket are controlled; server authority has separate PG/UOA tests. */
export const installSystemAgentFixture = async (context, role) => {
  const base = await installShellFixture(context, { role, uoa: true })
  const reads = []
  let socket
  await installIdleActivitySocket(context, (current) => { socket = current })
  const paChannel = { ...channels[0], id: assistant.channelIds[0], defaultThreadId: uid(60_004),
    label: 'Personal Assistant', slug: null, type: 'dm', visibility: 'private',
    systemChannelType: 'personal_assistant', dmUserId: ids.user }
  const paState = { agent: assistant, channel: paChannel,
    thread: { id: paChannel.defaultThreadId, channelId: paChannel.id, title: 'General', createdAt: at } }
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    const path = url.pathname
    const read = { path, method: request.method(), listTab: url.searchParams.get('listTab'),
      keys: null, ids: null, bytes: null }
    reads.push(read)
    const json = (data, meta) => {
      Object.assign(read, { keys: Object.keys(data ?? {}), ids: Array.isArray(data) ? data.map(({ id }) => id) : null,
        bytes: Buffer.byteLength(JSON.stringify(data)) })
      return route.fulfill({ json: { data, ...(meta ? { meta } : {}) } })
    }
    if (path === '/api/agents/directory') return json([builtIn, assistant])
    if (path === '/api/agents') {
      const tab = url.searchParams.get('listTab')
      return json(tab === 'built-in' ? [builtIn] : tab === 'mine' ? [assistant] : [],
        { hasMore: false, nextCursor: null, prevCursor: null })
    }
    if (path === '/api/personal-assistant' || path === '/api/personal-assistant/bootstrap') return json(paState)
    if (path === '/api/agents/models') return json([model])
    if (path === '/api/settings/scoped' && request.method() === 'GET') {
      assert.equal(url.searchParams.get('scope'), 'user')
      assert.equal(url.searchParams.get('keys'), 'agentAvatar.style')
      return json({ settings: [{ key: 'agentAvatar.style', value: null,
        setAtScope: null, lockedAtScope: null, canEdit: true, lockedHere: false }] })
    }
    if (path === '/api/inference/model-tiers') return json({ enabled: false, tiers: [] })
    if (path === '/api/integrations/products/deep-crm/agent-tools') return json({ teams: [], viewerCanGrant: false })
    if (path === `/api/threads/${channels[0].defaultThreadId}/messages`) return json([{
      id: uid(60_005), threadId: channels[0].defaultThreadId, role: 'assistant', agentId: builtIn.id,
      userId: null, content: 'Designer public conversation answer', createdAt: at, reactions: [], rootMessageId: null,
    }], { hasMore: false, nextCursor: null, prevCursor: null })
    for (const agent of [builtIn, assistant]) {
      if (path === `/api/agents/${agent.id}`) return json(fullConfiguration(agent))
      if (path === `/api/agents/${agent.id}/model-funding`) return json({ current: null,
        sharedDefault: model, version: null, canRevoke: false, options: [model] })
      if (path === `/api/agents/${agent.id}/availability`) return json({ availability: 'unknown',
        reason: 'unconfigured', revision: 0, serverTime: at, validUntil: at })
      if (path === `/api/agents/${agent.id}/mailbox`) return json(null)
    }
    return route.fallback()
  })
  return { ...base, reads, paState, builtIn, assistant,
    publishStatus: () => {
      if (!socket) throw new Error('The real activity socket has not attached')
      socket.send(JSON.stringify({ type: 'event', event: 'agent.status', ts: at, data: {
        agentId: builtIn.id, status: 'executing', since: at, currentRunId: uid(60_006),
        currentToolName: 'Private operational canary', currentToolStartedAt: at,
      } }))
    },
    evidence: { ...base.evidence, surface: 'existing built-in list/configuration and channel drawer',
      systemIds: [builtIn.id, assistant.id], operationalFields, configurationFields,
      proofLimit: 'Controlled browser transport; internal voice instructions and real privacy predicates use the PG gate.' } }
}
