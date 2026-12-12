// Real Clients and billing screens; synthetic HTTP boundaries, no charge or physical SMS.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { organisationOverview, organisationAddons } from '../billing-organisation/fixtures.mjs'

const output = process.env.BILLING_E2E_ARTIFACTS_DIR
if (!output) throw new Error('Set BILLING_E2E_ARTIFACTS_DIR outside the worktree')
await mkdir(output, { recursive: true })
const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const selectedLocales = process.env.SMS_RECOVERY_LOCALES?.split(',') ?? locales
assert.ok(selectedLocales.every(locale => locales.includes(locale)), 'select supported evaluation languages')
const report = []
let server, browser, page

const createCase = async (locale, canManage, width) => {
  const base = createCommsFixtures()
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale, hasTouch: width === 390 })
  await context.addInitScript((language) => {
    localStorage.setItem('nessie.admin.token', 'synthetic-sms-credit-recovery')
    localStorage.setItem('nessie.language', language)
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  }, locale)
  const copy = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/billing.json`), 'utf8'))
  const comms = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/comms.json`), 'utf8'))
  const source = async (name) => JSON.parse(await readFile(resolve(
    REPO_ROOT, `admin/e2e/billing-recovery/fixtures/cs/${name}.json`,
  ), 'utf8'))
  const credits = await source(canManage ? 'credits-manager' : 'credits-member')
  const statement = await source('statement')
  const subject = { product: 'nessie', organisation_id: base.ids.mailbox, team_id: base.ids.team, user_id: base.ids.user }
  const state = { accepted: false, capabilityError: false, creditsError: false,
    requests: [], sent: [], saved: [], delivered: true, mixedProviders: false, financialReads: [], retiredReads: [] }
  const path = `/comms/conversations/${base.ids.conversation}`
  await context.route('**/api/**', async (route) => {
    const req = route.request(), url = new URL(req.url())
    const json = (data) => route.fulfill({ json: { data } })
    const refused = (status, code) => route.fulfill({ status, json: { error: { code, message: 'Private diagnostic' } } })
    if (url.pathname === '/api/v1/billing-platform/billing/capability') return state.capabilityError ? refused(503, 'UNAVAILABLE')
      : json({ canManageBilling: canManage, canReadTeamUsage: false, canReadStatement: canManage, scope: {
        organisationId: base.ids.mailbox, teamId: base.ids.team, tokenVersion: 1, userId: base.ids.user,
      } })
    if (url.pathname === '/api/v1/billing-platform/billing/credits/funding-request') {
      state.requests.push({ body: req.postDataJSON(), locale: url.searchParams.get('locale') })
      return json({ delivered: state.delivered })
    }
    if (['/api/v1/billing-platform/billing/credits', '/api/v1/billing-platform/billing/statement'].includes(url.pathname)) {
      state.retiredReads.push(url.pathname)
      return refused(410, 'RETIRED_FIXTURE')
    }
    if (url.pathname.startsWith('/api/v1/billing-platform/billing/')) {
      state.financialReads.push(url.pathname)
      if (!canManage) return refused(403, 'BILLING_MANAGER_REQUIRED')
    }
    if (url.pathname === '/api/v1/billing-platform/billing/overview') {
      assert.equal(url.searchParams.get('locale'), locale)
      return state.creditsError ? refused(503, 'UNAVAILABLE') : json(organisationOverview({ credits, statement, subject, locale }))
    }
    if (url.pathname === '/api/v1/billing-platform/billing/recurring-addons') return json(organisationAddons(subject,
      credits.collection.stripe_mode === 'live' ? 'live' : 'sandbox', 'sms-visible-options').recurring_addons)
    if (url.pathname === '/api/v1/billing-platform/billing/region') return json({ region: 'US', currency: 'USD', can_set: false,
      suggested_region: null, suggested_currency: null, suggested_from: null })
    if (url.pathname.startsWith('/api/v1/billing-platform/billing/')) return refused(503, 'TEST_ONLY')
    if (url.pathname === '/api/v1/comms/outreach/batches' && req.method() === 'GET') {
      return json({ rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } })
    }
    if (url.pathname === '/api/v1/comms/sms/conversations') return refused(402, 'BILLING_SMS_INSUFFICIENT_CREDITS')
    if (url.pathname === `/api${path}/replies` && req.method() === 'POST') {
      const body = req.postDataJSON()
      state.sent.push(body)
      const saved = { id: randomUUID(), streamId: base.ids.stream, body: body.body, kind: 'outbound',
        occurredAt: new Date().toISOString(), authorLabel: 'Alex Example', authorUserId: base.ids.user,
        authorKind: 'person', attachments: [], deletedByCustomer: false, replyDisposition: null,
        deliveryState: state.accepted ? 'sent' : 'failed',
        deliveryErrorCode: state.accepted ? null : 'BILLING_SMS_INSUFFICIENT_CREDITS' }
      state.saved.push(saved)
      return state.accepted ? json({ messageId: saved.id, deliveryState: 'sent' })
        : refused(402, 'BILLING_SMS_INSUFFICIENT_CREDITS')
    }
    if (url.pathname === `/api${path}` || url.pathname === '/api/v1/comms/endpoints') {
      let answer
      await base.respond({ fulfill: (value) => { answer = value } }, req)
      const payload = JSON.parse(answer.body)
      if (payload.data.conversation) {
        payload.data.conversation.provider = 'sms'
        payload.data.conversation.streams[0].provider = 'sms'
        payload.data.conversation.streams[0].customerAddress = '+447700900321'
        payload.data.conversation.streams[0].replyLimit = null
        payload.data.messages = [...payload.data.messages.filter(row => row.kind === 'inbound').slice(-1), ...state.saved]
        if (state.mixedProviders) {
          const email = { ...payload.data.conversation.streams[0],
            id: '99999999-9999-4999-8999-999999999993', provider: 'email' }
          payload.data.conversation.streams.unshift(email)
          payload.data.messages.splice(1, 0, { ...state.saved[0], id: '99999999-9999-4999-8999-999999999994',
            streamId: email.id, body: 'Earlier email', deliveryState: 'sent', deliveryErrorCode: null,
            occurredAt: new Date(Date.parse(state.saved[0].occurredAt) - 1000).toISOString() })
        }
        delete payload.data.nextMessagesCursor
      } else {
        payload.data.endpoints[0].provider = 'sms'
        payload.data.endpoints[0].address = '+447700900123'
      }
      return route.fulfill({ ...answer, body: JSON.stringify(payload) })
    }
    return base.respond(route, req)
  })
  page = await context.newPage()
  page.setDefaultTimeout(25_000)
  page.setDefaultNavigationTimeout(120_000)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  return { context, page, copy, comms, state, path, errors, ids: base.ids }
}

