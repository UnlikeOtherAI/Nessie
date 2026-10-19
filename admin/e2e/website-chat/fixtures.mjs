// The website chat routes of the Clients API, answered from one scenario at
// a time, over the Clients fixture that answers everything else. The email
// channel the base fixture holds stays in the list beside the website chat,
// so the Channels page reads as a team with two channels.
import { createCommsFixtures } from '../comms/fixtures.mjs'

export const NOW = '2026-10-16T10:30:00.000Z'
const minutesAgo = (minutes) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString()

export const webIds = {
  endpoint: '77777777-7777-4777-8777-777777777771',
  support: '77777777-7777-4777-8777-777777777772',
  fin: '77777777-7777-4777-8777-777777777773',
  helpCentre: '77777777-7777-4777-8777-777777777774',
  pricing: '77777777-7777-4777-8777-777777777775',
  internal: '77777777-7777-4777-8777-777777777776',
}

const KEY = 'wc_7Qk2mN9vL4xR8sT1wY6zB3cD'
/** The signed-in manager, who made the widget, and a colleague who has since left the team. */
const ALEX = { userId: '66666666-6666-4666-8666-666666666666', name: 'Alex Example' }
const BRAM = { userId: '66666666-6666-4666-8666-666666666667', name: 'Bram Nowak' }
const SCRIPT_URL = 'https://api.nessie.works/api/widget/v1/chat.js'

const defaults = () => ({
  appearance: {
    position: 'bottom-right', offset: 24, shape: 'circle', size: 'medium', icon: { kind: 'mark', name: 'chat' },
    accent: '#0266fa', theme: 'auto', label: 'Chat with us', title: 'Chat with us',
    welcome: 'Hi! Ask us anything. A person or our assistant will answer right here.',
    poweredBy: true, language: 'auto',
  },
  intake: { name: 'optional', email: 'optional', consent: { required: false,
    text: 'I agree to the terms and the privacy policy.', url: null } },
  limits: { allowedDomains: [], autoRepliesPerDay: 200, autoRepliesPaused: false },
  answerSources: [],
  seen: { lastSeenAt: null, lastOrigin: null, refused: null },
  autoRepliesToday: 0,
  crmIdentity: ALEX,
  crmIdentityProblem: null,
})

/**
 * The states the page is pictured in. `first` is a widget just created;
 * `live` is one a team has been running for a while; the rest are `live`
 * with one thing to notice.
 */
export const SCENARIOS = {
  first: () => ({ ...defaults(), label: 'Website', agents: [] }),
  live: () => ({
    ...defaults(),
    supportMade: true,
    label: 'nessie.works',
    appearance: { ...defaults().appearance, accent: '#0b172a', shape: 'pill', label: 'Ask us anything',
      title: 'Nessie support', welcome: 'Hi! Ask about plans, self-hosting or anything in the docs. ' +
        'Our assistant answers right away and a person steps in when needed.' },
    intake: { name: 'optional', email: 'required', consent: { required: true,
      text: 'I agree to the terms and the privacy policy.', url: 'https://nessie.works/terms' } },
    limits: { allowedDomains: ['nessie.works', 'www.nessie.works', '*.nessie.works'], autoRepliesPerDay: 200,
      autoRepliesPaused: false },
    answerSources: [{ spaceId: webIds.helpCentre, name: 'Help centre' }, { spaceId: webIds.pricing, name: 'Pricing' }],
    seen: { lastSeenAt: minutesAgo(2), lastOrigin: 'https://nessie.works', refused: null },
    autoRepliesToday: 12,
    agents: [{ agentId: webIds.support, name: 'Support', visibility: 'team', mode: 'auto', authorized: true,
      questionChannelId: null, questionChannels: [], questionToolPolicy: 'enabled' }],
  }),
  refused: () => ({
    ...SCENARIOS.live(),
    seen: { lastSeenAt: minutesAgo(2), lastOrigin: 'https://nessie.works',
      refused: { origin: 'https://shop.nessie.io', at: minutesAgo(5) } },
  }),
  paused: () => {
    const live = SCENARIOS.live()
    return { ...live, limits: { ...live.limits, autoRepliesPaused: true }, autoRepliesToday: 200 }
  },
  nofolders: () => ({ ...SCENARIOS.live(), answerSources: [] }),
  // Visitors are added to Records as Bram, who left the team yesterday; the capture stopped and said so.
  crm: () => ({
    ...SCENARIOS.live(),
    crmIdentity: BRAM,
    crmIdentityProblem: { reason: 'identity_lost', since: minutesAgo(26 * 60) },
  }),
  removed: () => ({ ...SCENARIOS.live(), removed: true }),
}

