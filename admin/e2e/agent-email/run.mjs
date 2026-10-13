import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

process.env.NESSIE_AGENT_EMAIL_E2E_FIXTURE = '1'
const agentId = '77777777-7777-4777-8777-777777777777'
const prefix = `/api/agents/${agentId}/mailbox`
const address = 'research@design.acme.nessie.works'
const stamp = '2026-10-13T12:00:00.000Z'
const agent = { id: agentId, name: 'Research', role: 'Research enquiries', status: 'idle',
  visibility: 'team', todosEnabled: false, lastActivityAt: stamp, createdAt: stamp, updatedAt: stamp, channelIds: [] }
const mailbox = { id: '88888888-8888-4888-8888-888888888888', agentId, address,
  domain: 'design.acme.nessie.works', channelId: '66666666-6666-4666-8666-666666666666',
  enabled: true, canSend: false, canManage: true, status: 'active', statusReason: null,
  sendPolicy: 'approval', displayName: 'Research', createdAt: stamp }
const normal = { id: '99999999-9999-4999-8999-999999999991', conversationId: '11111111-1111-4111-8111-111111111111',
  direction: 'inbound', fromAddress: 'jane@example.org', fromName: 'Jane', toAddresses: [address], ccAddresses: [],
  subject: 'Workshop dates', textBody: 'The workshop is confirmed for Thursday. We have booked the blue room.',
  htmlBody: null, snippet: 'The workshop is confirmed for Thursday.', classification: 'normal', folder: 'inbox',
  spamExpiresAt: null, deliveryState: null, occurredAt: stamp, attachments: [] }
const spam = { ...normal, id: '99999999-9999-4999-8999-999999999992',
  conversationId: '22222222-2222-4222-8222-222222222222', fromAddress: 'offers@example.org', fromName: 'Offers',
  subject: 'Unexpected offer', textBody: 'An unexpected offer to review.', snippet: 'An unexpected offer to review.',
  folder: 'spam', spamExpiresAt: '2026-10-20T12:00:00.000Z' }
const sent = { ...normal, id: '99999999-9999-4999-8999-999999999993',
  conversationId: '33333333-3333-4333-8333-333333333333', direction: 'outbound', fromAddress: address,
  fromName: 'Research', toAddresses: ['jane@example.org'], subject: 'Approved plan', textBody: 'Here is the approved plan.',
  snippet: 'Here is the approved plan.', deliveryState: 'sent' }
const output = process.env.AGENT_EMAIL_SCREENSHOT_DIR || resolve(REPO_ROOT, 'e2e/screenshots/agent-email')
const errorResponse = (route, status = 500) => route.fulfill({ status,
  json: { error: { code: status === 404 ? 'NOT_FOUND' : 'UNAVAILABLE', message: 'fixture unavailable' } } })
