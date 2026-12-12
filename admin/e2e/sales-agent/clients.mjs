// The sales agent's Clients screens over the Clients fixture: a Facebook
// channel's Agents section (roles, the channel's instructions, the hire
// doorway and the return from a hire), Dana's conversation with everything a
// customer run records under her messages, the bell's customer-run alerts,
// and a website chat's "Who answers" step. Each walk asserts what a picture
// cannot show — what was saved, what a press posted — and photographs the rest.
import { assert } from '../comms/meta-harness.mjs'
import { metaIds } from '../comms/meta-fixtures.mjs'
import { createWebsiteChatFixtures, webIds } from '../website-chat/fixtures.mjs'
import { ALERTS, conversationRecords, json, junoNote, recruits, salesIds } from './fixtures.mjs'

const FACEBOOK = `/comms/accounts/${metaIds.facebook}`
const DANA = `/comms/conversations/${metaIds.dana}`
const WEBSITE = `/comms/accounts/${webIds.endpoint}`
const healthy = {
  status: 'active', repliesEnabled: true, canReply: true, canManageAgents: true, canDisconnect: true,
  syncHealthCode: 'healthy', health: 'healthy',
  connection: { status: 'active', lastVerifiedAt: '2026-09-28T10:25:00.000Z' },
}
const INSTRUCTIONS = 'Answer in the customer’s language, briefly and warmly. When someone asks about a signed '
  + 'copy, say how many are left and offer to hold one until Saturday. Never promise a delivery date.'
const agent = (agentId, name, mode, instructions = null) => ({
  agentId, name, visibility: 'team', mode, authorized: true, instructions,
  questionChannelId: null, questionToolPolicy: 'default', questionChannels: [],
})
const juno = (mode, instructions) => agent(metaIds.juno, 'Juno', mode, instructions)
const mira = agent(metaIds.mira, 'Mira', 'read')
const otto = agent(metaIds.otto, 'Otto', 'on_request')

/**
 * The sales routes, answered before the Clients fixture: the shelf, a channel
 * agent's role and instructions (kept, and slowed while `saveDelay` is set so
 * "Saving…" can be seen), the conversation's records and its approvals, and
 * the bell. Everything else falls through to the fixture.
 */
export const installSalesRoutes = async (h, state) => {
  await h.page.route('**/api/**', async (route, request) => {
    const { pathname } = new URL(request.url())
    const method = request.method()
    if (pathname === '/api/v1/agents/recruits' && method === 'GET') return json(route, recruits(state.recruit))
    const put = pathname.match(new RegExp(`^/api/v1/comms/endpoints/${metaIds.facebook}/agents/([^/]+)$`))
    if (put && method === 'PUT') {
      const body = JSON.parse(request.postData())
      state.puts.push(body)
      if (state.saveDelay) await new Promise((resolve) => setTimeout(resolve, state.saveDelay))
      h.fixture.meta.setAgents(state.agents = state.agents.map((row) => row.agentId === put[1]
        ? { ...row, mode: body.mode,
          ...(body.instructions !== undefined ? { instructions: body.instructions || null } : {}) }
        : row))
      return json(route, { agentId: put[1], mode: body.mode })
    }
    if (pathname === `/api/v1/comms/endpoints/${metaIds.facebook}/agents` && method === 'GET') {
      return json(route, { agents: state.agents, roomChannelId: metaIds.room })
    }
    if (pathname === `/api/v1/comms/conversations/${metaIds.dana}/records` && method === 'GET') {
      return json(route, state.records)
    }
    const resolve = pathname.match(/^\/api\/v1\/workflows\/approvals\/([^/]+)\/resolve$/)
    if (resolve && method === 'POST') {
      const { resolution } = JSON.parse(request.postData())
      state.resolved.push({ id: resolve[1], resolution })
      const decided = (record) => record.approvalId === resolve[1]
      state.records = { ...state.records, records: state.records.records.map((record) => decided(record)
        ? { ...record, status: resolution === 'approved' ? 'applied' : 'declined', approvalId: null,
          failureReason: resolution === 'approved' ? null : 'cancelled', settledAt: '2026-09-28T10:31:00.000Z' }
        : record) }
      return json(route, { id: resolve[1], status: resolution })
    }
    if (pathname === '/api/v1/messaging/alerts' && method === 'GET') return json(route, state.alerts)
    if (pathname === '/api/v1/messaging/alerts/summary' && method === 'GET') {
      return json(route, { assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 },
        unreadCount: state.alerts.length })
    }
    return route.fallback()
  })
}

