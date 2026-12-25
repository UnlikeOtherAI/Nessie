import assert from 'node:assert/strict'
import { opensInSettings } from './settings.mjs'

const reply = (route, data) => route.fulfill({ json: { data } })
const date = '2026-12-19T12:00:00Z'

export async function checkLinkedSettings({ page, base, fixtures, visible, notice, tap }) {
  const id = fixtures.page.id
  const visit = async (path, item) => {
    await page.goto(base + '/admin/' + path)
    await visible(item)
  }
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  const writes = []
  const status = { id, label: 'Sketching', emoji: '🎨', rules: [], schedules: [], isActive: false, activeNow: false,
    clearAfterMinutes: null, agentEnabled: false, agentInstructions: null, manualExpiresAt: null,
    userId: fixtures.agent.ownerUserId, createdAt: date, updatedAt: date }
  await page.route('**/api/v1/identity/statuses**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method())
    return reply(route, [{ ...status, organizationId: fixtures.organizationId }])
  })
  await visit('personal/status', id)
  await tap('new')
  await notice('label')
  await tap('cancel')
  await closed()
  await tap(id)
  await visible('clear')
  await tap('name')
  await notice('save')
  await tap('cancel')
  await closed()
  await tap('delete')
  await notice('warning')
  await tap('cancel')
  await closed()
  assert.deepEqual(writes, [])

  fixtures.access.operator = false
  fixtures.supervision.admin = false
  const protectedReads = []
  await page.route('**/api/v1/identity/organizations/current', route => reply(route, {
    id, name: 'Studio', role: 'member', administration: { status: 'denied' },
  }))
  await page.route('**/api/v1/identity/teams**', route => reply(route, [fixtures.teamId, id].map(key => ({
    id: key, name: key === id ? 'Other team' : 'Studio', projectId: fixtures.agent.id, callProvider: 'jitsi',
    memberCount: 2, externallyManaged: true, createdAt: date,
    callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
  }))))
  const programs = '**/api/v1/integrations/mcp/agent-access/'
  await page.route(programs + 'credentials', route => reply(route, { credentials: [] }))
  for (const path of [programs + 'org-credentials', '**/api/v1/workflows/audit-log/**',
    '**/api/v1/agents/agent-store/review**']) {
    await page.route(path, route => {
      protectedReads.push(new URL(route.request().url()).pathname)
      return reply(route, {})
    })
  }
  await visit('teams', fixtures.teamId)
  assert.ok(!await page.evaluate(() => JSON.stringify(window.probe.screen).includes('Other team')))
  await visit('enterprise', 'access')
  await visit('overview', 'access')
  await visit('security/audit/' + id, 'access')
  await visit('security/programs/' + id, 'access')
  await visit('personal/security/programs/' + id, 'missing')
  await visit('advanced/super-users', 'denied')
  await visit('advanced/agent-store-review', 'denied')
  await visit('advanced/agent-store-review/' + id, 'denied')
  for (const address of ['status', 'status/' + id, 'security/programs/' + id]) {
    await opensInSettings({ page, base }, address)
  }
  assert.deepEqual(protectedReads, [])
}

export async function checkLinkedAgents({ page, base, fixtures, visible, tap, notice }) {
  const { agent, page: document } = fixtures
  const id = document.id
  const site = { id, agentId: agent.id, publicId: id, name: 'Gallery guide',
    frontendOrigin: 'https://gallery.example.test', instructions: 'Help visitors find artwork.',
    conversationEnabled: true, state: 'draft', createdAt: date }
  const sites = '/api/v1/comms/site-agents'
  const writes = []
  let outside = false
  await page.route('**' + sites + '**', route => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') writes.push(path)
    if (path === sites) return reply(route, [site])
    if (path === sites + '/' + id) return reply(route, { ...site, teamId: outside ? id : fixtures.teamId })
    return reply(route, null)
  })
  await page.goto(base + '/admin/site-agents')
  await visible(id)
  await tap('new')
  await visible('frontendOrigin')
  await tap('cancel')
  await tap(id)
  await visible('agent')
  await tap('delete')
  await notice('remove')
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(writes, [])
  outside = true
  await page.goto(base + '/admin/site-agents/' + id)
  await visible('missing')
  assert.ok(!await page.evaluate(() => JSON.stringify(window.probe.screen).includes('Gallery guide')))

  const exchange = { id: 'mailbox:' + id, title: 'Paper size', lastActivityAt: date, threadId: id,
    participants: [{ id: agent.id, name: agent.name }], lastMessagePreview: 'A4', channel: { id, label: 'Design' } }
  const history = '/agents/' + agent.id + '/communications'
  await page.route('**/api/v1/agents/' + agent.id + '/conversations**', route => reply(route, []))
  await page.route('**/api/v1' + history + '?*', route => reply(route, { items: [exchange] }))
  await page.route('**/api/v1' + history + '/*', route => reply(route, { ...exchange,
    messages: [{ id: 'reply', agentId: agent.id, threadId: id, createdAt: date, content: 'A4' }] }))
  await page.goto(base + '/admin' + history)
  await visible('keywords')
  await tap(exchange.id)
  await visible('reply')
  assert.equal(await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'reply').value), 'A4')

  const listings = '**/api/v1/agents/agent-store/listings'
  await page.route(listings + '**', route => reply(route, { listings: [], categories: [] }))
  await page.route(listings + '/retired-guide', route => route.fulfill({
    status: 404, json: { error: { code: 'AGENT_STORE_LISTING_NOT_FOUND', message: 'Removed' } },
  }))
  await page.goto(base + '/admin/agent-store')
  await visible('audience')
  await visible('publish')
  await page.goto(base + '/admin/agent-store/retired-guide')
  await visible('missing')
}
