import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'

// Real admitted app only. No intercepted catalog, canned T3 rows or fixture login.
// The coordinator supplies a disposable authenticated browser state and running
// app after granting the serial verification window. Never log that state.
const url = process.env.SESSION_CATALOG_URL
const state = process.env.SESSION_CATALOG_STORAGE_STATE
const revision = process.env.SESSION_CATALOG_REVISION
const evidence = process.env.SESSION_CATALOG_EVIDENCE
if (!url || !state || !revision || !evidence) {
  console.error('Blocked: set SESSION_CATALOG_URL, STORAGE_STATE, REVISION and EVIDENCE (all with SESSION_CATALOG_ prefix).')
  process.exit(2)
}
if (process.env.NAV_E2E_HEADED === '1') throw new Error('This journey requires headless Chromium.')
const output = resolve(evidence)
await mkdir(output, { recursive: true })
const browser = await launchBrowser()
const flows = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ storageState: state, viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const catalog = page.locator('[data-session-catalog]:visible').last()
    await catalog.getByLabel('Session source', { exact: true }).waitFor()
    const pick = async name => {
      const radio = catalog.getByRole('radio', { name, exact: true })
      if (await radio.isVisible()) await radio.click()
      else {
        await catalog.getByRole('button', { name: 'Session source', exact: true }).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    for (const source of ['All', 'T3', 'Codex', 'Claude']) {
      const response = page.waitForResponse(response => response.url().includes('/api/executor-sessions/catalog')
        && new URL(response.url()).searchParams.get('source') === source.toLowerCase())
      // All may already be cached; reload after selecting to inspect a real response.
      await pick(source)
      await page.reload({ waitUntil: 'domcontentloaded' })
      const reply = await response
      assert.equal(reply.status(), 200)
      const { data } = await reply.json()
      const expected = source === 'All' ? ['t3', 'codex', 'claude', 'terminal'] : [source.toLowerCase()]
      assert.deepEqual(data.sections.map(section => section.source), expected)
      for (const section of data.sections) {
        if (section.source === 't3') {
          assert.equal(section.availability, 'unavailable', 'this revision has no admitted T3 catalog producer')
          await catalog.getByText('T3 history is unavailable.', { exact: false }).waitFor()
        } else for (const row of section.rows) {
          assert.equal(row.source, section.source)
          assert.equal('totalCostUsd' in row, false)
          assert.equal('turn' in row, false)
        }
      }
      await catalog.getByLabel('Session source', { exact: true }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      await page.screenshot({ path: resolve(output, `${width}-${source.toLowerCase()}.png`), fullPage: true })
      flows.push({ width, source, availability: data.sections.map(({ source: origin, availability }) => ({ origin, availability })) })
    }
    await pick('Codex')
    const open = catalog.getByRole('button', { name: /^Open / }).first()
    if (await open.count()) {
      await open.click()
      await page.waitForURL(current => current.searchParams.get('source') === 'codex' && /\/sessions\/|\/dev\/[^/]+\/[^/]+/.test(current.pathname))
      const exact = page.url()
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert.equal(page.url(), exact, 'cold link retains its source and exact session')
      flows.push({ width, doorway: 'native-detail-reload', outcome: 'same-address' })
    } else flows.push({ width, doorway: 'native-detail-reload', outcome: 'blocked-no-entitled-native-row' })
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ revision, flows, t3Parity: 'blocked-unbound-producer' }, null, 2))
  if (flows.some(flow => flow.outcome === 'blocked-no-entitled-native-row')) process.exitCode = 2
} finally { await browser.close() }