export const salesState = () => ({
  recruit: 'hire', agents: [], puts: [], saveDelay: 0, resolved: [], alerts: [],
  records: conversationRecords(),
})

const region = (page) => page.locator('section[aria-labelledby="comms-channel-agents"]')
const instructionsBox = (page) => page.locator('[data-testid="channel-agent-instructions"] textarea')

/** Screen 3: the Agents section of a Facebook channel. */
export const walkChannelAgents = async (h, state) => {
  const { page } = h
  const english = h.locale === 'en-GB'
  h.fixture.meta.setEndpoint(metaIds.facebook, healthy)
  h.fixture.meta.setCandidates([])
  const open = async (path = FACEBOOK) => {
    h.fixture.meta.setAgents(state.agents)
    await h.goto(path)
    // Every state has a role select: an agent's, or the picker's.
    await region(page).locator('select').first().waitFor()
    await region(page).scrollIntoViewIfNeeded()
  }

  // Each role, with the replying agent's instructions box under it.
  state.agents = [juno('auto', english ? null : INSTRUCTIONS), mira, otto]
  await open()
  await instructionsBox(page).waitFor()
  assert(await instructionsBox(page).count() === 1, 'only the agent a customer wakes has an instructions box')
  await h.shot('channel-agents', english ? 'roles-instructions-empty' : 'roles-instructions-filled',
    { scrollTo: region(page) })
  if (english) {
    state.saveDelay = 2_500
    await instructionsBox(page).fill(INSTRUCTIONS)
    await region(page).getByText('Saving…').waitFor({ timeout: 10_000 })
    await h.shot('channel-agents', 'instructions-saving', { scrollTo: region(page) })
    await region(page).getByText(/Saved/).waitFor({ timeout: 15_000 })
    assert(state.puts.at(-1)?.instructions === INSTRUCTIONS && state.puts.at(-1)?.mode === 'auto',
      `the instructions were saved with the agent's role: ${JSON.stringify(state.puts.at(-1))}`)
    await h.shot('channel-agents', 'instructions-filled', { scrollTo: region(page) })
    state.saveDelay = 0
    const long = `${'Keep every reply short. '.repeat(170)}`.slice(0, 4_000)
    await instructionsBox(page).fill(long)
    await instructionsBox(page).press('End')
    await instructionsBox(page).pressSequentially('more')
    assert((await instructionsBox(page).inputValue()).length === 4_000, 'the box stops at 4,000 characters')
    await region(page).getByText(/Saved/).waitFor({ timeout: 15_000 })
    await h.shot('channel-agents', 'instructions-limit', { scrollTo: region(page) })
    // A drafting agent reads the same instructions; a reader and a helper get no box.
    state.agents = [juno('draft', INSTRUCTIONS), mira, otto]
    await open()
    assert(await instructionsBox(page).inputValue() === INSTRUCTIONS, 'saved instructions come back on the page')
    await h.shot('channel-agents', 'roles-drafts', { scrollTo: region(page) })
  }

  // Nobody drafts or replies: the picker carries the doorway to the Sales Director.
  state.agents = [mira, otto]
  h.fixture.meta.setCandidates([{ agentId: metaIds.juno, name: 'Juno', visibility: 'team' }])
  await open()
  const doorway = region(page).getByTestId('recruit-doorway')
  await doorway.waitFor()
  assert((await doorway.getAttribute('href')).endsWith(`/admin/agent-store?forChannel=${metaIds.facebook}`),
    `the doorway carries the channel: ${await doorway.getAttribute('href')}`)
  await h.shot('channel-agents', 'no-responder-doorway', { scrollTo: region(page) })
  if (!english) return
  h.fixture.meta.setCandidates([])
  await open()
  await region(page).getByTestId('recruit-doorway').waitFor()
  await h.shot('channel-agents', 'no-candidates-doorway', { scrollTo: region(page) })

  // Back from the hire: the new agent waits in the picker for its role.
  h.fixture.meta.setCandidates([{ agentId: salesIds.salesDirector, name: 'Sales Director', visibility: 'team' }])
  state.recruit = 'hired'
  await open(`${FACEBOOK}?hired=${salesIds.salesDirector}`)
  await region(page).getByTestId('recruit-hired-on-channel').waitFor()
  assert(await region(page).getByRole('combobox', { name: 'Choose an agent' }).inputValue() === salesIds.salesDirector,
    'the hired agent is chosen in the picker')
  assert(await region(page).getByTestId('recruit-doorway').count() === 0, 'a hired recruit is not offered again')
  await h.shot('channel-agents', 'after-hire', { scrollTo: region(page) })
  state.recruit = 'hire'
}