const json = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status,
})

const refuse = (route, { code, status, details }) => route.fulfill({
  body: JSON.stringify({ error: { code, message: code, ...(details ? { details } : {}) } }),
  contentType: 'application/json', headers: { 'x-e2e-provoked': '1' }, status,
})

/** The base fixture's answer to a request, captured instead of sent. */
const capture = async (fixture, request) => {
  let captured = null
  await fixture.respond({ fulfill: (options) => { captured = options } }, request)
  return captured ? JSON.parse(captured.body) : null
}

export const createWebsiteChatFixtures = (scenarioName = 'first') => {
  const base = createCommsFixtures()
  let scenario = SCENARIOS[scenarioName]()
  let revision = 3
  const calls = []
  const folders = () => [
    { spaceId: webIds.helpCentre, name: 'Help centre', visibility: 'team' },
    { spaceId: webIds.pricing, name: 'Pricing', visibility: 'team' },
    { spaceId: webIds.internal, name: 'Engineering notes', visibility: 'team' },
  ]
  const endpoint = () => ({
    id: webIds.endpoint, label: scenario.label, provider: 'web', teamId: '88888888-8888-4888-8888-888888888888',
    address: scenario.limits.allowedDomains[0] ?? '', mailboxConnectionId: null,
    status: scenario.removed ? 'disconnected' : 'active', canRead: true, canReply: !scenario.removed, canSync: false,
    canManage: true, historyComplete: true, historyTruncated: false,
    // The server stamps activation when it first sees the code load on an allowed website.
    activatedAt: scenario.seen.lastSeenAt,
    health: 'healthy', syncHealthCode: 'healthy', lastSyncAttemptAt: NOW, lastSyncedAt: NOW,
    repliesEnabled: !scenario.removed, canDisconnect: false, canManageAgents: !scenario.removed, connection: null,
    roomChannelId: scenario.agents.length > 0 ? '77777777-7777-4777-8777-777777777779' : null, commentsAllowed: false,
  })
  const widget = () => ({
    endpointId: webIds.endpoint, label: scenario.label, teamName: 'Support',
    supportAgent: scenario.supportMade ? { agentId: webIds.support, name: 'Support' } : null,
    crmIdentity: scenario.crmIdentity, crmIdentityProblem: scenario.crmIdentityProblem,
    key: KEY, scriptUrl: SCRIPT_URL,
    appearance: scenario.appearance, intake: scenario.intake, limits: scenario.limits,
    answerSources: scenario.answerSources, seen: scenario.seen, autoRepliesToday: scenario.autoRepliesToday,
    revision,
  })
  const candidates = () => [
    { agentId: webIds.support, name: 'Support', visibility: 'team' },
    { agentId: webIds.fin, name: 'Fin', visibility: 'team' },
  ].filter((candidate) => !scenario.agents.some((agent) => agent.agentId === candidate.agentId))

  const respond = async (route, request) => {
    const url = new URL(request.url())
    const { pathname } = url
    const method = request.method()
    const body = request.postData()
    if (pathname.startsWith('/api/comms/')) calls.push({ method, pathname, body })

    if (pathname === '/api/comms/endpoints' && method === 'GET') {
      const answer = await capture(base, request)
      return json(route, { ...answer.data, endpoints: [endpoint(), ...answer.data.endpoints] })
    }
    if (pathname === '/api/comms/website-chat' && method === 'POST') {
      const input = JSON.parse(body)
      scenario = { ...SCENARIOS.first(), label: input.label,
        limits: { ...defaults().limits, allowedDomains: input.domain ? [input.domain] : [] } }
      return json(route, { endpointId: webIds.endpoint })
    }
    const widgetPath = pathname.match(/^\/api\/comms\/website-chat\/([^/]+)(?:\/(.+))?$/)
    if (widgetPath) {
      if (widgetPath[1] !== webIds.endpoint) return refuse(route, { code: 'NOT_FOUND', status: 404 })
      const rest = widgetPath[2]
      if (!rest && method === 'GET') return json(route, widget())
      if (!rest && method === 'PATCH') {
        const patch = JSON.parse(body)
        if (patch.revision !== revision) {
          return refuse(route, { code: 'REVISION_STALE', status: 409, details: { widget: widget() } })
        }
        revision += 1
        for (const section of ['appearance', 'intake', 'limits']) {
          if (patch[section]) scenario[section] = { ...scenario[section], ...patch[section] }
        }
        if (patch.label) scenario.label = patch.label
        if (patch.answerSources) {
          scenario.answerSources = patch.answerSources.map(({ spaceId }) => {
            const space = folders().find((item) => item.spaceId === spaceId)
            return { spaceId, name: space ? space.name : spaceId }
          })
        }
        return json(route, widget())
      }
      if (!rest && method === 'DELETE') {
        scenario = { ...scenario, removed: true }
        return json(route, { removed: true })
      }
      if (rest === 'key' && method === 'POST') {
        revision += 1
        return json(route, { key: 'wc_newKey0000000000000000', scriptUrl: SCRIPT_URL, revision })
      }
      if (rest === 'folder-candidates' && method === 'GET') return json(route, { spaces: folders() })
      if (rest === 'crm-identity' && method === 'POST') {
        revision += 1
        scenario = { ...scenario, crmIdentity: ALEX, crmIdentityProblem: null }
        return json(route, widget())
      }
      if (rest === 'support' && method === 'POST') {
        scenario.supportMade = true
        scenario.agents = [...scenario.agents.filter((agent) => agent.agentId !== webIds.support), {
          agentId: webIds.support, name: 'Support', visibility: 'team', mode: 'auto', authorized: true,
          questionChannelId: null, questionChannels: [], questionToolPolicy: 'enabled',
        }]
        return json(route, { agentId: webIds.support, name: 'Support', mode: 'auto' })
      }
      return refuse(route, { code: 'NOT_FOUND', status: 404 })
    }
    const agentsPath = pathname.match(new RegExp(`^/api/comms/endpoints/${webIds.endpoint}/(agents|agent-candidates)(?:/([^/]+))?$`))
    if (agentsPath) {
      const [, kind, agentId] = agentsPath
      if (kind === 'agent-candidates' && method === 'GET') return json(route, { agents: candidates() })
      if (kind === 'agents' && !agentId && method === 'GET') {
        return json(route, { agents: scenario.agents, roomChannelId: endpoint().roomChannelId })
      }
      if (kind === 'agents' && agentId && method === 'PUT') {
        const { mode } = JSON.parse(body)
        const name = agentId === webIds.support ? 'Support' : 'Fin'
        scenario.agents = [...scenario.agents.filter((agent) => agent.agentId !== agentId), {
          agentId, name, visibility: 'team', mode, authorized: true,
          questionChannelId: null, questionChannels: [], questionToolPolicy: 'enabled',
        }]
        return json(route, { agentId, mode })
      }
      if (kind === 'agents' && agentId && method === 'DELETE') {
        scenario.agents = scenario.agents.filter((agent) => agent.agentId !== agentId)
        return json(route, { removed: true })
      }
    }
    if (pathname === '/api/comms/newsletter/forms' && method === 'GET') {
      return json(route, { forms: [] })
    }
    if (pathname === '/api/comms/contact-forms' && method === 'GET') {
      return json(route, { forms: [] })
    }
    if (pathname === '/api/comms/translation/settings' && method === 'GET') {
      return json(route, {
        teamId: '88888888-8888-4888-8888-888888888888',
        enabled: false,
        provider: null,
        model: null,
        revision: 1,
        canManage: true,
        availableModels: [],
      })
    }
    return base.respond(route, request)
  }

  return {
    base, calls, respond,
    /** Every JSON body the admin sent to a path, oldest first. */
    posted: (method, pathEnd) => calls
      .filter((call) => call.method === method && call.pathname.endsWith(pathEnd))
      .map((call) => (call.body ? JSON.parse(call.body) : null)),
    use: (name) => { scenario = SCENARIOS[name](); revision += 10 },
    scenario: () => scenario,
  }
}
