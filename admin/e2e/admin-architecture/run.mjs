import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const words = JSON.parse(await readFile(new URL('../../src/i18n/locales/en-GB/operations.json', import.meta.url)))
const output = process.env.ADMIN_ARCHITECTURE_EVIDENCE_DIR
if (!output) throw new Error('Set ADMIN_ARCHITECTURE_EVIDENCE_DIR to a durable external directory')
await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    let superAdmin = true
    let invalidTeam = false
    let invalidHealth = false
    let reads = 0
    const errors = []
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      hasTouch: width === 390, reducedMotion: 'reduce' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'architecture-fixture')
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'imported', token: 'architecture-fixture' }))
      localStorage.setItem('nessie.read-cache.v1', JSON.stringify({ email: 'obsolete@example.test' }))
      localStorage.setItem('nessie.content.v1:retired-account:nessie.read-cache.v1', '{"role":"owner"}')
    })
    const shell = createSidebarMenuFixtures({ session: (me) => ({ ...me, user: { ...me.user, superAdmin } }) })
    const team = { id: ids.team, projectId: ids.delivery, projectIds: [ids.delivery], name: 'Managed product team',
      createdAt: '2026-10-16T12:00:00Z', memberCount: 2, externallyManaged: true, callProvider: 'jitsi',
      callProviderAvailability: { jitsi: true, google_meet: false, microsoft_teams: false } }
    await context.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/teams') return route.fulfill({ json: { data: [invalidTeam
        ? { ...team, callProviderAvailability: undefined } : team] } })
      if (path === '/api/ops/health') {
        reads += 1
        const health = { worker: { status: 'up', activeRunners: 2, lastHeartbeatAt: null, heartbeatAgeSeconds: 1 },
          queue: { pending: 5, processing: 1, done: 20, dead: 1 },
          deadJobs: [{ id: 'job', topic: 'Architecture verification job', attempt: 1, maxAttempts: 2,
            errorMessage: 'A provider request failed', enqueuedAt: '2026-10-16T12:00:00Z' }],
          deadLetters: { count: 0, recent: [] }, rateLimit: {
            deploymentWide: { available: true, source: 'rate_limit_buckets', buckets: [] },
            thisInstance: { bootedAt: '2026-10-16T12:00:00Z', checks: 10, limited: 0, storeErrors: 0, limitedByBucket: {} },
          } }
        return route.fulfill({ json: { data: invalidHealth ? { worker: {} } : health } })
      }
      return shell.respond(route)
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    const teamPath = `${ADMIN_URL}/admin/teams/${ids.team}`
    await page.goto(teamPath)
    const select = page.locator('select:has(option[value="jitsi"])')
    await select.waitFor()
    assert.equal(await select.inputValue(), 'jitsi')
    assert.equal(await select.locator('option[value="google_meet"]').isDisabled(), true)
    await page.getByRole('heading', { name: 'Team avatar', exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `team-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.reload()
    await select.waitFor()
    assert.equal(await select.inputValue(), 'jitsi')
    const cache = await page.evaluate(() => Object.entries(localStorage)
      .filter(([key]) => key.includes('read-cache')))
    assert.equal(cache.some(([key]) => key.endsWith('nessie.read-cache.v1')), false)
    assert.equal(cache.some(([, value]) => /Managed product team|obsolete@example/.test(value)), false)
    invalidTeam = true
    await page.reload()
    await page.getByText(words.adminPages.teamsLoadFailed, { exact: false }).last().waitFor()
    assert.equal(await select.count(), 0, 'malformed teams never render fabricated call availability')
    invalidTeam = false
    await page.goto(`${ADMIN_URL}/admin/advanced/health`)
    await page.getByText('Architecture verification job', { exact: true }).waitFor()
    const before = reads
    await Promise.all([page.waitForResponse((response) => new URL(response.url()).pathname === '/api/ops/health'),
      page.getByRole('button', { name: 'Refresh', exact: true }).click()])
    assert.ok(reads > before)
    await page.screenshot({ path: resolve(output, `ops-${width}.png`), fullPage: true, animations: 'disabled' })
    invalidHealth = true
    await page.reload()
    await page.getByText(words.health.loadFailed, { exact: false }).waitFor()
    invalidHealth = false
    superAdmin = false
    const beforeDenied = reads
    await page.reload()
    await page.getByText('Instance super-admin access required', { exact: true }).waitFor()
    assert.equal(reads, beforeDenied, 'an organisation manager cannot issue instance telemetry reads')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${width}: live team contract/reload, legacy cleanup, Ops refresh/malformed/refusal`)
  }
} finally { await browser?.close(); await stopProcess(admin) }