/** Screen 7: what a customer run recorded under Dana's messages, for someone who can decide and someone who cannot. */
export const walkConversationRecords = async (h, state) => {
  const { page } = h
  const english = h.locale === 'en-GB'
  h.fixture.meta.addMessage(metaIds.dana, junoNote)
  h.fixture.meta.setAutomation(metaIds.dana, 'on')
  const photograph = async (who) => {
    await h.goto(DANA)
    await page.getByRole('heading', { name: 'Dana Whitfield' }).waitFor()
    await page.locator('[data-record-status="awaiting_approval"]').first().waitFor()
    for (const [name, selector] of [
      ['outcome-note-hot-lead', '[data-record-kind="notify"]'],
      ['flagged', '[data-record-flagged="true"]'],
      ['approved-cancelled', '[data-record-status="declined"]'],
      ['expired-failed', '[data-record-status="failed"]'],
      ['pending', '[data-record-status="scheduled"]'],
    ]) {
      const target = page.locator(selector).first()
      await target.waitFor()
      await target.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await h.shot('conversation-records', `${who}-${name}`)
    }
  }
  state.records = conversationRecords({ canDecide: true })
  await photograph('can-decide')
  const pending = page.locator('[data-record-status="awaiting_approval"]')
  assert(await pending.count() === 2, 'the stage change and the next step both wait')
  assert(await pending.getByRole('button').count() === 4, 'each waiting entry offers Approve and Cancel')
  if (english) {
    await pending.filter({ hasText: 'Reserved' }).getByText('proposes moving Dana Whitfield from “Enquiry” to “Reserved”')
      .waitFor()
    await pending.filter({ hasText: 'Hold a signed copy' }).getByText('assigned to Maya Lindqvist', { exact: false })
      .waitFor()
    await pending.filter({ hasText: 'Reserved' }).getByRole('button', { name: 'Approve' }).click()
    await page.getByText('Moved Dana Whitfield to “Reserved”').waitFor()
    assert(state.resolved.at(-1)?.id === salesIds.approvalStage && state.resolved.at(-1)?.resolution === 'approved',
      `Approve resolved the stage card: ${JSON.stringify(state.resolved)}`)
    await page.locator('[data-record-status="scheduled"]').first().evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await h.shot('conversation-records', 'can-decide-after-approve')
  }
  state.records = conversationRecords({ canDecide: false })
  await photograph('cannot-decide')
  assert(await page.locator('[data-record-status="awaiting_approval"]').getByRole('button').count() === 0,
    'someone who does not answer the channel gets no buttons')
  if (english) await page.getByText('Waiting for a person who answers this channel').first().waitFor()
}

