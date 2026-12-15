import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { verifyTeamDoorways } from './team-doorways.mjs'
import { verifyDesktopClients } from './desktop-clients.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { cookieName, label, recoveryFixture, teamA, tokenA, tokenB } from './fixtures.mjs'
import { ids } from '../read-cache/menu-fixture.mjs'

const output = resolve(process.env.SELECTED_TEAM_RECOVERY_EVIDENCE_DIR ?? 'e2e/screenshots/selected-team-recovery')
const phase = process.env.SELECTED_TEAM_RECOVERY_PHASE ?? 'all'
assert(['all', 'doorways', 'desktop-links'].includes(phase), 'Unknown selected-team recovery phase')
const scenarios = phase === 'desktop-links' ? [] : phase === 'doorways' ? ['doorways']
  : ['resume', 'startup', 'unavailable', 'forbidden', 'resource', 'generic401', 'doorways']
const results = []
const disk = (page) => page.evaluate(() => Object.keys(localStorage)
  .filter((key) => key.endsWith(':nessie.read-cache.v2')).map((key) => localStorage.getItem(key)).join(''))
const waitSavedB = (page) => page.waitForFunction((text) => Object.keys(localStorage).some((key) =>
  key.endsWith(':nessie.read-cache.v2') && localStorage.getItem(key)?.includes(text)), label(ids.team))
const generation = (page) => page.evaluate(() => window.__nessieContentGeneration)
const resume = (page) => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
const authReceipts = (fixture) => ({ initialRoute: '/projects/directory',
  meCalls: fixture.calls.filter((call) => call.path === '/api/auth/me').length,
  authRequests: fixture.calls.filter((call) => call.path.startsWith('/api/auth/')) })
const countRefresh = (fixture) => fixture.calls.filter((call) => call.path === '/api/auth/refresh').length
const table = (page) => page.getByRole('table').filter({ visible: true })
const row = (page, team) => table(page).getByText(label(team), { exact: true })
const waitCalls = async (page, fixture, predicate) => {
  // Wait on actual HTTP receipt, not elapsed time or an application grant.
  await page.waitForResponse(predicate)
  assert(fixture.calls.length > 0)
}

