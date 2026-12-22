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
    const featuresRead = page.waitForResponse(response => response.url().endsWith('/api/v1/executors/dev/features'))
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    // Without `other_coding_sessions` the catalog is T3's alone and has no filter.
    const { otherSessions } = (await (await featuresRead).json()).data
    const catalog = page.locator('[data-session-catalog]:visible').last()
    const filter = catalog.getByLabel('Session source', { exact: true })
    if (otherSessions) await filter.waitFor()
    else {
      await catalog.waitFor()
      assert.equal(await filter.count(), 0)
    }
    const pick = async name => {
      if (!otherSessions) return
      const radio = catalog.getByRole('radio', { name, exact: true })
      if (await radio.isVisible()) await radio.click()
      else {
        await catalog.getByRole('button', { name: 'Session source', exact: true }).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    for (const source of otherSessions ? ['All', 'T3', 'Codex', 'Claude'] : []) {
      const response = page.waitForResponse(response => response.url().includes('/api/v1/executors/executor-sessions/catalog')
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
          assert.equal(section.availability, 'directory', 'discovery never asserts a successful history read')
          if (!section.environments.length) {
            flows.push({ width, source, outcome: 'blocked-no-admitted-t3-source' })
          } else {
            const original = catalog.locator('[data-t3-catalog-state]').first()
            await original.waitFor()
            const availability = await original.getAttribute('data-t3-catalog-state')
            flows.push({ width, source, outcome: availability === 'available'
              ? 'original-catalog-read' : `blocked-t3-${availability}` })
          }
        } else for (const row of section.rows) {
          assert.equal(row.source, section.source)
          assert.equal('totalCostUsd' in row, false)
          assert.equal('turn' in row, false)
        }
      }
      await catalog.getByLabel('Session source', { exact: true }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      await page.screenshot({ path: resolve(output, `${width}-${source.toLowerCase()}.png`), fullPage: true })
      flows.push({ width, source,
        availability: data.sections.map(({ source: origin, availability }) => ({ origin, availability })) })
    }
    await pick('T3')
    const original = catalog.locator('[data-t3-catalog-state="available"]').first()
    if (await original.count()) {
      const family = original.getByRole('button', { name: 'Related threads', exact: true }).first()
      if (await family.count()) {
        const familyResponse = page.waitForResponse(response => response.url().includes('/catalog/t3?')
          && new URL(response.url()).searchParams.get('view') === 'family')
        await family.click()
        const familyData = (await (await familyResponse).json()).data
        flows.push({ width, doorway: 'original-family', outcome: familyData.state })
        if (familyData.state === 'available') assert.equal(familyData.reply.method, 'orchestration.getThreadFamily')
        await catalog.getByRole('button', { name: 'Back to list', exact: true }).first().click()
      }
      const t3Open = catalog.locator('[data-t3-catalog-state="available"]')
        .getByRole('button', { name: /^Open / }).first()
      if (await t3Open.count()) {
        await t3Open.click()
        await page.waitForURL(current => current.searchParams.get('source') === 't3')
        const exact = page.url()
        await page.reload({ waitUntil: 'domcontentloaded' })
        assert.equal(page.url(), exact)
        flows.push({ width, doorway: 't3-watch-reload', outcome: 'same-address' })
        await page.goto(url, { waitUntil: 'domcontentloaded' })
      }
    }
    await pick('Codex')
    const open = catalog.getByRole('button', { name: /^Open / }).first()
    if (!otherSessions) flows.push({ width, source: 'T3', outcome: 'other-sessions-off' })
    else if (await open.count()) {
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
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ revision, flows,
    t3Parity: 'catalog/family/watch-only; archive/revocation/oversize still require manual qualification' }, null, 2))
  if (flows.some(flow => flow.outcome?.startsWith('blocked-'))) process.exitCode = 2
} finally { await browser.close() }
