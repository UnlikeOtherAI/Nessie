import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from './lib/config.mjs'
import { startAdmin, stopProcess } from './lib/servers.mjs'
import { waitForStackSettled } from './lib/freeze.mjs'
import { createReadCacheFixtures } from '../read-cache/fixtures.mjs'

const evidenceDir = process.env.NESSIE_TRIGGER_EVIDENCE_DIR
assert.ok(evidenceDir && isAbsolute(evidenceDir), 'NESSIE_TRIGGER_EVIDENCE_DIR must be an absolute external path')
const output = resolve(evidenceDir)
const outside = relative(REPO_ROOT, output)
assert.ok(outside === '..' || outside.startsWith(`..${sep}`) || isAbsolute(outside),
  'Screenshot evidence must live outside the checkout')
const before = process.env.NESSIE_TRIGGER_MODE === 'before'
const triggerId = '44444444-4444-4444-8444-444444444444'
const detailPath = `/admin/automations/triggers/${triggerId}`
const trigger = {
  id: triggerId, name: 'Delivery review', description: 'Review completed deliveries.',
  type: 'manual', status: 'active', enabled: true, config: {},
  createdAt: '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z',
}
const incoming = { navigationAudit: { origin: '/projects/directory', marker: 'legacy-trigger-context' } }
const results = []
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const fixture = createReadCacheFixtures({ navigationStyle: 'classic' })
    const context = await browser.newContext({
      viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB', reducedMotion: 'reduce',
    })
    await context.addInitScript(({ incoming }) => {
      localStorage.setItem('nessie.admin.token', 'navigation-eval')
      localStorage.setItem('nessie.theme.choice', 'nebula')
      localStorage.setItem('nessie.theme.applied', 'nebula')
      // A legacy bookmark can arrive with history context supplied by its caller.
      if (location.search.includes('trigger=')) history.replaceState({
        ...history.state, usr: incoming, key: 'legacy-trigger-entry',
      }, '')
    }, { incoming })
    await context.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/v1/workflows/triggers') return route.fulfill({ json: { data: [trigger] } })
      if (path === `/api/v1/workflows/triggers/${triggerId}`) return route.fulfill({ json: { data: trigger } })
      if (path.startsWith(`/api/v1/workflows/triggers/${triggerId}/`)) return route.fulfill({
        json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } },
      })
      return fixture.respond(route)
    })
    const page = await context.newPage()
    page.setDefaultTimeout(120_000)
    const errors = []
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.location().url, message.text()) })
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(error) })
    page.on('response', async (response) => {
      if (response.status() >= 500) console.error(response.url(), await response.text().catch(() => '[response body unavailable]'))
    })
    const screenshot = async (state) => {
      await waitForStackSettled(page)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ animations: 'disabled', caret: 'hide', path: resolve(output, `${width}-${state}.png`) })
    }
    await page.goto(`${ADMIN_URL}/projects/directory`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'All projects', exact: true }).last().waitFor()
    await screenshot('origin')
    const lengthBefore = await page.evaluate(() => history.length)
    await page.goto(`${ADMIN_URL}/admin/automations?trigger=${triggerId}`, { waitUntil: 'domcontentloaded' })
    await page.waitForURL(`**${detailPath}`)
    await page.getByRole('heading', { name: trigger.name, exact: true }).last().waitFor()
    await page.getByText('No deliveries yet.', { exact: true }).last().waitFor()
    await screenshot('canonical-detail')
    const observed = await page.evaluate(() => ({ state: history.state?.usr, length: history.length }))
    assert.equal(observed.length, lengthBefore + 1, 'automatic redirect must replace the legacy entry')
    assert.deepEqual(observed.state ?? null, before ? null : incoming)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: trigger.name, exact: true }).last().waitFor()
    await page.getByText('No deliveries yet.', { exact: true }).last().waitFor()
    assert.deepEqual(await page.evaluate(() => history.state?.usr ?? null), before ? null : incoming)
    await screenshot('reloaded-detail')
    await page.goBack({ waitUntil: 'domcontentloaded' })
    await page.waitForURL('**/projects/directory')
    await page.getByRole('heading', { name: 'All projects', exact: true }).last().waitFor()
    await screenshot('back-to-origin')
    assert.deepEqual(errors, [])
    results.push({ width, mode: before ? 'before' : 'after', observed, passed: true })
    await context.close()
  }
  await writeFile(resolve(output, 'verification.json'), `${JSON.stringify(results, null, 2)}\n`)
} finally {
  await browser?.close()
  await stopProcess(server)
}