await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  if (phase !== 'doorways') {
    for (const startup of ['launch', 'concurrent-open', 'failed-read']) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      try {
        await verifyDesktopClients(context, startup)
        results.push({ viewport: 'macos', scenario: startup, passed: true })
      } finally {
        await context.close()
      }
    }
  }
  for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
    for (const scenario of scenarios) {
      const fixture = recoveryFixture({ doorways: scenario === 'doorways' })
      const context = await browser.newContext({ viewport })
      await context.addCookies([{ name: cookieName, value: 'source-A-original', url: ADMIN_URL, httpOnly: true, sameSite: 'Lax' }])
      await context.addInitScript((token) => {
        if (localStorage.getItem('selected-team-fixture-seeded')) return
        localStorage.setItem('selected-team-fixture-seeded', 'true')
        localStorage.setItem('nessie.admin.token', token)
        localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
      }, tokenB)
      await context.route('**/api/**', fixture.respond)
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(120_000)
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('React Router caught')) errors.push(message.text())
      })
      await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage((raw) => {
        if (JSON.parse(String(raw)).type === 'set_subscriptions') socket.send(JSON.stringify({
          type: 'subscribed', scopes: [], snapshot: { agents: [] },
        }))
      }))
      const shot = async (state) => {
        if (name === 'phone' && await page.locator('[data-phone-navigation-viewport]').count()) await waitForStackSettled(page)
        await page.waitForFunction(() => !document.getAnimations().some((animation) =>
          animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity))
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal page overflow')
        await page.screenshot({ path: resolve(output, `${name}-${scenario}-${state}.png`) })
      }
      try {
        await page.goto(`${ADMIN_URL}/projects/directory`, { waitUntil: 'domcontentloaded' })
        assert.equal(await page.locator('script[src="/@vite/client"]').count(), 1)
        await row(page, ids.team).waitFor()
        await waitSavedB(page)
        // Valid member B is not silently narrowed to canonical source A.
        const admittedB = await (await page.waitForFunction(() =>
          typeof window.__nessieContentGeneration === 'string' && window.__nessieContentGeneration)).jsonValue()
        const meResponse = waitCalls(page, fixture, (response) => response.url().endsWith('/api/auth/me') && response.status() === 200)
        await resume(page)
        await meResponse
        assert.equal(countRefresh(fixture), 0)
        assert.equal(await generation(page), admittedB)
        await row(page, ids.team).waitFor()
        await shot('valid-B')

        if (scenario === 'doorways') {
          await verifyTeamDoorways({ page, fixture, name, shot })
          assert.deepEqual(fixture.unexpected, [])
          assert.deepEqual(errors, [])
          results.push({ viewport: name, scenario, passed: true, ...authReceipts(fixture),
            unexpected: fixture.unexpected, caughtErrors: errors })
          continue
        }
        fixture.holdRenewal(scenario === 'unavailable' ? 503 : scenario === 'forbidden' ? 401 : 200)
        fixture.holdA()
        let lateRequest
        if (scenario !== 'startup' && scenario !== 'resource') {
          fixture.holdLate()
          const pending = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/tasks/projects/directory'
            && new URL(request.url()).searchParams.has('cursor'))
          await page.getByRole('button', { name: 'Next page', exact: true }).filter({ visible: true }).click()
          lateRequest = await pending
          await fixture.waitForLate()
          assert(fixture.calls.some((call) => call.authorizedBeforeDenial), 'server admitted old B read before denial')
        }
        fixture.deny(scenario === 'generic401')
        const renewalStarted = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/refresh')
        if (scenario === 'startup') await page.reload({ waitUntil: 'domcontentloaded' })
        else if (scenario === 'resource') {
          await page.getByRole('button', { name: 'Next page', exact: true }).filter({ visible: true }).click()
        } else await resume(page)
        await renewalStarted
        await page.waitForFunction((text) => !document.body.innerText.includes(text), label(ids.team))
        await page.waitForFunction(() => Object.keys(localStorage).every((key) =>
          !key.endsWith(':nessie.read-cache.v2') || !localStorage.getItem(key)?.includes('Selected B project')))
        assert.equal(countRefresh(fixture), 1, 'one canonical renewal is pending')
        if (scenario !== 'startup') assert.notEqual(await generation(page), admittedB)
        assert(!(await disk(page)).includes(label(ids.team)))
        assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token')), tokenB,
          'withdrawal must retain the renewable credential until refresh verdict')
        assert.equal(await row(page, teamA).count(), 0, 'no A content before A proof')
        await shot('renewal-held-no-content')
        fixture.releaseLate()
        let lateReceipt = null
        if (lateRequest) {
          const response = await lateRequest.response()
          if (response) await response.finished()
          lateReceipt = response ? `HTTP ${response.status()}` : lateRequest.failure()?.errorText
          assert(lateReceipt, 'late B request must actually finish or abort before no-revival proof')
          if (response) assert.equal(response.status(), 200, 'captured authorized old B read is not a new refusal')
        }
        // Inspect the late callback while A proof is still held, before A apply could clear anything.
        assert(!(await page.locator('body').innerText()).includes(label(ids.team)))
        assert(!(await disk(page)).includes(label(ids.team)))
        assert.equal(await row(page, teamA).count(), 0)
        const unavailableResponse = scenario === 'unavailable'
          ? page.waitForResponse((response) => response.url().endsWith('/api/auth/refresh') && response.status() === 503)
          : null
        fixture.releaseRenewal()
        if (scenario === 'forbidden') {
          await page.waitForFunction(() => localStorage.getItem('nessie.admin.token') === null)
          assert.equal(await table(page).count(), 0)
          await shot('refused-source-no-content')
        } else if (scenario === 'unavailable') {
          await unavailableResponse
          assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token')), tokenB)
          assert((await context.cookies()).some((cookie) => cookie.name === cookieName && cookie.value === 'rotated-A'))
          assert.equal(await table(page).count(), 0)
          assert(!(await disk(page)).includes(label(ids.team)))
          await shot('unavailable-source-no-content')
          // Restored upstream proof uses the same existing browser-resume path.
          fixture.holdRenewal()
          const retryStarted = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/refresh')
          await resume(page)
          await retryStarted
          fixture.releaseRenewal()
        }
        if (scenario !== 'forbidden') {
          await page.waitForFunction((token) => localStorage.getItem('nessie.admin.token') === token, tokenA)
          assert.equal(await row(page, teamA).count(), 0, 'A payload alone does not fabricate loaded content')
          fixture.releaseA()
          await row(page, teamA).waitFor()
          assert(!(await page.locator('body').innerText()).includes(label(ids.team)))
          assert(!(await disk(page)).includes(label(ids.team)))
          assert.equal(countRefresh(fixture), scenario === 'unavailable' ? 2 : 1)
          await shot('only-A-restored')
        }
        assert.deepEqual(fixture.unexpected, [])
        assert.deepEqual(errors, [])
        results.push({ viewport: name, scenario, passed: true, ...authReceipts(fixture),
          refreshCalls: countRefresh(fixture), lateReceipt,
          unexpected: fixture.unexpected, caughtErrors: errors })
      } catch (error) {
        await shot('failure').catch(() => undefined)
        results.push({ viewport: name, scenario, passed: false, ...authReceipts(fixture), error: String(error),
          refreshCalls: countRefresh(fixture), unexpected: fixture.unexpected, caughtErrors: errors })
        await writeFile(resolve(output, 'browser-results.json'), JSON.stringify({ phase, complete: false, results }, null, 2))
        console.error(JSON.stringify({ viewport: name, scenario, calls: fixture.calls,
          unknown: fixture.unexpected, errors, url: page.url() }))
        throw error
      } finally {
        fixture.releaseLate(); fixture.releaseRenewal(); fixture.releaseA()
        await context.close()
      }
    }
  }
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify({ phase, complete: true, results }, null, 2))
  console.log(`Selected-team recovery: ${results.length} scenarios passed; ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
