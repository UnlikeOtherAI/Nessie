import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const AUTHOR = '74000000-0000-4000-8000-000000000001'
const STALE = '74000000-0000-4000-8000-000000000002'
const LOCAL = '74000000-0000-4000-8000-000000000003'
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>'
const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/historical-authors')
const server = await startAdmin({ reuseExisting: false }), browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const modes = process.env.HISTORICAL_AUTHOR_MODES?.split(',') ?? ['active', 'named', 'local']
  for (const width of [1280, 390]) for (const mode of modes) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', reducedMotion: 'reduce' })
    try {
      const page = await context.newPage(), staleReads = [], bffReads = [], dmTargets = [], errors = []
      page.on('pageerror', (error) => { errors.push(error.message); console.error('Fixture page error:', error.message) })
      context.on('request', (request) => {
        if (request.url().includes('stale-author.example') || request.url().includes(`/attachments/${STALE}`)) {
          staleReads.push(request.url())
        }
      })
      await context.route('https://stale-author.example/**', (route) => route.fulfill({ status: 204 }))
      await context.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === `/api/users/${AUTHOR}/avatar`) {
          bffReads.push(path)
          return mode === 'local' ? route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } })
            : route.fulfill({ contentType: 'image/svg+xml', body: svg })
        }
        if (path === `/api/attachments/${LOCAL}` || path === `/api/attachments/${STALE}`) {
          return route.fulfill({ contentType: 'image/svg+xml', body: svg })
        }
        if (path.startsWith('/api/dm/')) {
          dmTargets.push(path)
          return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Conversation unavailable' } } })
        }
        return route.fulfill({ json: { data: [] } })
      })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=historical-authors&author=${mode}`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const row = page.locator('.admin-msg-row').filter({ hasText: 'Historical human words.' })
      const label = mode === 'named' ? 'Bývalý člen 🍵' : mode === 'local' ? 'Local author' : 'Unknown user'
      await row.getByRole('button', { name: label, exact: true }).waitFor().catch(async (error) => {
        console.error('Author fixture body:', await page.locator('body').innerText())
        await page.screenshot({ path: resolve(output, `${width}-${mode}-failure.png`) })
        throw error
      })
      const loadedImage = (scope) => scope.locator('img').evaluateAll((images) =>
        images.some((image) => image.complete && image.naturalWidth > 0))
      let bffBeforeRevocation = 0
      if (mode !== 'named') {
        await page.waitForFunction(() => [...document.querySelectorAll('.admin-msg-row img')]
          .some((image) => image.complete && image.naturalWidth > 0))
        assert(await loadedImage(row), 'An active unnamed or local author keeps its real image')
      }
      if (mode === 'active') {
        await page.screenshot({ path: resolve(output, `${width}-active-available.png`), animations: 'disabled' })
      }
      await row.getByRole('button', { name: label, exact: true }).click()
      const drawer = page.getByRole('dialog')
      await drawer.getByRole('heading', { name: label, exact: true }).waitFor()
      await page.waitForFunction(() => document.getAnimations().every((animation) =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      if (mode === 'active') {
        await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] img')]
          .some((image) => image.complete && image.naturalWidth > 0))
        await drawer.evaluate((element) => { window.__selectedAuthorDrawer = element })
        bffBeforeRevocation = bffReads.length
        await page.evaluate(() => window.dispatchEvent(new Event('historical-author-unavailable')))
        await row.locator('img').waitFor({ state: 'detached' })
        await drawer.locator('img').waitFor({ state: 'detached' }).catch(async (error) => {
          await page.screenshot({ path: resolve(output, `${width}-open-drawer-revocation-before-fix.png`) })
          throw error
        })
        assert(await drawer.evaluate((element) => element === window.__selectedAuthorDrawer),
          'The same drawer remains open while the admitted author changes')
      }
      assert.equal(await drawer.getByText('Stale directory', { exact: true }).count(), 0)
      if (mode !== 'local') {
        assert.equal(await drawer.locator('img').count(), 0)
        assert.equal(await drawer.getByText('stale-directory@example.test', { exact: true }).count(), 0)
        assert.deepEqual(staleReads, [], 'Revoked canonical author never revives URL, attachment or roster image')
        if (mode === 'named') assert.deepEqual(bffReads, [], 'An unavailable author is not sent to the BFF')
        else assert.equal(bffReads.length, bffBeforeRevocation,
          'Revocation and its drawer do not ask the BFF for another image')
      }
      assert.deepEqual(dmTargets, [`/api/dm/${AUTHOR}`], 'Existing author doorway retains the stable author ID')
      assert.deepEqual(errors, [])
      await page.screenshot({ path: resolve(output, `${width}-${mode}-author-drawer.png`), animations: 'disabled' })
    } finally { await context.close() }
  }
  console.log(`Historical author feed/drawer checks passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
