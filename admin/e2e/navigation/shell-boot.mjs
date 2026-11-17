import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { withShellBoot } from './lib/shell-boot-composer.mjs'
import { ADMIN_URL as adminUrl, adminMode } from './lib/config.mjs'
import { startAdmin, stopProcess } from './lib/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createTabletNavigationFixtures } from './tablet-sidebar-fixtures.mjs'
import { shellBootFixture } from './shell-boot-fixture.mjs'
import { createAdminProxy } from '../tenant-handoff/admin-proxy.mjs'

const seededPaths = ['/api/auth/me', '/api/organizations/current', '/api/themes',
  '/api/billing/access', '/api/hosts/team', '/api/site-agent/pilot']
assert.equal(adminMode(), 'preview', 'request counts require a production bundle, without StrictMode')
const server = await startAdmin({ reuseExisting: false })
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  for (const [width, paymentHeld, choice, hosted, memberFailure] of [[1366, false, 'forest'], [390, false, 'forest'],
    [1366, true, 'forest'], [390, true, 'team-default'], [1366, false, 'forest', true],
    [1366, false, 'forest', false, true]]) {
    const base = createTabletNavigationFixtures()
    const calls = []
    let release
    const held = new Promise((resolve) => { release = resolve })
    let releaseHost
    const hostHeld = new Promise((resolve) => { releaseHost = resolve })
    let releaseContent
    const contentHeld = new Promise((resolve) => { releaseContent = resolve })
    const capture = async (path) => {
      let value
      await base.respond({ fulfill: (options) => {
        value = options.json?.data ?? JSON.parse(options.body).data
      } }, { url: () => `${adminUrl}${path}`, method: () => 'GET', headers: () => ({}),
        postData: () => null, postDataJSON: () => null })
      return value
    }
    const me = await capture('/api/auth/me')
    me.user.preferences = { theme: choice, fontScale: 'large' }
    if (paymentHeld || hosted) me.auth.providerType = 'uoa'
    if (hosted) me.uoaTeams = [{ organizationId: 'external-org', teamId: 'design', label: 'Design', active: true }]
    const boot = shellBootFixture(me, { themes: await capture('/api/themes') })
    if (hosted) boot.tenantTeam.team = { externalOrgId: 'external-org', externalTeamId: 'design' }
    if (memberFailure) {
      delete boot.siteAgentPilot
      boot.refusals = { siteAgentPilot: { status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } }
    }
    if (paymentHeld) {
      boot.billingAccess.access = { allowed: false, status: 'payment_required', deadline: null }
      boot.billingAccess.consumables.available = false
      const refusal = { status: 402, code: 'BILLING_ACCESS_REQUIRED',
        message: 'Nessie is paused for this organisation. Ask an organisation admin to restore access.' }
      delete boot.themes
      delete boot.tenantTeam
      delete boot.siteAgentPilot
      boot.refusals = { themes: refusal, tenantTeam: refusal, siteAgentPilot: refusal }
    }
    const fixture = { respond: async (route, request) => {
      const path = new URL(request.url()).pathname
      const call = { path, authenticated: Boolean(request.headers().authorization), answered: false }
      calls.push(call)
      if (hosted && path === '/api/hosts/resolve') {
        await hostHeld
        return route.fulfill({ json: { data: { kind: 'organisation', signInOrigin: 'https://acme.nessie.test',
          organisation: { externalOrgId: 'external-org', name: 'Acme', slug: 'acme', iconUrl: null, theme: null } } } })
      }
      if (path === '/api/shell/boot') {
        await held
        call.answered = true
        return route.fulfill({ json: { data: boot } })
      }
      // Shell and page reads may start after boot, but none of their answers
      // can be a prerequisite for the first content paint.
      if (call.authenticated) await contentHeld
      call.answered = true
      return base.respond(route, request)
    } }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    if (hosted) {
      const proxy = createAdminProxy(context)
      await context.route('https://acme.nessie.test/**', (route, request) =>
        new URL(request.url()).pathname.startsWith('/api/') ? fixture.respond(route, request) : proxy(route))
    }
    try {
      const bootRequested = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/shell/boot')
      const hostRequested = hosted
        ? page.waitForRequest((request) => new URL(request.url()).pathname === '/api/hosts/resolve') : null
      await page.goto(hosted ? 'https://acme.nessie.test/design/admin/agents' : `${adminUrl}/admin/agents`)
      await bootRequested
      if (hosted) await hostRequested
      assert.equal(await page.getByRole('heading', { name: 'Agents', exact: true }).count(), 0)
      assert.deepEqual(calls.filter((call) => call.authenticated).map((call) => call.path), ['/api/shell/boot'])
      const bootAnswered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/shell/boot')
      release()
      await bootAnswered
      releaseHost()
      if (paymentHeld && choice === 'team-default') {
        await page.getByRole('button', { name: 'Try again', exact: true }).waitFor()
        assert.equal(await page.locator('html').getAttribute('data-appearance'), 'pending')
        assert.equal(await page.locator('.admin-frame').count(), 0)
      } else {
        if (paymentHeld) await page.getByTestId('billing-access-hold').waitFor()
        else await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'forest')
      }
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))
      assert.deepEqual(calls.filter((call) => call.authenticated && call.answered).map((call) => call.path),
        ['/api/shell/boot'], 'first content paints with only the boot authenticated answer')
      assert.deepEqual(calls.filter((call) => seededPaths.includes(call.path)), [])
      releaseContent()
      await page.waitForTimeout(1000)
      assert.deepEqual(calls.filter((call) => seededPaths.includes(call.path)), [])
      assert.equal(calls.filter((call) => call.path === '/api/shell/boot').length, 1)
      assert.deepEqual(errors, [])
      console.log(`Shell boot ${width}px held=${paymentHeld} theme=${choice}: 1 authenticated startup read, 0 seeded endpoint reads`)
    } catch (error) {
      console.error({ width, paymentHeld, hosted, memberFailure, calls, errors })
      throw error
    } finally { release(); releaseHost(); releaseContent(); await context.close() }
  }
} finally { await browser.close(); await stopProcess(server) }
