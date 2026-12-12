import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { MeResponseSchema } from '../../../packages/schemas/dist/identity.js'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createTabletNavigationFixtures } from './tablet-sidebar-fixtures.mjs'

const output = join(homedir(), '.nessie/testing/startup-appearance')
const evidence = process.env.STARTUP_APPEARANCE_EVIDENCE
await mkdir(output, { recursive: true })
const server = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const deferred = () => {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}
try {
  await warmAdmin(browser, '/admin/agents')
  for (const [width, serverChoice, expectedFont] of evidence
    ? [[1366, 'forest', '18px'], [390, 'forest', '18px']]
    : [[1366, 'forest', '18px'], [390, 'team-default', '18px'], [1366, null, '16px'],
      [1366, 'custom:78000000-0000-4000-8000-000000000099', '18px']]) {
    const heading = serverChoice === null ? 'Agenti' : 'Agents'
    const removedCustom = serverChoice?.startsWith('custom:')
    const expectedTheme = removedCustom ? 'nessie' : 'forest'
    const base = createTabletNavigationFixtures()
    let snapshot
    const fakeRequest = { url: () => `${adminUrl}/api/auth/me`, method: () => 'GET',
      headers: () => ({}), postData: () => null, postDataJSON: () => null }
    await base.respond({ fulfill: (options) => { snapshot = JSON.parse(options.body).data } }, fakeRequest)
    snapshot.user.preferences = { theme: 'midnight', fontScale: 'small' }
    snapshot.auth.providerType = 'uoa'
    snapshot = MeResponseSchema.parse(snapshot)
    const live = deferred()
    const themes = deferred()
    const organization = deferred()
    const calls = []
    let appearanceUnavailable = serverChoice === 'team-default'
    const fixture = { respond: async (route, request) => {
      const path = new URL(request.url()).pathname
      calls.push(path)
      if (path === '/api/auth/me') {
        await live.promise
        return route.fulfill({ json: { data: { ...snapshot,
          user: { ...snapshot.user, preferences: serverChoice
            ? { theme: serverChoice, fontScale: 'large' } : { language: 'cs' } } } } })
      }
      if (path === '/api/v1/identity/themes') {
        await themes.promise
        if (appearanceUnavailable) return route.fulfill({ status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Fixture appearance outage' } } })
        return route.fulfill({ json: { data: { themes: [], effectiveDefault: removedCustom ? 'organization' : 'forest',
          organizationDefault: null, teamDefault: null, canManageOrganization: false, canManageTeam: false } } })
      }
      if (path === '/api/v1/identity/organizations/current') await organization.promise
      if (/^\/api\/v1\/identity\/users\/[^/]+\/avatar$/.test(path)) return route.fulfill({ contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="green"/></svg>' })
      return base.respond(route, request)
    } }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const token = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.fixture`
    const binding = createHash('sha256').update(JSON.stringify([new URL(adminUrl).origin, null, token])).digest('hex')
    await context.addInitScript(({ token, snapshot, binding }) => {
      localStorage.setItem('nessie.admin.token', token)
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
      localStorage.setItem('nessie.admin.session-snapshot', JSON.stringify({ version: 1, binding, me: snapshot }))
      localStorage.setItem('nessie.theme.choice', 'system')
      localStorage.setItem('nessie.theme.applied', 'midnight')
      localStorage.setItem('nessie.fontScale', 'small')
      window.__nessieNativeShell = { platform: 'ios', formFactor: 'ipad', navigation: 'sidebar', tabletToolbar: true }
      window.__appearanceMessages = []
      window.__appearanceFrames = []
      window.ReactNativeWebView = { postMessage: (raw) => window.__appearanceMessages.push(JSON.parse(raw)) }
      const frame = () => {
        if (document.querySelector('.admin-frame')) window.__appearanceFrames.push({
          theme: document.documentElement.dataset.theme, font: getComputedStyle(document.documentElement).fontSize,
          language: document.documentElement.lang })
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { token, snapshot, binding })
    try {
      const sessionRequested = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/me')
      const themeRequested = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/identity/themes')
      await page.goto(`${adminUrl}/admin/agents`)
      await sessionRequested
      if (evidence) {
        if (evidence === 'before') await themeRequested
        themes.resolve()
        organization.resolve()
        if (evidence === 'before') await page.locator('.admin-frame').waitFor()
        else await page.locator('html[data-appearance="pending"]').waitFor()
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        await page.screenshot({ path: join(output, `${evidence}-startup-${width}.png`) })
        live.resolve()
        await page.getByRole('heading', { name: heading, exact: true }).waitFor()
        continue
      }
      assert.equal(await page.getByRole('heading', { name: heading, exact: true }).count(), 0)
      assert.ok(!calls.includes('/api/v1/identity/themes') && !calls.includes('/api/v1/identity/organizations/current'),
        'appearance requests must use the reconciled account and team')
      assert.ok(!calls.includes('/api/v1/agents'), 'screen data must wait behind appearance')
      assert.ok(!calls.some((path) => /^\/api\/v1\/identity\/users\/[^/]+\/avatar$/.test(path)),
        'authenticated pictures must wait for the reconciled session too')
      const liveResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/me')
      live.resolve()
      await liveResponse
      await themeRequested
      if (serverChoice !== 'forest') {
        assert.equal(await page.getByRole('heading', { name: heading, exact: true }).count(), 0)
        await page.screenshot({ path: join(output, `pending-${width}-${serverChoice}.png`) })
        themes.resolve()
        if (appearanceUnavailable) {
          const retry = page.getByRole('button', { name: 'Try again', exact: true })
          await retry.waitFor({ timeout: 30_000 })
          assert.equal(await page.getByRole('heading', { name: heading, exact: true }).count(), 0)
          await page.screenshot({ path: join(output, `unavailable-${width}.png`) })
          appearanceUnavailable = false
          await retry.click()
        }
      }
      if (removedCustom) {
        assert.equal(await page.getByRole('heading', { name: heading, exact: true }).count(), 0)
        organization.resolve()
      }
      // A built-in choice does not wait for unrelated organization metadata.
      await page.getByRole('heading', { name: heading, exact: true }).waitFor()
      await page.waitForFunction(() => window.__appearanceMessages.some((message) =>
        message.type === 'nessie:account' && message.userAvatarUrl?.startsWith('data:image/svg+xml;base64,')))
      await page.waitForFunction(() => window.__appearanceFrames.length > 1)
      const frames = await page.evaluate(() => window.__appearanceFrames)
      assert.ok(frames.length > 0)
      assert.ok(frames.every((frame) => frame.theme === expectedTheme && frame.font === expectedFont),
        JSON.stringify(frames))
      if (serverChoice === null) assert.ok(frames.every((frame) => frame.language === 'cs'), JSON.stringify(frames))
      assert.ok(!calls.includes('/api/auth/me/preferences'), 'stale local names must not overwrite account preferences')
      const blobs = await page.evaluate(() => window.__appearanceMessages.filter((message) =>
        message.type === 'nessie:account' && message.userAvatarUrl?.startsWith('blob:')))
      assert.deepEqual(blobs, [])
      await page.screenshot({ path: join(output, `ready-${width}.png`) })
      themes.resolve()
      organization.resolve()
    } catch (error) {
      console.error({ calls, text: await page.locator('body').innerText() })
      await page.screenshot({ path: join(output, 'failure.png') })
      throw error
    } finally { live.resolve(); themes.resolve(); organization.resolve(); await context.close() }
  }
  console.log(`Startup appearance and UOA avatar bridge passed: ${output}`)
} finally { await browser.close(); await server.stop() }