try {
  await assertFreshServersAvailable()
  server = await startAdmin()
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const locale of selectedLocales) for (const canManage of [true, false]) for (const width of [390, 1280]) {
    const h = await createCase(locale, canManage, width)
    const text = `Saved reply ${locale}`
    await h.page.goto(ADMIN_URL + h.path)
    const editor = h.page.getByRole('textbox', { name: h.comms.reader.reply, exact: true })
    await editor.fill(text)
    await h.page.getByRole('button', { name: h.comms.composer.send, exact: true }).click()
    await h.page.getByTestId('billing-recovery').getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
    await h.page.waitForFunction(() => !document.querySelector('.comms-compose-send')?.disabled)
    assert.equal(await editor.inputValue(), text)
    await h.page.reload()
    const recovery = h.page.getByTestId('billing-recovery')
    await recovery.getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
    assert.equal(await editor.inputValue(), text, 'the saved reply survives a rejected send and reload')
    assert.equal(h.state.sent.length, 1, 'reopening never resends a failed message')
    if (canManage) {
      const link = recovery.getByRole('link', { name: h.copy.recovery.addCredits, exact: true })
      assert.equal(await link.getAttribute('href'), '/admin/billing')
      await link.click()
      await h.page.getByRole('button', { name: h.copy.credits.buyCredits, exact: true }).click()
      await h.page.getByRole('dialog').getByRole('radio').first().waitFor()
      await h.page.keyboard.press('Escape')
      await h.page.getByRole('link', { name: h.copy.recovery.back, exact: true }).click()
      await editor.waitFor()
      assert.equal(await editor.inputValue(), text, 'billing return preserves the exact reply')
      assert.equal(h.state.sent.length, 1, 'billing return never sends automatically')
    } else {
      // The sentence and one button: no link to a credits page the member cannot act on.
      assert.equal(await recovery.getByRole('link').count(), 0)
      const request = recovery.getByRole('button', { name: h.copy.credits.askForCredits, exact: true })
      // Undelivered keeps the button, so it can be asked again; delivered, the button becomes the sentence.
      h.state.delivered = false
      await request.click()
      await recovery.getByText(h.copy.credits.fundingRequestNotDelivered, { exact: true }).waitFor()
      h.state.delivered = true
      await request.click()
      await recovery.getByText(h.copy.credits.fundingRequestDelivered, { exact: true }).waitFor()
      assert.equal(await request.count(), 0, 'Asked: the button is gone')
      assert.deepEqual(h.state.requests, [{ body: {}, locale }, { body: {}, locale }])
      assert.deepEqual(h.state.financialReads, [], 'a member Ask never loads any financial projection')
      assert.equal(h.state.sent.length, 1, 'requesting funds does not retry SMS')
    }
    await recovery.getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
    await recovery.scrollIntoViewIfNeeded()
    await h.page.evaluate(() => document.fonts.ready)
    assert.ok(await recovery.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'recovery fits its real width')
    assert.ok(await h.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await h.page.screenshot({ path: resolve(output, `sms-${locale}-${canManage ? 'manager' : 'member'}-${width}.png`),
      fullPage: true, animations: 'disabled' })
    h.state.saved[0].deliveryErrorCode = 'PREPAID_UNAVAILABLE'
    await h.page.reload()
    await recovery.getByText(h.copy.recovery.smsBillingNotSent, { exact: true }).waitFor()
    assert.equal(await recovery.getByRole('link', { name: h.copy.recovery.contactSupport, exact: true })
      .getAttribute('href'), 'mailto:support@nessie.works')
    assert.equal(await recovery.getByRole('link', { name: h.copy.recovery.addCredits, exact: true }).count(), 0)
    assert.equal(await recovery.getByTestId('billing-funding-request').count(), 0)
    await recovery.scrollIntoViewIfNeeded()
    assert.ok(await recovery.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await h.page.screenshot({ path: resolve(output,
      `sms-unconfirmed-${locale}-${canManage ? 'manager' : 'member'}-${width}.png`), animations: 'disabled' })
    h.state.saved[0].deliveryErrorCode = 'BILLING_SMS_INSUFFICIENT_CREDITS'
    await h.page.reload()
    await recovery.getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
    h.state.accepted = true
    await h.page.getByRole('button', { name: h.comms.composer.send, exact: true }).click()
    await h.page.getByText(h.comms.reader.replySent, { exact: true }).waitFor()
    assert.equal(h.state.sent.length, 2)
    assert.notEqual(h.state.sent[0].idempotencyKey, h.state.sent[1].idempotencyKey,
      'a definite pre-dispatch refusal allows a deliberate new send')
    assert.equal(h.state.sent[1].body, text)
    assert.deepEqual(h.errors, [])
    assert.deepEqual(h.state.retiredReads, [])
    report.push({ locale, role: canManage ? 'manager' : 'member', width, passed: true })
    await h.context.close()
  }
  const h = await createCase('en-GB', false, 390)
  await h.page.goto(ADMIN_URL + h.path)
  await h.page.getByRole('textbox', { name: h.comms.reader.reply, exact: true }).fill('Keep this reply')
  await h.page.getByRole('button', { name: h.comms.composer.send, exact: true }).click()
  await h.page.getByTestId('billing-recovery').getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
  h.state.capabilityError = true
  await h.page.reload()
  const recovery = h.page.getByTestId('billing-recovery')
  await recovery.getByText(h.copy.recovery.unavailable, { exact: true }).waitFor()
  const request = recovery.getByRole('button', { name: h.copy.credits.askForCredits, exact: true })
  assert.equal(await request.count(), 0, 'an unavailable authority cannot invent a member verdict')
  h.state.capabilityError = false
  h.state.creditsError = true
  await recovery.getByRole('button', { name: h.copy.recovery.retry, exact: true }).click()
  await request.waitFor()
  await request.click()
  await recovery.getByText(h.copy.credits.fundingRequestDelivered, { exact: true }).waitFor()
  assert.deepEqual(h.state.requests, [{ body: {}, locale: 'en-GB' }])
  assert.deepEqual(h.state.financialReads, [], 'a broken financial service is not an Ask prerequisite')
  assert.deepEqual(h.state.retiredReads, [])
  h.state.mixedProviders = true
  await h.page.reload()
  await recovery.getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
  h.state.saved[0].deliveryErrorCode = 'PREPAID_UNAVAILABLE'
  await h.page.reload()
  await recovery.getByText(h.copy.recovery.smsBillingNotSent, { exact: true }).waitFor()
  assert.equal(await recovery.getByRole('link', { name: h.copy.recovery.contactSupport, exact: true })
    .getAttribute('href'), 'mailto:support@nessie.works')
  assert.equal(await recovery.getByRole('link', { name: h.copy.recovery.addCredits, exact: true }).count(), 0)
  assert.equal(await recovery.getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).count(), 0,
    'historical unavailable billing never asserts a confirmed shortage')
  await h.page.goto(`${ADMIN_URL}/comms/inbox?endpoint=${h.ids.endpoint}`)
  await h.page.getByRole('button', { name: h.comms.newSms.open, exact: true }).click()
  const dialog = h.page.getByRole('dialog')
  await dialog.getByLabel(h.comms.newSms.to).fill('+447700900456')
  await dialog.getByLabel(h.comms.newSms.message).fill('First text retained')
  await dialog.getByRole('button', { name: h.comms.newSms.send, exact: true }).click()
  await dialog.getByTestId('billing-recovery').waitFor()
  await h.page.reload()
  await h.page.getByRole('button', { name: h.comms.newSms.open, exact: true }).click()
  await dialog.getByTestId('billing-recovery').getByText(h.copy.recovery.smsCreditsNotSent, { exact: true }).waitFor()
  assert.equal(await dialog.getByLabel(h.comms.newSms.message).inputValue(), 'First text retained')
  assert.deepEqual(h.errors, [])
  report.push({ case: 'capability retry and nonfinancial member Ask, legacy failure, first-message draft reload', passed: true })
  await h.context.close()
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: resolve(output, 'sms-failure.png'), fullPage: true })
    await writeFile(resolve(output, 'sms-failure.txt'), await page.locator('body').innerText())
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
  await writeFile(resolve(output, 'sms-report.json'), JSON.stringify(report, null, 2))
}
console.log(JSON.stringify({ output, report }))