let active
const open = async (browser, width, mode = 'new') => {
  const state = { mailbox: mode === 'new' || mode === 'unusable' ? null : { ...mailbox,
    enabled: mode !== 'disabled', canManage: mode !== 'reader' }, messages: [ { ...normal }, { ...spam }, { ...sent } ],
    requests: [], writes: [], fail: mode === 'failure', loading: mode === 'loading', trusted: [] }
  if (mode === 'pa') state.mailbox.address = 'jane.smith.2.pa@design.acme.nessie.works'
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
  await context.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
  const unexpected = []
  await context.route('**/admin/agents/**', async (route) => {
    if (route.request().isNavigationRequest()) return route.fulfill({
      contentType: 'text/html', body: await fetch(`${ADMIN_URL}/e2e/agent-email/index.html`).then((r) => r.text()),
    })
    return route.continue()
  })
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const params = new URL(route.request().url()).searchParams
    const method = route.request().method()
    state.requests.push({ method, path, filter: params.get('filter') })
    const respond = (data) => route.fulfill({ json: { data } })
    if (path.startsWith('/api/auth/')) return errorResponse(route, 401)
    if (path === '/api/agents') return respond([agent])
    if (path === `${prefix}/options`) {
      if (state.loading) return
      if (state.fail) return errorResponse(route)
      return respond({ available: mode !== 'unavailable', canManage: mode !== 'reader',
        proposedAddress: mode === 'unusable' ? null : address })
    }
    if (path === prefix && method === 'GET') return state.mailbox ? respond(state.mailbox) : errorResponse(route, 404)
    if (path === prefix && method === 'POST') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, body })
      state.mailbox = { ...mailbox }
      return respond(state.mailbox)
    }
    if (path === prefix && method === 'PATCH') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, body })
      Object.assign(state.mailbox, body)
      if (body.enabled === false) state.mailbox.canSend = false
      return respond(state.mailbox)
    }
    if (path === `${prefix}/conversations`) {
      const filter = params.get('filter')
      const messages = mode === 'empty' ? [] : state.messages.filter((message) => filter === 'spam'
        ? message.folder === 'spam' : message.folder !== 'spam' && (filter !== 'sent' || message.direction === 'outbound'))
      return route.fulfill({ json: { data: messages.map((message) => ({ id: message.conversationId,
        threadId: message.conversationId, subject: message.subject, participants: [message.fromName],
        lastMessageAt: stamp, messageCount: 1, snippet: message.snippet, awaitingApproval: false, hasBounce: false })),
      meta: { total: messages.length, hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    const detail = path.match(/\/conversations\/([^/]+)\/messages$/)
    if (detail) return respond(state.messages.filter((message) => message.conversationId === detail[1]
      && (params.get('filter') === 'spam' ? message.folder === 'spam' : message.folder !== 'spam')))
    const action = path.match(/\/messages\/([^/]+)\/(spam|restore)$/)
    if (action) {
      state.writes.push({ method, action: action[2], messageId: action[1] })
      const message = state.messages.find((row) => row.id === action[1])
      message.folder = action[2] === 'restore' ? 'inbox' : 'spam'
      message.spamExpiresAt = action[2] === 'restore' ? null : '2026-10-20T12:00:00.000Z'
      if (action[2] === 'restore') state.trusted.push(message.fromAddress)
      return respond({ messageId: message.id, folder: message.folder })
    }
    if (path === `${prefix}/search`) return respond({ results: params.get('q') === 'blue room'
      ? state.messages.filter((message) => message.folder !== 'spam' && message.id === normal.id).map((message) => ({
        messageId: message.id, conversationId: message.conversationId, subject: message.subject,
        snippet: 'We have booked the blue room.', occurredAt: stamp, score: 1,
      })) : [] })
    unexpected.push(`${method} ${path}`)
    return errorResponse(route)
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  active = { context, errors, page, state, unexpected }
  return active
}
const toggle = async (page, input, value) => {
  await input.click()
  await page.waitForFunction(({ id, checked }) => document.getElementById(id)?.checked === checked,
    { id: await input.getAttribute('id'), checked: value })
}
const settle = (page) => page.waitForLoadState('networkidle')
const screenshot = async (page, name) => {
  await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no horizontal page overflow')
}
const accessUrl = `${ADMIN_URL}/admin/agents/${agentId}?tab=access`
const mailUrl = `${ADMIN_URL}/admin/agents/${agentId}/mailbox`
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await fetch(ADMIN_URL).then((r) => r.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const owner = await open(browser, width)
    const { page, state } = owner
    await page.goto(accessUrl)
    const hasEmail = page.getByRole('checkbox', { name: 'This agent has an email', exact: true })
    const canSend = page.getByRole('checkbox', { name: 'Can send emails', exact: true })
    await hasEmail.waitFor()
    assert.equal(await hasEmail.isChecked(), false)
    assert.equal(await canSend.isEnabled(), false)
    assert.equal(await canSend.isChecked(), false)
    await page.getByText(`Proposed address: ${address}`).waitFor()
    await screenshot(page, `access-first-${width}`)
    await toggle(page, hasEmail, true)
    await page.getByRole('link', { name: 'Open inbox' }).waitFor()
    assert.deepEqual(state.writes, [{ method: 'POST', body: {} }])
    assert.equal(await canSend.isChecked(), false)
    await toggle(page, canSend, true)
    await settle(page)
    assert.deepEqual(state.writes[1], { method: 'PATCH', body: { canSend: true } })
    await page.reload()
    await canSend.waitFor()
    assert.equal(await canSend.isChecked(), true)
    await toggle(page, canSend, false)
    await settle(page)
    assert.equal(await hasEmail.isChecked(), true)
    await toggle(page, hasEmail, false)
    await page.getByText(/Email is off/).waitFor()
    assert.equal(await canSend.isEnabled(), false)
    await screenshot(page, `access-disabled-${width}`)
    await page.getByRole('link', { name: 'Open inbox' }).click()
    await page.getByRole('option', { name: /Workshop dates/ }).waitFor()
    await screenshot(page, `inbox-disabled-${width}`)
    await page.getByRole('radio', { name: 'Spam', exact: true }).click()
    await page.getByRole('button', { name: 'Restore to inbox', exact: true }).waitFor()
    await page.getByText(/seven days/).waitFor()
    await screenshot(page, `spam-${width}`)
    await page.reload()
    await page.getByRole('button', { name: 'Restore to inbox', exact: true }).click()
    await page.getByRole('status').filter({ hasText: /no reply was sent/ }).waitFor()
    assert.deepEqual(state.trusted, ['offers@example.org'])
    await page.getByRole('radio', { name: 'Inbox', exact: true }).click()
    await page.getByRole('option', { name: /Unexpected offer/ }).waitFor()
    await page.getByRole('searchbox', { name: 'Search mail' }).fill('blue room')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('option', { name: /blue room/ }).waitFor()
    await page.getByRole('option', { name: /blue room/ }).click()
    assert.ok(page.url().includes(`message=${normal.id}`))
    await page.getByText(normal.textBody).waitFor()
    await screenshot(page, `search-${width}`)
    await page.reload()
    await page.getByRole('option', { name: /blue room/ }).waitFor()
    await page.getByRole('button', { name: 'Mark as Spam' }).click()
    await page.getByText('No matching mail.').waitFor()
    await page.getByRole('radio', { name: 'Sent', exact: true }).click()
    await page.getByRole('option', { name: /Approved plan/ }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Mark as Spam' }).count(), 0)
    assert.deepEqual(owner.errors, [])
    assert.deepEqual(owner.unexpected, [])
    await owner.context.close()
    for (const mode of ['reader', 'pa', 'disabled', 'unavailable', 'unusable', 'failure', 'loading', 'empty']) {
      const run = await open(browser, width, mode)
      await run.page.goto(mode === 'empty' ? mailUrl : accessUrl)
      if (mode === 'loading') await run.page.getByText('Loading email…').first().waitFor()
      else if (mode === 'failure') {
        await run.page.getByText('Could not load email settings.').waitFor()
        await screenshot(run.page, `access-${mode}-${width}`)
        run.state.fail = false
        await run.page.getByRole('button', { name: 'Retry' }).click()
        await run.page.getByRole('checkbox', { name: 'This agent has an email' }).waitFor()
      } else if (mode === 'empty') await run.page.getByText('No conversations yet.').waitFor()
      else await run.page.getByRole('checkbox', { name: 'This agent has an email' }).waitFor()
      if (mode === 'reader') {
        assert.equal(await run.page.getByRole('checkbox', { name: 'This agent has an email' }).isEnabled(), false)
        await run.page.getByRole('link', { name: 'Open inbox' }).click()
        await run.page.getByRole('option', { name: /Workshop dates/ }).waitFor()
        assert.equal(await run.page.getByRole('button', { name: 'Mark as Spam' }).count(), 0)
      }
      if (mode === 'pa') {
        await run.page.getByText('jane.smith.2.pa@design.acme.nessie.works', { exact: true }).waitFor()
        assert.equal(await run.page.getByRole('checkbox', { name: 'This agent has an email' }).isEnabled(), true)
      }
      if (mode === 'unusable') {
        await run.page.getByLabel('Choose an address label').fill('team-support')
        await toggle(run.page, run.page.getByRole('checkbox', { name: 'This agent has an email' }), true)
        await run.page.getByRole('link', { name: 'Open inbox' }).waitFor()
        assert.deepEqual(run.state.writes[0].body, { localPart: 'team-support' })
      }
      await screenshot(run.page, `access-${mode}-${width}`)
      assert.deepEqual(run.errors, [])
      assert.deepEqual(run.unexpected, [])
      await run.context.close()
    }
  }
  console.log(`Agent email journey passed; screenshots: ${output}`)
} catch (error) {
  console.error(active?.errors, active?.unexpected, active?.state.requests.slice(-12))
  console.error(await active?.page.locator('body').innerText())
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
