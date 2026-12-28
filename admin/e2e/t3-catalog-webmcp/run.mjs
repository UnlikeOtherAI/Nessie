import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { chromium } from 'playwright-core'
import { REPO_ROOT, chromiumPath } from '../navigation/lib/config.mjs'

// Root supplies its serial-lane fixture server. No install/server/browser work
// is performed by the source worker. The existing SDK is the only browser API.
const target = process.env.T3_CATALOG_WEBMCP_URL
const evidence = process.env.T3_CATALOG_WEBMCP_EVIDENCE
const revision = process.env.T3_CATALOG_WEBMCP_REVISION
const publicRevision = process.env.T3_CATALOG_WEBMCP_PUBLIC_REVISION
assert.ok(target && evidence && revision && publicRevision, 'Set URL, EVIDENCE, REVISION and PUBLIC_REVISION with T3_CATALOG_WEBMCP_ prefix')
const output = resolve(evidence)
const relation = relative(REPO_ROOT, output)
assert.ok(relation && (relation.startsWith('..') || isAbsolute(relation)), 'Evidence must be outside the checkout')
const native = process.env.SITE_AGENT_NATIVE_WEBMCP === '1'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath: chromiumPath(), headless: true,
  args: native ? ['--enable-features=WebMCP,WebMCPTesting'] : [] })
const flows = []
const invoke = (page, operation, override) => page.evaluate(async ({ operation, override }) => {
  const bridge = window.sessionWebMcpFixture
  // Switching sources can invalidate an inspection while React commits the
  // new directory. Only repeat the observation, never the dispatched read.
  let observation = await bridge.inspect()
  const transitions = ['page_transition_pending', 'page_changed', 'stale_page', 'stale_capabilities']
  for (let i = 0; i < 5 && observation.status === 'failed' && transitions.includes(observation.error); i++) {
    await new Promise(resolve => requestAnimationFrame(resolve))
    observation = await bridge.inspect()
  }
  if (observation.status !== 'observed') return observation
  const tool = observation.value.capabilities.find(item => item.name === operation.name)
  if (!tool) return { state: 'not_registered' }
  const result = await bridge.execute('page_tool_execute', { ref: tool.ref,
    capabilityFingerprint: observation.value.capabilityFingerprint, arguments: override ?? operation.input })
  return result.status === 'dispatched' ? result.value : result
}, { operation, override })
const open = async page => {
  const url = new URL(target)
  url.searchParams.set('page', 'computer')
  if (native) url.searchParams.set('native', '1')
  await page.goto(url.href)
  await page.waitForFunction(() => window.t3CatalogToolFixture && window.sessionWebMcpFixture)
  if (native) assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.nativeAvailable), true,
    'Native conformance requires the real installed document.modelContext; no substitute is installed')
  const tab = page.getByRole('tab', { name: 'Computer sessions', exact: true })
  const picker = page.getByRole('button', { name: 'Computer view', exact: true })
  await tab.or(picker).first().waitFor()
  if (await tab.isVisible()) await tab.click()
  else {
    await picker.click()
    await page.getByRole('option', { name: 'Computer sessions', exact: true }).click()
  }
  await page.locator('main [data-t3-catalog-state="available"]').waitFor()
  return page.evaluate(() => window.t3CatalogToolFixture.operations)
}
const source = async (page, name) => {
  const catalog = page.locator('main [data-session-catalog]')
  const radio = catalog.getByRole('radio', { name, exact: true })
  if (await radio.isVisible()) await radio.click()
  else {
    await catalog.getByRole('button', { name: 'Session source', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
}
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.on('pageerror', error => console.error('Catalog fixture', width, error.message))
    const operations = await open(page)
    for (const operation of operations) {
      const result = await invoke(page, operation)
      assert.equal(result.state, 'available', JSON.stringify(result))
      assert.deepEqual(result.identities.map(item => item.threadId), ['原文/z', '原文/a'])
      assert.equal(result.snapshotSequence, 42)
      assert.equal(result.fence, 'a'.repeat(64))
      assert.equal(result.environmentId, operation.input.environmentId)
      assert.equal(operation.kind, 'finite'); assert.equal(operation.receipt, 'none')
      flows.push({ width, name: operation.name, outcome: 'original-codec-controlled-read' })
    }
    const first = operations[0]
    for (const state of ['denied', 'offline', 'stale', 'unavailable']) {
      await page.evaluate(value => window.t3CatalogToolFixture.refuse(value), state)
      assert.deepEqual(await invoke(page, first), { state })
    }
    await page.evaluate(() => window.t3CatalogToolFixture.refuse(null))
    await page.evaluate(() => window.t3CatalogToolFixture.lose())
    assert.equal((await invoke(page, first)).reason, 'catalog_read_failed')
    assert.equal((await invoke(page, first)).state, 'available')
    assert.equal((await invoke(page, first, { ...first.input, environmentId: 'unmounted-source' })).state, 'unavailable')
    await page.evaluate(() => window.t3CatalogToolFixture.large())
    assert.equal((await invoke(page, first)).reason, 'tool_result_too_large')
    // Main and sidebar source state is route-backed; source change retires the registration.
    await source(page, 'Codex')
    await page.locator('main [data-t3-environment]').waitFor({ state: 'detached' })
    const switched = await invoke(page, first)
    assert.equal(switched.state, 'not_registered', JSON.stringify(switched))
    await source(page, 'T3')
    await page.locator('main [data-t3-environment]').waitFor()
    await page.evaluate(() => window.sessionWebMcpFixture.retireTeam())
    const retired = await invoke(page, first)
    assert.ok(retired.state === 'not_registered' || retired.state === 'unavailable' || retired.status === 'failed')
    flows.push({ width, outcome: 'explicit-denial-revoke-source-retirement-and-fresh-read-retry' })
    await page.close()
  }
  await writeFile(resolve(output, 't3-catalog-webmcp.json'), JSON.stringify({ revision, publicRevision, native,
    browser: browser.version(), evidence: 'controlled-http-not-live-source-authority', flows }, null, 2))
} finally { await browser.close() }
