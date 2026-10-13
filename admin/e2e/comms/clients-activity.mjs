import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-activity')
const assert = (value, message) => { if (!value) throw new Error(message) }
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms')
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, width, height)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const roomId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbab'
    const canManageAgents = width === 1280
    let agentReads = 0
    const threadId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbac'
    const message = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbad', threadId, role: 'assistant',
      content: 'The agent kept the customer reply ready for review in Inbox.', createdAt: '2026-10-13T10:00:00Z' }
    let selectedTeam = fixture.ids.team
    const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
    await context.route('**/api/auth/me', async (route) => fixture.respond({
      fulfill: async (options) => {
        const body = JSON.parse(options.body)
        body.data.context.teamId = selectedTeam
        return route.fulfill({ ...options, body: JSON.stringify(body) })
      },
    }, route.request()))
    await context.route(`**/api/comms/endpoints/${fixture.ids.endpoint}/agents`,
      (route) => { agentReads += 1; return json(route, { agents: [], roomChannelId: roomId }) })
    await context.route(`**/api/comms/endpoints/${fixture.ids.endpoint}/agent-candidates`,
      (route) => json(route, { agents: [] }))
    await context.route('**/api/comms/endpoints', async (route) => fixture.respond({
      fulfill: async (options) => {
        const body = JSON.parse(options.body)
        body.data.endpoints = body.data.endpoints.map((endpoint) => endpoint.id === fixture.ids.endpoint
          ? { ...endpoint, canManageAgents, roomChannelId: roomId,
            status: canManageAgents ? 'active' : 'disconnected' } : endpoint)
        return route.fulfill({ ...options, body: JSON.stringify(body) })
      },
    }, route.request()))
    await context.route(`**/api/comms/endpoints/${fixture.ids.endpoint}/activity*`, (route) => json(route, {
      label: 'Support', threadId, agentId: null,
      channel: { ...fixture.shell.channel, id: roomId, defaultThreadId: threadId, label: 'Support · agent activity',
        projectId: null, projectName: null, scope: 'clients', clientsEndpointId: fixture.ids.endpoint,
        systemChannelType: 'client_channel', viewerCanPost: false, viewerCanManage: false, viewerCanManageAgents: false },
    }))
    await context.route(`**/api/channels/${roomId}/call`, (route) => json(route, null))
    await context.route(`**/api/threads/${threadId}/**`, (route) => {
      const url = new URL(route.request().url())
      const part = url.pathname.slice(`/api/threads/${threadId}/`.length)
      if (part === 'messages') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
        data: url.searchParams.has('rootMessageId') ? [] : [message],
        meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 1 },
      }) })
      if (part === `messages/${message.id}`) return json(route, { message, viewerFollowing: false })
      if (part === 'thinking') return json(route, { runs: [] })
      if (part === 'document-streams') return json(route, [])
      if (part === 'reminders') return json(route, { reminders: [], nextCursor: null })
      if (part === 'stream') return route.fulfill({ body: '', contentType: 'text/event-stream' })
      if (part === 'read') return json(route, {})
      return route.fulfill({ status: 404, body: '{}' })
    })
    try {
      await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
      const accounts = menu.getByRole('button', { name: 'Accounts', exact: true })
      const lifecycle = menu.getByRole('button', { name: 'Lifecycle', exact: true }).first()
      await accounts.waitFor()
      await accounts.click()
      await lifecycle.click()
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert(await accounts.getAttribute('aria-expanded') === 'false', 'Accounts reload lost choice')
      assert(await lifecycle.getAttribute('aria-expanded') === 'false', 'Lifecycle reload lost independent choice')
      selectedTeam = fixture.ids.otherTeam
      await page.reload({ waitUntil: 'domcontentloaded' })
      await accounts.waitFor()
      assert(await accounts.getAttribute('aria-expanded') === 'true', 'A different team inherited Accounts preference')
      assert(await lifecycle.getAttribute('aria-expanded') === 'true', 'A different team inherited Lifecycle preference')
      selectedTeam = fixture.ids.team
      await page.reload({ waitUntil: 'domcontentloaded' })
      await accounts.waitFor()
      assert(await accounts.getAttribute('aria-expanded') === 'false', 'Returning team lost its own Accounts preference')
      await accounts.click()
      await lifecycle.click()
      await menu.getByRole('link', { name: /Support.*New conversations needing attention: 2/ }).waitFor()
      await page.screenshot({ path: join(shots, `clients-accounts-news-${width}.png`), fullPage: true })
      await page.goto(`${adminUrl}/comms/accounts/${fixture.ids.endpoint}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('link', { name: 'Open agent activity', exact: true }).waitFor()
      if (!canManageAgents) {
        await page.getByRole('heading', { name: 'Agent activity', exact: true }).waitFor()
        assert(!(await page.locator('body').innerText()).includes('agents.activity'),
          'The activity doorway shows an untranslated heading')
        assert(agentReads === 0, 'An activity reader queried the manager-only agent roster')
        assert(await page.getByRole('link', { name: 'Create an agent', exact: true }).count() === 0,
          'An activity reader sees agent management controls')
      }
      await page.screenshot({ path: join(shots, `clients-account-activity-doorway-${width}.png`), fullPage: true })
      await page.getByRole('link', { name: 'Open agent activity', exact: true }).click()
      await page.waitForURL(`**/comms/accounts/${fixture.ids.endpoint}/activity`)
      await page.getByRole('heading', { name: 'Agent activity', exact: true }).waitFor()
      await page.getByText(message.content, { exact: true }).waitFor()
      assert(await page.getByRole('textbox').count() === 0, 'Activity unexpectedly has a chat composer')
      assert(await page.getByRole('button', { name: /Join.*channel/i }).count() === 0, 'Activity asks to join a channel')
      assert(await page.getByRole('button', { name: /Add.*favorites/i }).count() === 0, 'Activity can become a channel favorite')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText(message.content, { exact: true }).waitFor()
      await page.screenshot({ path: join(shots, `clients-owned-activity-${width}.png`), fullPage: true })
      await page.goto(`${adminUrl}/comms/accounts/${fixture.ids.endpoint}/activity/threads/${threadId}/replies/${message.id}`,
        { waitUntil: 'domcontentloaded' })
      await page.getByText(message.content, { exact: true }).last().waitFor()
      assert(new URL(page.url()).pathname.startsWith('/comms/accounts/'), 'Reply detail left Clients')
      assert(await page.getByRole('textbox').count() === 0, 'Reply detail unexpectedly has a chat composer')
      await page.screenshot({ path: join(shots, `clients-owned-replies-${width}.png`), fullPage: true })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Activity clips horizontally')
      assert(errors.length === 0, `Activity browser errors: ${errors.join('; ')}`)
    } catch (error) {
      await page.screenshot({ path: join(shots, `clients-activity-failed-${width}.png`), fullPage: true })
      process.stderr.write(`Activity failed at ${width}px on ${page.url()}: ${errors.join('; ')}\n`)
      process.stderr.write(`${(await page.locator('body').innerText()).slice(0, 4_000)}\n`)
      throw error
    } finally { await context.close() }
  }
  process.stdout.write(`Clients activity and scoped folds passed. Screenshots: ${shots}\n`)
} finally { await browser.close(); await admin.stop() }
