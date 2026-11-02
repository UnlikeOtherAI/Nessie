import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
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
const open = async (browser, width, mode = 'new', locale = 'en-GB') => {
  const state = { mailbox: mode === 'new' || mode === 'unusable' ? null : { ...mailbox,
    enabled: mode !== 'disabled', canManage: mode !== 'reader' }, messages: [ { ...normal }, { ...spam }, { ...sent } ],
    requests: [], writes: [], fail: mode === 'failure', loading: mode === 'loading', trusted: [] }
  if (mode === 'pages') state.messages = Array.from({ length: 26 }, (_, index) => ({ ...normal,
    id: `99999999-9999-4999-8999-${String(index).padStart(12, '0')}`,
    conversationId: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`, subject: `Workshop ${index + 1}`,
  }))
  if (mode === 'pa') state.mailbox.address = 'jane.smith.2.pa@design.acme.nessie.works'
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
  await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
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
    state.requests.push({ method, path, filter: params.get('filter'), limit: params.get('limit') })
    const respond = (data) => route.fulfill({ json: { data } })
    if (path.startsWith('/api/auth/')) return errorResponse(route, 401)
    if (path === '/api/agents') return respond([agent])
    if (path === `${prefix}/options`) {
      if (state.loading) return
      if (state.fail) return errorResponse(route)
      return respond({ available: mode !== 'unavailable', canManage: mode !== 'reader',
        proposedAddress: mode === 'unusable'
          ? params.get('localPart') && !params.get('localPart').includes('!') ? `${params.get('localPart')}@design.acme.nessie.works` : null : address })
    }
    if (path === prefix && method === 'GET' && mode === 'privacy') return errorResponse(route, 403)
    if (path === prefix && method === 'GET') return state.mailbox ? respond(state.mailbox) : errorResponse(route, 404)
    if (path === prefix && ['POST', 'PATCH'].includes(method) && state.rejectNext) {
      state.rejectNext = false
      return errorResponse(route)
    }
    if (path === prefix && method === 'POST') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, body })
      state.mailbox = { ...mailbox, address: body.localPart ? `${body.localPart}@design.acme.nessie.works` : address }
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
      const offset = Number(params.get('cursor') || '0')
      const limit = Number(params.get('limit') || '25')
      const rows = messages.slice(offset, offset + limit)
      return route.fulfill({ json: { data: rows.map((message) => ({ id: message.conversationId,
        threadId: message.conversationId, subject: message.subject, participants: [message.fromName],
        lastMessageAt: stamp, messageCount: 1, snippet: message.snippet, awaitingApproval: false, hasBounce: false })),
      meta: { total: messages.length, hasMore: offset + limit < messages.length,
        nextCursor: offset + limit < messages.length ? String(offset + limit) : null,
        prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : null } } })
    }
    const detail = path.match(/\/conversations\/([^/]+)\/messages$/)
    if (detail) return respond(state.messages.filter((message) => message.conversationId === detail[1]
      && (params.get('filter') === 'spam' ? message.folder === 'spam' : message.folder !== 'spam')))
    const action = path.match(/\/messages\/([^/]+)\/(spam|restore)$/)
    if (action) {
      if (state.rejectAction) {
        state.rejectAction = false
        return errorResponse(route)
      }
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
  // A fresh dev server transforms the whole admin graph on its first page.
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  active = { context, errors, page, state, unexpected }
  return active
}
// A switch saves when it is pressed and says so through its own state.
const toggle = async (page, control, value) => {
  await control.click()
  await control.and(page.locator(`[aria-checked="${value}"]`)).waitFor()
}
const emailSwitch = (page, name = 'Email address') => page.getByRole('switch', { name, exact: true })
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
    const hasEmail = emailSwitch(page)
    const canSend = emailSwitch(page, 'Can write emails for you to send')
    await hasEmail.waitFor()
    assert.equal(await hasEmail.isChecked(), false)
    assert.equal(await canSend.isEnabled(), false)
    assert.equal(await canSend.isChecked(), false)
    await page.getByText('You press Send on each one.', { exact: true }).waitFor()
    // One field: the proposed name, the team's domain, and whether it is free.
    const name = page.getByRole('textbox', { name: 'Name before the @', exact: true })
    assert.equal(await name.inputValue(), 'research')
    await page.getByText('@design.acme.nessie.works', { exact: true }).waitFor()
    await page.getByRole('status').filter({ hasText: /^Available$/ }).waitFor()
    await screenshot(page, `access-first-${width}`)
    await name.fill('jane')
    await page.getByRole('status').filter({ hasText: /^Taken$/ }).waitFor()
    assert.equal(await hasEmail.isEnabled(), false, 'a taken name cannot be switched on')
    await screenshot(page, `access-taken-${width}`)
    await name.fill('research')
    await page.getByRole('status').filter({ hasText: /^Available$/ }).waitFor()
    await toggle(page, hasEmail, true)
    await page.getByRole('link', { name: 'Open inbox' }).waitFor()
    assert.deepEqual(state.writes, [{ method: 'POST', body: {} }])
    assert.equal(await canSend.isChecked(), false)
    state.rejectNext = true
    await canSend.click()
    await page.getByText('Could not update email settings.').waitFor()
    assert.equal(await canSend.isChecked(), false)
    await screenshot(page, `access-save-failure-${width}`)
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
    await page.getByText('Research’s inbox', { exact: true }).first().waitFor()
    await screenshot(page, `inbox-disabled-${width}`)
    await page.getByRole('radio', { name: 'Spam', exact: true }).click()
    await page.getByRole('button', { name: 'Restore to Inbox', exact: true }).waitFor()
    await page.getByText(/Restore to Inbox: future mail from this sender skips Spam/).waitFor()
    await page.getByText('offers@example.org', { exact: true }).waitFor()
    await screenshot(page, `spam-${width}`)
    await page.reload()
    state.rejectAction = true
    await page.getByRole('button', { name: 'Restore to Inbox', exact: true }).click()
    await page.getByText('Could not change this message.').waitFor()
    assert.deepEqual(state.trusted, [])
    await page.getByRole('button', { name: 'Restore to Inbox', exact: true }).click()
    await page.getByRole('status').filter({ hasText: /Future mail from this sender skips Spam/ }).waitFor()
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
    for (const mode of ['reader', 'pa', 'disabled', 'unavailable', 'unusable', 'failure', 'loading', 'empty', 'privacy', 'pages']) {
      const run = await open(browser, width, mode)
      await run.page.goto(['empty', 'privacy', 'pages'].includes(mode) ? mailUrl : accessUrl)
      if (mode === 'loading') await run.page.getByText('Loading email…').first().waitFor()
      else if (mode === 'failure') {
        await run.page.getByText('Could not load email settings.').waitFor()
        await screenshot(run.page, `access-${mode}-${width}`)
        run.state.fail = false
        await run.page.getByRole('button', { name: 'Retry' }).click()
        await emailSwitch(run.page).waitFor()
      } else if (mode === 'privacy') {
        await run.page.getByText('Could not load this mailbox.').waitFor()
        assert.equal(await run.page.getByRole('option').count(), 0)
        assert.equal(await run.page.getByText(address, { exact: true }).count(), 0)
      } else if (mode === 'pages') {
        await run.page.getByRole('button', { name: 'Next page' }).waitFor()
        assert.equal(await run.page.getByRole('listbox').getByRole('option').count(), 25)
        assert.ok((await run.page.getByRole('listbox').boundingBox()).height >= 80, 'paging leaves a readable row')
        await run.page.getByRole('button', { name: 'Next page' }).click()
        await run.page.getByRole('option', { name: /Workshop 26/ }).waitFor()
        assert.equal(await run.page.getByRole('listbox').getByRole('option').count(), 1)
        await run.page.reload()
        await run.page.getByRole('option', { name: /Workshop 26/ }).waitFor()
        await run.page.getByRole('button', { name: 'Previous page' }).click()
        await run.page.getByRole('option', { name: /Workshop 25/ }).waitFor()
        const pageSize = run.page.getByLabel('Items per page', { exact: true })
        await pageSize.selectOption('100')
        await run.page.getByRole('option', { name: /Workshop 26/ }).waitFor()
        assert.equal(await run.page.getByRole('listbox').getByRole('option').count(), 26)
        assert.equal(run.state.requests.filter((row) => row.path === `${prefix}/conversations`).at(-1).limit, '100')
        await run.page.reload()
        await pageSize.waitFor()
        assert.equal(await pageSize.inputValue(), '100')
        await run.page.goto(accessUrl)
        await run.page.getByRole('link', { name: 'Open inbox' }).click()
        await pageSize.waitFor()
        assert.equal(await pageSize.inputValue(), '100', 'a fresh visit restores mailbox sizing')
        const agentsList = `${ADMIN_URL}/e2e/index-consistency/index.html?surface=agents`
        await run.page.goto(agentsList)
        await pageSize.waitFor()
        assert.equal(await pageSize.inputValue(), '25', 'Agents does not inherit mailbox sizing')
        await pageSize.selectOption('50')
        await run.page.goto(mailUrl)
        await pageSize.waitFor()
        assert.equal(await pageSize.inputValue(), '100', 'Agents sizing does not replace mailbox sizing')
        await run.page.goto(agentsList)
        await pageSize.waitFor()
        assert.equal(await pageSize.inputValue(), '50', 'the other list retains its independent choice')
        await run.page.goto(mailUrl)
        await pageSize.waitFor()
        assert.equal(await pageSize.inputValue(), '100')
        await screenshot(run.page, `mailbox-size-100-${width}`)
      } else if (mode === 'empty') await run.page.getByText('No conversations yet.').waitFor()
      else await emailSwitch(run.page).waitFor()
      if (mode === 'reader') {
        assert.equal(await emailSwitch(run.page).isEnabled(), false)
        await run.page.getByRole('link', { name: 'Open inbox' }).click()
        await run.page.getByRole('option', { name: /Workshop dates/ }).waitFor()
        assert.equal(await run.page.getByRole('button', { name: 'Mark as Spam' }).count(), 0)
      }
      if (mode === 'pa') {
        await run.page.getByText('jane.smith.2.pa@design.acme.nessie.works', { exact: true }).waitFor()
        assert.equal(await emailSwitch(run.page).isEnabled(), true)
      }
      if (mode === 'unusable') {
        // A name with no usable address starts the field empty; the check answers as it is typed.
        const name = run.page.getByRole('textbox', { name: 'Name before the @', exact: true })
        assert.equal(await name.inputValue(), '')
        assert.equal(await emailSwitch(run.page).isEnabled(), false)
        await name.fill('bad!')
        await run.page.getByRole('status').filter({ hasText: 'Use letters, numbers, dots or hyphens.' }).waitFor()
        assert.equal(await emailSwitch(run.page).isEnabled(), false)
        await name.fill('team-support')
        await run.page.getByRole('status').filter({ hasText: /^Available$/ }).waitFor()
        await run.page.getByText('@design.acme.nessie.works', { exact: true }).waitFor()
        await toggle(run.page, emailSwitch(run.page), true)
        await run.page.getByRole('link', { name: 'Open inbox' }).waitFor()
        assert.deepEqual(run.state.writes[0].body, { localPart: 'team-support' })
      }
      await screenshot(run.page, `access-${mode}-${width}`)
      assert.deepEqual(run.errors, [])
      assert.deepEqual(run.unexpected, [])
      await run.context.close()
    }
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const translations = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/agents.json`), 'utf8'))
    const run = await open(browser, 390, 'pa', locale)
    await run.page.goto(accessUrl)
    await emailSwitch(run.page, translations.email.address).waitFor()
    await emailSwitch(run.page, translations.email.canSend).waitFor()
    await screenshot(run.page, `access-pa-${locale}-390`)
    await run.page.getByRole('link', { name: translations.email.openMailbox }).click()
    await run.page.getByRole('radio', { name: translations.mailbox.spam, exact: true }).click()
    await run.page.getByRole('button', { name: translations.mailbox.restore, exact: true }).waitFor()
    await screenshot(run.page, `spam-${locale}-390`)
    assert.deepEqual(run.errors, [])
    assert.deepEqual(run.unexpected, [])
    await run.context.close()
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
