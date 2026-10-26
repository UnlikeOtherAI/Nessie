import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin } from '../connected-mail/servers.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { openChatDoorway, closeChatRail } from '../site-agent-pilot/header-doorway.mjs'

const output = process.env.HELP_HEADER_EVIDENCE_DIR
if (!output) throw new Error('Set HELP_HEADER_EVIDENCE_DIR outside the checkout')
const before = process.env.HELP_HEADER_PHASE === 'before'
const phase = before ? 'before' : 'after'
const publicId = '78000000-0000-4000-8000-000000000011'
const screens = [{ name: 'dashboard', path: '/comms/dashboard', help: true },
  { name: 'inbox', path: '/comms/inbox', help: false }]
const server = await startAdmin()
let browser
const receipts = []
try {
  await mkdir(output, { recursive: true })
  const frameDocument = await (await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/frame.html`)).text()
  browser = await launchBrowser()
  for (const width of [1280, 390]) for (const screen of screens) {
    const fixture = createCommsFixtures()
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', timezoneId: 'Europe/London' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
      localStorage.setItem('nessie.language', 'en-GB')
      for (const key of ['clients-home', 'site-agent:/comms/inbox']) localStorage.setItem(`nessie.help.${key}`, 'closed')
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
      window.WebSocket = QuietWebSocket
    })
    let releaseAdmission
    const admission = new Promise((done) => { releaseAdmission = done })
    let ready = false
    let pilotReads = 0
    let turns = 0
    await context.route('**/api/**', async (route, request) => {
      const url = new URL(request.url())
      const path = url.pathname
      const config = { installationPublicId: publicId, hostOrigin: ADMIN_URL, frameOrigin: ADMIN_URL,
        framePath: `/site-agent/embed/${publicId}` }
      const reply = (data) => route.fulfill({ json: { data } })
      if (path === '/api/site-agent/pilot') {
        pilotReads += 1
        await admission
        return ready ? reply({ enabled: true, canTeach: false, installationPublicId: publicId,
          apiOrigin: ADMIN_URL, frameOrigin: ADMIN_URL }) : route.fulfill({ status: 403,
          json: { error: { code: 'ORIGIN_FORBIDDEN', message: 'Use the configured Nessie application.' } } })
      }
      if (path === '/api/auth/debug-login/issue') return reply({ token: 'nessie-site-session-v1.fixture', url: ADMIN_URL })
      if (path === '/api/auth/debug-login/redeem') return reply({ token: 'fixture-redeemed-token',
        frameRefreshToken: 'f'.repeat(43) })
      if (path === '/api/auth/site-agent/end') return reply({ ended: true })
      if (path.startsWith('/api/site-agent/')) {
        if (path.endsWith('/bootstrap')) return reply(config)
        if (path.endsWith('/config')) {
          if (!before) assert.equal(url.searchParams.get('origin'), ADMIN_URL)
          return reply({ ...config, enabled: true, canTeach: false })
        }
        const input = request.postDataJSON()
        if (path.endsWith('/page')) return reply({ pageEpoch: input.pageEpoch })
        if (path.endsWith('/chat')) {
          turns += 1
          return reply({ pageEpoch: input.page.epoch, pageInstanceId: input.page.instanceId,
            observationId: crypto.randomUUID(), canTeach: false, reply: 'I can help with this page.', turnState: 'complete' })
        }
        throw new Error(`Unexpected helper request ${path}`)
      }
      return fixture.respond(route, request)
    })
    await context.route(`${ADMIN_URL}/site-agent/embed/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: frameDocument }))
    await context.route('**/__site-agent-fixture/auth', async (route) => {
      const scope = await route.request().frame().parentFrame()?.evaluate(() =>
        document.querySelector('[data-nessie-expected-team-scope]')?.getAttribute('data-nessie-expected-team-scope'))
      assert.ok(scope)
      const [apiOrigin, userId, organizationId, teamId] = JSON.parse(scope)
      return route.fulfill({ json: { signedIn: true, apiOrigin, userId, organizationId, teamId } })
    })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(600_000)
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const shot = (state) => page.screenshot({ path: resolve(output, `${phase}-${screen.name}-${width}-${state}.png`),
      animations: 'disabled' })
    try {
      await page.goto(`${ADMIN_URL}${screen.path}`)
      await page.getByRole('heading', { level: 1 }).first().waitFor()
      await shot('closed')
      if (before) {
        await shot('loading')
        const refused = page.waitForResponse((response) => response.url().endsWith('/api/site-agent/pilot') && response.status() === 403)
        releaseAdmission()
        await refused
        await shot('refused')
        if (screen.help) {
          const action = page.getByRole('button', { name: 'Show help', exact: true })
          if (await action.count()) { await action.click(); await shot('help') }
        }
        ready = true
        await page.reload()
      } else {
        await openChatDoorway(page, { hasHelp: screen.help })
        await page.getByRole('status').filter({ hasText: 'Connecting' }).waitFor()
        await shot('loading')
        releaseAdmission()
        await page.getByTestId('help-rail').getByRole('button', { name: 'Try again', exact: true }).waitFor()
        await shot('refused')
        if (screen.help) {
          await page.getByRole('tab', { name: 'Help', exact: true }).click()
          await shot('help')
          await page.getByRole('tab', { name: 'Chat', exact: true }).click()
        }
        const reads = pilotReads
        ready = true
        await Promise.all([
          page.waitForResponse((response) => response.url().endsWith('/api/site-agent/pilot') && response.status() === 200),
          page.getByTestId('help-rail').getByRole('button', { name: 'Try again', exact: true }).click(),
        ])
        assert.ok(pilotReads > reads, 'Retry repeats admission without reloading the page')
      }
      if (before) {
        await page.getByRole('button', { name: screen.help ? 'Help and chat' : 'Chat', exact: true })
          .or(page.getByRole('button', { name: 'More page actions', exact: true })).filter({ visible: true }).first().waitFor()
        await openChatDoorway(page, { hasHelp: screen.help })
      }
      await page.waitForFunction(() => Boolean(document.querySelector('[data-nessie-expected-team-scope]')))
      const isHelper = (candidate) => candidate.url().includes('/site-agent/embed/')
      const frame = page.frames().find(isHelper) ?? await page.waitForEvent('framenavigated', isHelper)
      assert.ok(frame, 'The protected helper frame is mounted')
      await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
      await shot('recovered')
      await frame.getByRole('textbox', { name: 'Message', exact: true }).fill('Help with this page')
      await frame.getByRole('button', { name: 'Send', exact: true }).click()
      await frame.getByText('I can help with this page.', { exact: true }).waitFor()
      assert.equal(turns, 1)
      await shot('reply')
      await closeChatRail(page, { hasHelp: screen.help })
      await shot('closed-again')
      await openChatDoorway(page, { hasHelp: screen.help })
      await frame.getByText('I can help with this page.', { exact: true }).waitFor()
      await shot('reopened')
      assert.deepEqual(errors, [])
      receipts.push({ screen: screen.name, width, phase, pilotReads, turns })
      console.log(`Passed ${phase} ${screen.name} ${width}`)
    } catch (error) {
      await shot('failed')
      console.error({ screen: screen.name, width, errors, body: (await page.locator('body').innerText()).slice(-2500),
        frames: await Promise.all(page.frames().map(async (frame) => ({ url: frame.url(),
          body: (await frame.locator('body').innerText()).slice(-1200) }))) })
      throw error
    } finally { releaseAdmission(); await context.close() }
  }
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify(receipts, null, 2))
} finally { await browser?.close(); await server.stop() }
