import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { agents, channels } from '../read-cache/menu-fixture.mjs'
import { sidebar } from '../read-cache/fixtures.mjs'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'
import { openNativeCacheContext, waitForNativeCache } from './browser.mjs'
import { serveAdminCache } from './server.mjs'

const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const results = []
const names = ['CTO', 'Jakub Rafaj', 'General', 'Planning']
const boundaries = ['/api/auth/me', '/api/v1/messaging/channels', '/api/v1/agents', '/api/v1/identity/users', '/api/v1/messaging/favorites']
const directoryPaths = boundaries.filter((path) => path !== '/api/auth/me')
const until = async (condition) => {
  const deadline = Date.now() + 10_000
  while (!condition() && Date.now() < deadline) await delay(10)
  assert(condition(), 'the expected live HTTP requests reached their held boundaries')
}
await mkdir(output, { recursive: true })
for (const [variant, directory] of Object.entries({
  baseline: process.env.NATIVE_ADMIN_CACHE_BASELINE_DIST,
  final: process.env.NATIVE_ADMIN_CACHE_DIST,
})) {
  assert(directory, `missing ${variant} compiled bundle`)
  for (const [device, options] of Object.entries({
    desktop: { viewport: { width: 1280, height: 800 }, formFactor: 'ipad' },
    phone: { viewport: { width: 390, height: 844 }, formFactor: 'phone' },
  })) {
    const fixture = await serveAdminCache({ directory, port: resolveAdminPort(), latencyMs: 0 })
    const holdDirectories = () => directoryPaths.forEach((path) => fixture.holdPath(path))
    const releaseDirectories = () => directoryPaths.forEach((path) => fixture.releasePath(path))
    fixture.fixture().setFavorites([
      { targetId: agents[0].id, targetType: 'agent', createdAt: '2026-11-06T00:00:00.000Z' },
      { targetId: sidebar.personId, targetType: 'user', createdAt: '2026-11-06T00:00:00.000Z' },
      { targetId: channels[0].id, targetType: 'channel', createdAt: '2026-11-06T00:00:00.000Z' },
    ])
    const profile = resolve(output, `${variant}-${device}-profile`)
    let context
    let page
    const errors = []
    const launch = async () => {
      context = await openNativeCacheContext(profile, options)
      await context.addInitScript((agentIds) => {
        document.cookie = 'nessie.admin.projectsCollapsed=0;path=/'
        document.cookie = 'nessie.admin.starredCollapsed=0;path=/'
        localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
          JSON.stringify(Object.fromEntries(agentIds.map((id) => [id, false]))))
      }, agents.map((agent) => agent.id))
      page = context.pages()[0]
      page.setDefaultTimeout(20_000)
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('React Router caught')) errors.push(message.text())
      })
    }
    const label = (name) => page.locator('[data-sidebar-menu="channels"]')
      .getByText(name, { exact: true }).filter({ visible: true }).first()
    const snapshot = async () => Object.fromEntries(await Promise.all(names.map(async (name) =>
      [name, await label(name).isVisible()])))
    try {
      await launch()
      await page.goto(`${fixture.origin}/channels`, { waitUntil: 'domcontentloaded' })
      for (const name of names) await label(name).waitFor()
      const release = await page.locator('meta[name="nessie-admin-release"]').getAttribute('content')
      await waitForNativeCache(page, release)
      await page.waitForFunction(() => Object.keys(localStorage).some((key) =>
        key.endsWith(':nessie.read-cache.v2') && localStorage.getItem(key).includes('"favorites"')))
      await context.close(); context = undefined

      fixture.resetRequests(); fixture.holdSession(); holdDirectories()
      const started = performance.now()
      await launch()
      await page.goto(`${fixture.origin}/channels`, { waitUntil: 'domcontentloaded' })
      await label('Delivery').waitFor()
      if (variant === 'final') for (const name of names) await label(name).waitFor()
      const launchToNavigationMs = variant === 'final' ? performance.now() - started : null
      await until(() => boundaries.every((path) => fixture.requests.some((request) => request.path === path))
        && ['visible', 'all'].every((scope) => fixture.requests.some((request) => request.scope === scope)))
      const restored = await snapshot()
      const capturedAt = Date.now()
      const held = fixture.requests.filter((request) => boundaries.includes(request.path) && !request.finishedAt)
        .map((request) => ({ ...request }))
      assert(boundaries.every((path) => held.some((request) => request.path === path)), 'all live sources remain held')
      assert(['visible', 'all'].every((scope) => held.some((request) => request.scope === scope)),
        'both canonical agent lists remain held')
      if (variant === 'final') assert(Object.values(restored).every(Boolean), JSON.stringify(restored))
      else assert(!restored.General && !restored.Planning && !restored['Jakub Rafaj'], JSON.stringify(restored))
      await page.screenshot({ path: resolve(output, `${device}-${variant}-held.png`) })
      results.push({ variant, device, release, engine: context.browser().version(), launchToNavigationMs,
        restored, capturedAt, held,
        staticRequests: fixture.requests.filter((request) => !request.api).map((request) => ({ ...request })) })

      if (variant === 'final') {
        // The six held HTTP/1 reads fill Chromium's per-origin connection pool.
        // The cache proof above is complete; let favourites free one socket for
        // the ordinary authorised DM lookup, while the people read stays held.
        fixture.releasePath('/api/v1/messaging/favorites')
        await until(() => fixture.requests.some((request) => request.path === '/api/v1/messaging/favorites' && request.finishedAt))
        await label('Jakub Rafaj').click()
        await page.waitForURL(`**/channels/${sidebar.personDmId}`, { waitUntil: 'domcontentloaded' })
        assert(!fixture.requests.some((request) => request.path === '/api/v1/identity/users' && request.finishedAt),
          'the saved entry opens its ordinary destination before the live directory returns')
      }
      fixture.releaseSession(); releaseDirectories()
      await until(() => boundaries.every((path) => fixture.requests.some((request) =>
        request.path === path && request.finishedAt)))
      if (variant === 'final') {
        await page.goto(`${fixture.origin}/channels`, { waitUntil: 'domcontentloaded' })
        await label('Jakub Rafaj').waitFor()
        fixture.fixture().refuseUsers()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await until(() => fixture.requests.some((request) => request.path === '/api/v1/identity/users' && request.status === 403))
        await label('Jakub Rafaj').waitFor({ state: 'hidden' })
        await page.waitForFunction(() => Object.keys(localStorage).every((key) =>
          !key.endsWith(':nessie.read-cache.v2') || !JSON.parse(localStorage.getItem(key)).entries
            .some((entry) => entry.key[0] === 'users' && entry.key[1] === 'navigation')))
        results.push({ variant, device, scenario: 'live directory refusal retires the saved person', passed: true })
        fixture.resetRequests(); fixture.fixture().switchUser(); holdDirectories()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await until(() => fixture.requests.some((request) => request.path === '/api/auth/me' && request.finishedAt))
        for (const name of names) await label(name).waitFor({ state: 'hidden' })
        assert(fixture.requests.some((request) => request.path === '/api/v1/messaging/channels' && !request.finishedAt),
          'the replacement account has no live channel rows yet')
        results.push({ variant, device,
          scenario: 'account switch clears saved navigation before new reads answer', passed: true })
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.fixture().unexpected, [])
      assert(held.every((request) => !request.finishedAt && request.bytes === 0),
        'captured held-request evidence stays unchanged after live responses and account changes')
      await writeFile(resolve(output, 'navigation-results.json'), JSON.stringify(results, null, 2))
      process.stdout.write(`${JSON.stringify({ variant, device, restored, launchToNavigationMs })}\n`)
    } catch (error) {
      await page?.screenshot({ path: resolve(output, `${variant}-${device}-failure.png`) }).catch(() => undefined)
      await writeFile(resolve(output, `${variant}-${device}-failure.json`), JSON.stringify({ error: String(error),
        requests: fixture.requests, unexpected: fixture.fixture().unexpected,
        text: await page?.locator('body').innerText().catch(() => ''), errors }, null, 2))
      throw error
    } finally {
      fixture.releaseSession(); releaseDirectories()
      await context?.close(); await fixture.close()
    }
  }
}
