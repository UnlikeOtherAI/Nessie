import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { verifyExternalFrame } from './external-frame.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { settleChatRail } from './header-doorway.mjs'
import { organisationOverview } from '../billing-organisation/fixtures.mjs'

const directory = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!directory) throw new Error('Set a durable SITE_AGENT_PILOT_EVIDENCE_DIR')
const before = process.env.SITE_AGENT_RECOVERY_BEFORE === '1'
const billingOnly = process.argv.includes('--billing-only')
const label = before ? 'before' : 'after'
await mkdir(directory, { recursive: true })
const server = await startSiteAgentFixture({ entries: ['global', 'frame'] })
const publicId = '78000000-0000-4000-8000-000000000011'
const teamId = '78000000-0000-4000-8000-000000000003'
const manager = JSON.parse(await readFile(resolve(REPO_ROOT,
  'admin/e2e/billing-recovery/fixtures/cs/credits-manager.json'), 'utf8'))
const member = JSON.parse(await readFile(resolve(REPO_ROOT,
  'admin/e2e/billing-recovery/fixtures/cs/credits-member.json'), 'utf8'))
const statement = JSON.parse(await readFile(resolve(REPO_ROOT,
  'admin/e2e/billing-recovery/fixtures/cs/statement.json'), 'utf8'))