/** Screen 8: the bell's rows for each customer-run alert. */
export const walkAlerts = async (h, state) => {
  const { page } = h
  state.alerts = ALERTS
  await h.goto('/alerts')
  await page.getByText('Juno marked Dana Whitfield as a hot lead').waitFor()
  for (const line of [
    'Juno flagged a complaint from Zoë Müller',
    'A message from Łukasz did not read as an ordinary customer message',
    'Marta Nowak: today’s message checks on this channel are used up',
  ]) await page.getByText(line, { exact: false }).first().waitFor()
  await h.shot('alerts', 'page')
  const bell = page.locator('button[title="Alerts"]').first()
  // A phone reaches the same rows on the Alerts page; its bell sits under the page.
  if (h.viewport === 'desktop' && await bell.isVisible().catch(() => false)) {
    await bell.click()
    await page.getByRole('dialog').or(page.locator('[role="menu"]')).getByText('hot lead', { exact: false }).first()
      .waitFor()
    await h.shot('alerts', 'bell')
    await page.keyboard.press('Escape')
  }
}

/** Screen 4: a website chat's "Who answers" step, over the website chat's own fixture. */
export const walkWebsiteChat = async (h) => {
  const { page } = h
  const fixture = createWebsiteChatFixtures('first')
  const puts = []
  await page.route('**/api/**', async (route, request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/v1/agents/recruits') return json(route, recruits())
    const put = pathname.match(new RegExp(`^/api/v1/comms/endpoints/${webIds.endpoint}/agents/([^/]+)$`))
    if (put && request.method() === 'PUT') {
      const body = JSON.parse(request.postData())
      puts.push(body)
      const row = fixture.scenario().agents.find((candidate) => candidate.agentId === put[1])
      if (row) Object.assign(row, { mode: body.mode, ...(body.instructions !== undefined
        ? { instructions: body.instructions || null } : {}) })
      return json(route, { agentId: put[1], mode: body.mode })
    }
    return fixture.respond(route, request)
  })
  const step = page.getByTestId('website-chat-answers')
  const status = page.getByTestId('website-chat-status')

  // First time: nobody answers, so the pill says so and step 3 offers Support and the Sales Director.
  await h.goto(WEBSITE)
  await step.getByTestId('website-chat-support-offer').waitFor()
  await step.getByTestId('recruit-doorway').waitFor()
  if (h.locale === 'en-GB') await status.getByText('No agent answers visitors yet (step 3)').waitFor()
  await h.shot('website-chat', 'no-agent-first', { scrollTo: status })
  await h.shot('website-chat', 'who-answers-support-offer', { scrollTo: step })

  // Live with Support replying: its instructions box sits under it.
  fixture.use('live')
  fixture.scenario().agents[0].instructions = 'Answer from the Help centre only. Offer a call for orders over ten books.'
  await h.goto(WEBSITE)
  await step.locator('[data-testid="channel-agent-instructions"] textarea').waitFor()
  await h.shot('website-chat', 'who-answers-instructions', { scrollTo: step })
  await step.locator('[data-testid="channel-agent-instructions"] textarea').fill('Answer from the Help centre only.')
  await step.locator('[data-testid="channel-agent-instructions"] textarea').blur()
  await step.getByText(/Saved/).waitFor()
  assert(puts.at(-1)?.instructions === 'Answer from the Help centre only.' && puts.at(-1)?.mode === 'auto',
    `the website chat saved the instructions with the role: ${JSON.stringify(puts.at(-1))}`)

  // Live, but its agent was removed: the pill names the step that fixes it.
  fixture.scenario().agents = []
  await h.goto(WEBSITE)
  await step.getByTestId('recruit-doorway').waitFor()
  if (h.locale === 'en-GB') {
    await status.getByText('Live on nessie.works · no agent answers visitors (step 3)').waitFor()
  }
  await h.shot('website-chat', 'no-agent-live', { scrollTo: status })
}
