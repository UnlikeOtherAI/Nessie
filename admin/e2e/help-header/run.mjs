import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin } from '../connected-mail/servers.mjs'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createEmailAddressFixtures } from '../email-addresses/fixtures.mjs'
import { createWebsiteChatFixtures, webIds } from '../website-chat/fixtures.mjs'

const output = process.env.HELP_HEADER_EVIDENCE_DIR
if (!output) throw new Error('Set HELP_HEADER_EVIDENCE_DIR outside the checkout')
const before = process.env.HELP_HEADER_PHASE === 'before'
const local = (family, query = '') => `/e2e/${family}/index.html?help=0&assistantFixture=1&${query}`
const newsletter = (tab, state = '') => local('newsletter', `path=${encodeURIComponent(`/comms/newsletter?tab=${tab}`)}&state=${state}`)
const cases = [
  { name: 'dashboard', path: '/comms/dashboard', help: true },
  { name: 'inbox', path: '/comms/inbox', help: false },
  { name: 'inbox-conversation', path: '/comms/conversations/11111111-1111-4111-8111-111111111111', help: false },
  { name: 'mailbox', path: '/mail/mailbox/mailbox-1', api: 'mail', help: false },
  { name: 'mail-reader', path: '/mail/mailbox/mailbox-1/threads/thread-1', api: 'mail', help: false },
  { name: 'overflow-actions', path: '/e2e/help-header/index.html?assistantFixture=1', fixture: true, help: true },
  { name: 'website-chat', path: `/comms/accounts/${webIds.endpoint}`, api: 'website', help: true },
  { name: 'email-addresses', path: '/admin/email-addresses', api: 'email', help: true },
  { name: 'email-signature', path: '/admin/email-addresses?tab=signature', api: 'email', help: true },
  ...['campaigns', 'forms', 'performance', 'settings'].flatMap((tab) => [
    { name: `newsletter-${tab}`, path: newsletter(tab), help: true, fixture: true },
    { name: `newsletter-${tab}-first`, path: newsletter(tab, 'empty'), help: true, fixture: true },
  ]),
  ...['', 'choices', 'profiles'].flatMap((page) => ['first', 'some'].map((state) => ({
    name: `models-${page || 'catalogue'}-${state}`,
    path: local('models-home', `state=${state}&page=${page}`), help: true, fixture: true,
  }))),
  ...['first', 'some'].map((state) => ({ name: `computers-${state}`,
    path: local('computers-home', `state=${state}`), help: true, fixture: true })),
  { name: 'platform-skills', path: '/admin/advanced/skills', api: 'skills', help: true },
  { name: 'platform-skills-first', path: '/admin/advanced/skills', api: 'skills', empty: true, help: true },
  { name: 'platform-skill-bundle', path: '/admin/advanced/skills/79000000-0000-4000-8000-000000000002', api: 'skills', help: true },
  { name: 'phone-numbers', path: '/admin/phone-numbers', help: true },
  { name: 'phone-number-detail', path: '/admin/phone-numbers/79000000-0000-4000-8000-000000000003', help: true },
  { name: 'phone-number-application', path: '/admin/phone-numbers/applications/79000000-0000-4000-8000-000000000004', help: true },
  { name: 'team-phone-number', path: '/admin/teams/88888888-8888-4888-8888-888888888888/phone-numbers/79000000-0000-4000-8000-000000000003', help: true },
]
const selected = process.env.HELP_HEADER_CASES?.split(',')
const screens = selected ? cases.filter((item) => selected.includes(item.name)) : cases
assert.ok(screens.length)
const server = await startAdmin()
let browser
const receipts = []
try {
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  const frameDocument = await (await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/frame.html`)).text()
  for (const width of [1280, 390]) for (const screen of screens) {
    const fixture = screen.api === 'skills' ? createMailFixtures({ superAdmin: true })
      : screen.api === 'mail' ? createMailFixtures() : screen.api === 'email' ? createEmailAddressFixtures()
      : screen.api === 'website' ? createWebsiteChatFixtures('first') : createCommsFixtures()
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', timezoneId: 'Europe/London' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
      localStorage.setItem('nessie.language', 'en-GB')
      for (const key of ['clients-home', 'newsletter', 'website-chat', 'email-addresses',
        'sms-help.numbers', 'sms-help.wizard', 'sms-help.team', 'platform-skills', 'site-agent:/comms/inbox']) localStorage.setItem(`nessie.help.${key}`, 'closed')
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', async (route, request) => {
      const path = new URL(request.url()).pathname
      const publicId = '78000000-0000-4000-8000-000000000011'
      const config = { installationPublicId: publicId, hostOrigin: ADMIN_URL, frameOrigin: ADMIN_URL,
        framePath: `/site-agent/embed/${publicId}` }
      const reply = (data) => route.fulfill({ json: { data } })
      if (path.startsWith('/api/platform-skills')) {
        const categoryId = '79000000-0000-4000-8000-000000000001'
        const skill = { id: '79000000-0000-4000-8000-000000000002', slug: 'clients', name: 'Working with Clients',
          description: 'Guidance for customer conversations and records.', category: 'Product guidance', categoryId,
          origin: 'nessie', source: null, defaultLoadMode: null, revision: 0, publishedReleaseId: null,
          currentDigest: null, latestReview: null, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' }
        if (path.endsWith('/categories')) return reply([{ id: categoryId, slug: 'product', name: 'Product guidance',
          revision: 0, position: 0, archivedAt: null }])
        if (path === '/api/platform-skills') return reply(screen.empty ? [] : [skill])
        if (path.endsWith('/pages')) return reply([])
        if (path.endsWith('/check')) return reply({ digest: 'fixture', review: null })
        return reply(skill)
      }
      if (path === '/api/site-agent/pilot') return reply({ enabled: true, canTeach: false,
        installationPublicId: publicId, apiOrigin: ADMIN_URL, frameOrigin: ADMIN_URL })
      if (path === '/api/auth/debug-login/issue') return reply({ token: 'nessie-site-session-v1.fixture', url: ADMIN_URL })
      if (path === '/api/auth/debug-login/redeem') return reply({ token: 'fixture-redeemed-token',
        frameRefreshToken: 'f'.repeat(43) })
      if (path === '/api/auth/site-agent/end') return reply({ ended: true })
      if (path.startsWith('/api/site-agent/')) {
        if (path.endsWith('/bootstrap')) return reply(config)
        if (path.endsWith('/config')) return reply({ ...config, enabled: true, canTeach: false })
        if (path.endsWith('/page')) return reply({ pageEpoch: request.postDataJSON().pageEpoch })
        throw new Error(`Unexpected assistant request ${path}`)
      }
      return fixture.respond(route, request)
    })
    await context.route(`${ADMIN_URL}/site-agent/embed/**`, (route) => route.fulfill({ contentType: 'text/html', body: frameDocument }))
    await context.route('**/__site-agent-fixture/auth', async (route) => {
      const scope = await route.request().frame().parentFrame()?.evaluate(() =>
        document.querySelector('[data-nessie-expected-team-scope]')?.getAttribute('data-nessie-expected-team-scope'))
      assert.ok(scope, 'The host publishes its admitted test identity before the frame loads')
      const [apiOrigin, userId, organizationId, teamId] = JSON.parse(scope)
      return route.fulfill({ json: { signedIn: true, apiOrigin, userId, organizationId, teamId } })
    })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(600_000)
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') console.error(`${screen.name}: ${message.text()}`) })
    await page.goto(`${ADMIN_URL}${screen.path}`)
    await page.getByRole('heading', { level: 1 }).first().waitFor().catch(async (error) => {
      await page.screenshot({ path: resolve(output, `failed-${screen.name}-${width}.png`) })
      console.error({ screen: screen.name, errors, body: (await page.locator('body').innerText()).slice(0, 2500) })
      throw error
    })
    await page.waitForTimeout(900)
    assert.notEqual(await page.getByRole('heading', { level: 1 }).first().innerText(), 'Something went wrong', screen.name)
    const chatReady = async () => {
      if (screen.fixture) await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
      else {
        const frame = page.frames().find((candidate) => candidate.url().includes('/site-agent/embed/'))
        assert.ok(frame, 'Actual protected assistant frame is mounted')
        await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor().catch(async (error) => {
          await page.screenshot({ path: resolve(output, `failed-chat-${screen.name}-${width}.png`) })
          console.error({ screen: screen.name, url: frame.url(), body: await frame.locator('body').innerText(),
            scope: await frame.evaluate(async () => (await import('/src/lib/team-content-context.ts')).readTeamContentContext().key),
            inner: await frame.evaluate(() => {
              const root = window.frameElement?.getRootNode()
              const host = root && 'host' in root ? root.host : window.frameElement
              return { frame: Boolean(window.frameElement), shadow: Boolean(root && 'host' in root),
                expected: host?.closest('[data-nessie-expected-team-scope]')?.getAttribute('data-nessie-expected-team-scope'),
                requested: new URLSearchParams(location.search).get('hostOrigin') }
            }),
            expected: await page.locator('[data-nessie-expected-team-scope]').getAttribute('data-nessie-expected-team-scope') })
          throw error
        })
      }
    }
    const shot = async (state) => {
      const file = `${before ? 'before' : 'after'}-${screen.name}-${width}-${state}.png`
      await page.waitForTimeout(350)
      await page.screenshot({ path: resolve(output, file), animations: 'disabled', fullPage: false })
      return file
    }
    if (!before) {
      const doorway = page.getByRole('button', { name: screen.help ? 'Help and chat' : 'Chat', exact: true })
      await doorway.or(page.getByRole('button', { name: 'More page actions', exact: true })).first().waitFor()
    }
    await shot('closed')
    if (before) {
      let oldAction = page.getByRole('button', { name: 'Help and chat', exact: true }).first()
      if (!await oldAction.count() && await page.getByRole('button', { name: 'More page actions', exact: true }).count()) {
        await page.getByRole('button', { name: 'More page actions', exact: true }).first().click()
        const menuAction = page.getByRole('menuitem', { name: 'Help and chat', exact: true })
        if (await menuAction.count()) { await shot('overflow'); oldAction = menuAction }
        else await page.keyboard.press('Escape')
      }
      if (!await oldAction.count()) oldAction = page.getByRole('button', { name: 'Show help', exact: true }).first()
      if (await oldAction.count()) {
        await oldAction.click()
        const rail = page.getByTestId('help-rail').filter({ visible: true })
        await rail.waitFor()
        await shot('open')
        await rail.getByRole('tab', { name: 'Chat', exact: true }).click()
        await rail.getByRole('tab', { name: 'Chat', exact: true, selected: true }).waitFor()
        await chatReady()
        await shot('chat')
      }
    } else {
      assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1, 'One owning screen title')
      const label = screen.help ? 'Help and chat' : 'Chat'
      let action = page.getByRole('button', { name: label, exact: true })
      if (!await action.count()) {
        await page.getByRole('button', { name: 'More page actions', exact: true }).first().click()
        await shot('overflow')
        action = page.getByRole('menuitem', { name: label, exact: true })
      }
      assert.equal(await action.count(), 1, `${screen.name}/${width}: exactly one doorway`)
      assert.equal(await page.getByRole('button', { name: 'Show help', exact: true }).count(), 0, 'No old body Help')
      if (await action.getAttribute('data-page-header-action')) {
        const position = await action.evaluate((button) => {
          const row = button.closest('.page-header-row')
          const rect = button.getBoundingClientRect()
          const other = [...row.querySelectorAll('button, a')].filter((node) => node.getBoundingClientRect().width)
          return { right: rect.right, last: Math.max(...other.map((node) => node.getBoundingClientRect().right)),
            inRow: rect.top >= row.getBoundingClientRect().top && rect.bottom <= row.getBoundingClientRect().bottom }
        })
        assert.ok(position.inRow && Math.abs(position.right - position.last) < 2, 'Doorway is last in title row')
      }
      await action.click()
      const rail = page.getByTestId('help-rail').filter({ visible: true })
      await rail.waitFor()
      assert.equal(await rail.getByRole('tablist').count(), screen.help ? 1 : 0, `${screen.name}: help tabs match content`)
      assert.equal(await rail.getByText('This page does not have written help yet.', { exact: true }).count(), 0)
      if (!screen.help) await chatReady()
      await shot('open')
      if (screen.help) {
        await rail.getByRole('tab', { name: 'Chat', exact: true }).click()
        await rail.getByRole('tab', { name: 'Chat', exact: true, selected: true }).waitFor()
        await chatReady()
        await shot('chat')
        await rail.getByRole('tab', { name: 'Help', exact: true }).click()
        await rail.getByRole('tab', { name: 'Help', exact: true, selected: true }).waitFor()
      }
      await rail.getByRole('button', { name: screen.help ? 'Hide help' : 'Close', exact: true }).click()
      await page.waitForTimeout(350)
      assert.equal(await page.getByTestId('help-rail').filter({ visible: true }).count(), 0, 'Close hides rail')
      let reopen = page.getByRole('button', { name: label, exact: true })
      if (!await reopen.count()) {
        await page.getByRole('button', { name: 'More page actions', exact: true }).first().click()
        reopen = page.getByRole('menuitem', { name: label, exact: true })
      }
      await reopen.click()
      await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
      assert.deepEqual(errors, [], `${screen.name}: page errors`)
    }
    receipts.push({ screen: screen.name, width, phase: before ? 'before' : 'after', errors })
    console.log(`${before ? 'Captured' : 'Passed'} ${screen.name} ${width}`)
    await context.close()
  }
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify(receipts, null, 2))
} finally { await browser?.close(); await server.stop() }