let browser
let activePage
const report = []
try {
  const documents = await Promise.all(['global', 'frame'].map(async (name) =>
    (await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/${name}.html`)).text()))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const errors = []
    let scenario = 'ready'
    let canManage = true
    let handoffFails = false
    let billingFails = false
    let creditsFail = false
    let fundingPending = false
    let financialReads = 0
    let fundingRequests = 0
    manager.capabilities.can_top_up = true
    member.funding_request = { label: 'Ask for credits', enabled: true, disabled_reason: null,
      request: { method: 'POST', path: '/billing/v1/credits/funding-request', body: member.subject } }
    let pending
    let releaseConfig
    let holdConfig = true
    let requests = 0
    let currentPageRequests = 0
    let ended = 0
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
    await context.route(`${ADMIN_URL}/admin/site-agents**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: documents[0] }))
    await context.route('**/site-agent/embed/*', (route) => route.fulfill({ contentType: 'text/html', body: documents[1] }))
    await context.route('**/__site-agent-fixture/auth', (route) => route.fulfill({ json: { teamId, signedIn: true } }))
    await context.route('**/api/auth/site-agent/end', (route) => {
      assert.equal(route.request().postDataJSON().frameRefreshToken, 'f'.repeat(43))
      ended += 1
      return route.fulfill({ json: { data: { ended: true } } })
    })
    await context.route('**/api/auth/debug-login/*', (route) => {
      const input = route.request().postDataJSON()
      if (route.request().url().endsWith('/issue')) {
        assert.equal(input.siteAgent.installationId, publicId)
        assert.equal(input.siteAgent.hostOrigin, ADMIN_URL)
        return handoffFails ? route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'safe' } } })
          : route.fulfill({ json: { data: { token: 'nessie-site-session-v1.fixture' } } })
      }
      assert.equal(input.token, 'nessie-site-session-v1.fixture')
      assert.equal(input.siteAgent.installationId, publicId)
      return route.fulfill({ json: { data: { token: 'fixture-isolated-session', frameRefreshToken: 'f'.repeat(43) } } })
    })
    await context.route('**/api/v1/billing-platform/billing/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      const data = canManage ? manager : member
      if (path.endsWith('/capability') && billingFails) return route.fulfill({ status: 502,
        json: { error: { code: 'UOA_BILLING_RESPONSE_INVALID', message: 'safe' } } })
      if (path.endsWith('/capability')) return route.fulfill({ json: { data: {
        canManageBilling: canManage, canReadTeamUsage: false, canReadStatement: canManage,
        scope: { organisationId: data.subject.organisation_id, teamId: data.subject.team_id,
          userId: data.subject.user_id, tokenVersion: 7 },
      } } })
      if (path.endsWith('/funding-request')) {
        assert.deepEqual(route.request().postDataJSON(), {})
        fundingRequests += 1
        return route.fulfill({ json: { data: { delivered: true } } })
      }
      financialReads += 1
      if (!before && path.endsWith('/overview')) {
        assert.ok(canManage, 'members must not read the financial overview')
        const overview = organisationOverview({ credits: data, statement,
          subject: { ...data.subject, product: 'nessie' } })
        if (creditsFail) overview.sections.funding = { state: 'unavailable',
          code: 'BILLING_FUNDING_UNAVAILABLE', message: 'Payment options could not be loaded.' }
        if (fundingPending) overview.sections.funding = { state: 'pending_reconciliation',
          code: 'BILLING_FUNDING_RECONCILIATION_REQUIRED', message: 'Payment options are awaiting reconciliation.' }
        return route.fulfill({ json: { data: overview } })
      }
      if (before && path.endsWith('/credits') && creditsFail) return route.fulfill({ status: 503,
        json: { error: { code: 'BILLING_PAYMENT_PROVIDER_UNAVAILABLE', message: 'safe' } } })
      if (before && path.endsWith('/credits')) return route.fulfill({ json: { data } })
      if (path.includes('/top-ups/')) return route.fulfill({ json: { data: {
        redirect_url: 'https://checkout.stripe.com/c/pay/fixture', purchase_id: 'fixture-purchase',
      } } })
      throw new Error(`Unexpected billing request ${path}`)
    })
    await context.route('https://checkout.stripe.com/**', (route) => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><html lang="en"><body><h1>Secure payment</h1><p>Controlled payment provider. No charge is made.</p></body></html>' }))
    await context.route('**/api/site-agent/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      const config = { installationPublicId: publicId, hostOrigin: ADMIN_URL, frameOrigin: ADMIN_URL,
        framePath: `/site-agent/embed/${publicId}` }
      if (path.endsWith('/bootstrap')) return route.fulfill({ json: { data: config } })
      if (path.endsWith('/config')) {
        if (holdConfig) await new Promise((resolve) => { releaseConfig = resolve })
        return route.fulfill({ json: { data: { ...config, enabled: true, canTeach: false } } })
      }
      const input = route.request().postDataJSON()
      if (path.endsWith('/page')) return route.fulfill({ json: { data: { pageEpoch: input.pageEpoch } } })
      assert.ok(path.endsWith('/chat'))
      if (!before && !billingOnly && currentPageRequests > 0 && canManage && scenario !== 'ready') {
        assert.ok(input.messages.some((message) => message.role === 'assistant'
          && message.content === 'You can prepare a draft here.'), `Follow-ups must retain the preceding reply (${scenario})`)
      }
      requests += 1
      currentPageRequests += 1
      if (scenario === 'pending') await new Promise((resolve) => { pending = resolve })
      if (scenario === 'connection') return route.abort('connectionfailed')
      if (scenario === 'credits') return route.fulfill({ status: 402,
        json: { error: { code: 'CREDITS_EXHAUSTED', message: 'The team needs credits.' } } })
      if (scenario === 'provider') return route.fulfill({ status: 502,
        json: { error: { code: 'SITE_AGENT_MODEL_INVALID', message: 'safe' } } })
      if (scenario === 'billing-service') return route.fulfill({ status: 503,
        json: { error: { code: 'BILLING_PAYMENT_PROVIDER_UNAVAILABLE', message: 'Private provider detail' } } })
      if (scenario === 'access') return route.fulfill({ status: 403,
        json: { error: { code: 'SITE_AGENT_SCOPE_REQUIRED', message: 'safe' } } })
      if (scenario === 'service') return route.fulfill({ status: 503,
        json: { error: { code: 'SITE_AGENT_UNAVAILABLE', message: 'safe' } } })
      return route.fulfill({ json: { data: { reply: 'You can prepare a draft here.',
        pageEpoch: input.page.epoch, pageInstanceId: input.page.instanceId,
        observationId: crypto.randomUUID(), canTeach: false } } }).catch(() => undefined)
    })
    const page = await context.newPage()
    activePage = page
    const screenshot = async (name) => {
      if (billingOnly && !['credits-manager', 'credit-offers', 'billing-unavailable', 'credits-load-unavailable',
        'funding-pending', 'manager-no-topup', 'credits-member', 'funding-requested', 'member-no-financial-read'].includes(name)) return
      await settleChatRail(page)
      await page.screenshot({ path: resolve(directory, `${label}-${name}-${width}.png`), animations: 'disabled' })
    }
    const open = async () => {
      currentPageRequests = 0
      await page.goto(`${ADMIN_URL}/admin/site-agents?assistant=chat`)
      // A reload may restore the phone sheet. Wait for that decision before
      // using the screen action, which sits beneath an already restored sheet.
      await page.getByRole('button', { name: 'Assistant', exact: true }).waitFor()
      try { await page.getByTestId('help-rail').filter({ visible: true }).waitFor({ timeout: 1000 }) }
      catch { await page.getByRole('button', { name: 'Assistant', exact: true }).click() }
      await settleChatRail(page)
      await page.getByRole('tab', { name: 'Assistant', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[data-nessie-embed-host]'))
      const frame = await (async () => {
        for (let i = 0; i < 200; i += 1) {
          const value = page.frames().find((frame) => frame.url().includes('/site-agent/embed/'))
          if (value) return value
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        throw new Error('Frame missing')
      })()
      await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
      return frame
    }
    const opening = open()
    // Observe rejection immediately even if the separately held config fails;
    // closing the browser must not hide that failure behind an orphan promise.
    void opening.catch(() => undefined)
    for (let i = 0; i < 600 && !releaseConfig; i += 1) await new Promise((resolve) => setTimeout(resolve, 50))
    assert.ok(releaseConfig, 'The admitted frame did not request configuration')
    await screenshot('connecting')
    holdConfig = false
    releaseConfig()
    let frame = await opening
    if (!before) {
      assert.equal(await frame.getByRole('button', { name: 'Change team', exact: true }).count(), 0)
      assert.equal(await frame.getByText(/pays for AI usage/).count(), 0)
    }
    await screenshot('ready')
    const send = async (next) => {
      scenario = next
      await frame.getByRole('textbox', { name: 'Message', exact: true }).fill('Help me prepare a draft.')
      await frame.getByRole('button', { name: 'Send', exact: true }).click()
    }
    await send('pending')
    await frame.getByRole('button', { name: 'Stop', exact: true }).waitFor()
    while (!pending) await new Promise((resolve) => setTimeout(resolve, 20))
    await screenshot('working')
    scenario = 'ready'; pending(); pending = undefined
    await frame.getByText('You can prepare a draft here.', { exact: true }).waitFor()
    await screenshot('answer')
    if (!before && !billingOnly) {
      const marker = await frame.evaluate(() => window.__frameFixtureId)
      await page.evaluate(() => window.__siteAgentGlobalFixture.renewSession())
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await frame.evaluate(() => window.__frameFixtureId), marker,
        'Renewing the host API client must preserve the frame and conversation')
    }
    for (const next of billingOnly ? [] : ['connection', 'provider', 'service', 'billing-service']) {
      await send(next)
      await frame.getByRole('alert').waitFor()
      if (!before) {
        assert.equal(await frame.getByTestId('billing-recovery').count(), 0)
        assert.equal((await frame.locator('body').innerText()).includes('Private provider detail'), false)
        assert.equal(await frame.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), 'Help me prepare a draft.')
      }
      await screenshot(next)
    }
    await send('credits')
    await frame.getByRole('alert').waitFor()
    if (!before) {
      await frame.getByRole('button', { name: 'Add credits', exact: true }).waitFor()
      await screenshot('credits-manager')
      await frame.getByRole('button', { name: 'Add credits', exact: true }).click()
      await frame.getByRole('dialog').waitFor()
      await screenshot('credit-offers')
      const popupPromise = context.waitForEvent('page')
      await frame.getByRole('button', { name: manager.funding_policy.offers.find((offer) =>
        offer.available && offer.action.enabled).action.label, exact: true }).click()
      const payment = await popupPromise
      await payment.getByRole('heading', { name: 'Secure payment' }).waitFor()
      await payment.screenshot({ path: resolve(directory, `${label}-checkout-${width}.png`) })
      await payment.close()
      await frame.getByRole('dialog').waitFor({ state: 'hidden' })
      await send('ready')
      await frame.getByRole('alert').waitFor({ state: 'hidden' })
      await frame.getByRole('button', { name: 'Send', exact: true }).waitFor()
      await screenshot('recovered')
    } else {
      for (const name of ['credits-manager', 'credit-offers', 'checkout', 'recovered']) await screenshot(name)
    }
    billingFails = true
    frame = await open()
    await send('credits')
    await frame.getByRole('alert').waitFor()
    if (!before) {
      await frame.getByRole('button', { name: 'Try again', exact: true }).waitFor()
      assert.equal(await frame.getByRole('button', { name: 'Add credits', exact: true }).count(), 0)
    }
    await screenshot('billing-unavailable')
    billingFails = false
    creditsFail = true
    frame = await open()
    await send('credits')
    await frame.getByRole('alert').waitFor()
    if (!before) await frame.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    await screenshot('credits-load-unavailable')
    creditsFail = false
    if (!before) {
      await frame.getByRole('button', { name: 'Try again', exact: true }).click()
      await frame.getByRole('button', { name: 'Add credits', exact: true }).waitFor()
    }
    if (!before) {
      fundingPending = true
      frame = await open()
      await send('credits')
      await frame.getByText('Payment options are awaiting reconciliation.', { exact: true }).waitFor()
      assert.equal(await frame.getByRole('button', { name: 'Try again', exact: true }).count(), 0,
        'a financial hold cannot be presented as a transient read failure')
      assert.equal(await frame.getByRole('button', { name: 'Add credits', exact: true }).count(), 0)
      await screenshot('funding-pending')
      fundingPending = false
    }
    manager.capabilities.can_top_up = false
    frame = await open()
    await send('credits')
    await frame.getByRole('alert').waitFor()
    if (!before) {
      await frame.getByText('No available offers', { exact: true }).waitFor()
      assert.equal(await frame.getByRole('button', { name: 'Add credits', exact: true }).count(), 0)
    }
    await screenshot('manager-no-topup')
    manager.capabilities.can_top_up = true
    canManage = false
    const beforeMemberReads = financialReads
    frame = await open()
    await send('credits')
    await frame.getByRole('alert').waitFor()
    if (!before) {
      await frame.getByRole('button', { name: 'Ask for credits', exact: true }).waitFor()
      assert.equal(await frame.getByRole('button', { name: 'Add credits', exact: true }).count(), 0)
    }
    await screenshot('credits-member')
    if (!before) {
      await frame.getByRole('button', { name: 'Ask for credits', exact: true }).click()
      await frame.getByTestId('billing-funding-request').filter({ hasText: /billing manager|sent|request/i }).waitFor()
      await screenshot('funding-requested')
      assert.equal(fundingRequests, 1)
      assert.equal(financialReads, beforeMemberReads, 'Ask is independent of all financial reads')
      delete member.funding_request
      frame = await open()
      await send('credits')
      await frame.getByText('A billing manager can add credits.', { exact: true }).waitFor()
      await frame.getByRole('button', { name: 'Ask for credits', exact: true }).waitFor()
      assert.equal(financialReads, beforeMemberReads)
      await screenshot('member-no-financial-read')
      if (!billingOnly) {
        await send('access')
        await frame.getByRole('button', { name: 'Try again', exact: true }).waitFor()
        await screenshot('access')
        await frame.getByRole('button', { name: 'Try again', exact: true }).click()
        await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
        await frame.getByRole('alert').waitFor({ state: 'hidden' })
        await frame.getByText('Ask me about this page or anything else.', { exact: true }).waitFor()
        await screenshot('access-reconnected')
        handoffFails = true
        await page.reload()
        for (let i = 0; i < 200; i += 1) {
          const current = page.frames().find((frame) => frame.url().includes('/site-agent/embed/'))
          if (current) { frame = current; break }
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        const active = frame
        await active.getByRole('button', { name: 'Try again', exact: true }).waitFor()
        await screenshot('reconnect')
        handoffFails = false
        await active.getByRole('button', { name: 'Try again', exact: true }).click()
        await active.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
        await screenshot('reconnected')
        const priorEnds = ended
        const element = await active.frameElement()
        await element.evaluate((node) => node.remove())
        for (let i = 0; i < 100 && ended === priorEnds; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        assert.ok(ended > priorEnds, 'Removing the frame must deliver its pagehide retirement request')
      }
    } else {
      await screenshot('funding-requested')
      await screenshot('member-no-request')
      await send('access')
      await frame.getByRole('alert').waitFor()
      await screenshot('access')
      await screenshot('access-reconnected')
      await screenshot('reconnect')
      await screenshot('reconnected')
    }
    assert.deepEqual(errors, [])
    if (!billingOnly) await verifyExternalFrame({ browser, directory, frameDocument: documents[1],
      origin: ADMIN_URL, publicId, width,
      before, evidencePrefix: `${label}-external` })
    report.push({ width, label, requests, passed: true })
    await context.close()
  }
  await writeFile(resolve(directory, `${label}-report.json`), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
} catch (error) {
  await activePage?.screenshot({ path: resolve(directory, `${label}-failure.png`) }).catch(() => undefined)
  for (const frame of activePage?.frames() ?? []) {
    console.error((await frame.locator('body').innerText().catch(() => '(unavailable)')).slice(-2000))
  }
  throw error
} finally {
  await browser?.close()
  await server.close()
}
