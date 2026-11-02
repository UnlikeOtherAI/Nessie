import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.AGENT_DETAIL_EVIDENCE ?? resolve('e2e', 'screenshots', 'agent-detail-loading')
const agentId = '22222222-2222-4222-8222-222222222222'
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  const fixtureResponse = await fetch(`${ADMIN_URL}/e2e/personal-todos/index.html`)
  assert.equal(fixtureResponse.status, 200)
  const fixtureHtml = await fixtureResponse.text()
  assert.ok(fixtureHtml.includes('/@vite/client'), 'fixture uses this worktree source')
  const fixtureModule = await fetch(`${ADMIN_URL}/e2e/personal-todos/fixture.tsx`)
  assert.equal(fixtureModule.status, 200, (await fixtureModule.text()).slice(0, 1200))
  const page = await browser.newPage({ viewport: { width: 589, height: 1280 } })
  const errors = []
  const diagnostics = []
  page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) diagnostics.push(`HTTP ${response.status()}: ${response.url()}`)
  })
  page.on('requestfailed', (request) => diagnostics.push(`request failed: ${request.url()}`))
  await page.route('**/admin/agents/**', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue()
    return route.fulfill({ body: fixtureHtml, contentType: 'text/html; charset=utf-8', status: 200 })
  })
  await page.goto(`${ADMIN_URL}/admin/agents/${agentId}?tab=settings&detail=fails-once`)
  try {
    await page.getByText('Agents could not be loaded.', { exact: false }).waitFor()
  } catch (error) {
    process.stderr.write(`Page text: ${(await page.locator('body').innerText()).slice(0, 1200)}\n`)
    process.stderr.write(`Page errors: ${JSON.stringify(errors)}\n`)
    process.stderr.write(`Network diagnostics: ${JSON.stringify(diagnostics)}\n`)
    process.stderr.write(`Fixture requests: ${JSON.stringify(await page.evaluate(() => window.__todoFixture?.requests))}\n`)
    throw error
  }
  // The one failed detail read recovers on the page's 15-second interval.
  try {
    await page.getByTestId('agent-tab-settings').waitFor({ timeout: 30_000 })
  } catch (error) {
    process.stderr.write(`Recovery page text: ${(await page.locator('body').innerText()).slice(0, 1200)}\n`)
    process.stderr.write(`Recovery page errors: ${JSON.stringify(errors)}\n`)
    process.stderr.write(`Network diagnostics: ${JSON.stringify(diagnostics)}\n`)
    process.stderr.write(`Recovery requests: ${JSON.stringify(await page.evaluate(() => window.__todoFixture?.requests))}\n`)
    await page.screenshot({ path: resolve(output, 'agent-detail-recovery-failure.png') })
    throw error
  }
  await page.screenshot({ path: resolve(output, 'agent-detail-after-589x1280.png') })
  const requests = await page.evaluate(() => window.__todoFixture.requests)
  assert.equal(requests.filter((request) => request === `GET /api/agents/${agentId}`).length, 2)
  assert.ok(!requests.some((request) => request.includes('/api/agents?scope=all')),
    'the detail page does not depend on the full agent catalogue')
  assert.ok(!requests.some((request) => request.includes('/model-tiers?')),
    'built-in agents do not fetch unused model tiers')
  assert.ok(!requests.some((request) => request.includes('/api/tools')),
    'Personal Assistant does not fetch the designer tool catalogue')
  assert.deepEqual(errors, [])
  await page.close()
  process.stdout.write(`Agent detail recovered after one failed read; screenshot: ${output}\n`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
