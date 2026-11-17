import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.AGENT_DETAIL_EVIDENCE ?? resolve('e2e', 'screenshots', 'agent-detail-loading')
const agentId = '22222222-2222-4222-8222-222222222222'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  const response = await fetch(`${ADMIN_URL}/e2e/personal-todos/index.html`)
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.ok(html.includes('/@vite/client'), 'the fixture uses this worktree source')
  const fixture = await fetch(`${ADMIN_URL}/e2e/personal-todos/fixture.tsx`)
  assert.equal(fixture.status, 200, (await fixture.text()).slice(0, 1200))
  const prepare = async (width) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.stack ?? String(error)))
    await page.route('**/admin/agents**', route => route.request().resourceType() === 'document'
      ? route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }) : route.continue())
    return { context, page, errors }
  }
  for (const width of [1280, 390]) {
    const { context, page, errors } = await prepare(width)
    try {
      await page.goto(`${ADMIN_URL}/admin/agents?scope=mine`)
      const row = page.getByRole('row').filter({ hasText: 'Personal Assistant' })
      if (width === 390) await row.tap()
      else { await row.focus(); await row.press('Enter') }
      await page.getByTestId('agent-tab-about').waitFor()
      const model = page.locator('#agent-model')
      await model.waitFor()
      // The built-in runs on the organisation's medium tier; the field names the tier.
      assert.equal(await model.inputValue(), 'Medium', 'the effective tier is visible')
      const requests = await page.evaluate(() => window.__todoFixture.requests)
      assert.equal(requests.filter(request => request === `GET /api/agents/${agentId}/page`).length, 1,
        'the preload and destination share one page read')
      assert.ok(!requests.includes(`GET /api/agents/${agentId}`), 'the seeded record makes no separate detail request')
      assert.ok(!requests.some(request => request.endsWith('/status')), 'opening settings makes no activity request')
      assert.ok(!requests.some(request => request === 'GET /api/agents?scope=all'),
        'the detail does not fetch the complete catalogue')
      await page.locator('.page-arrival[data-arrival="revealed"]').waitFor()
      await page.evaluate(() => Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map(animation => animation.finished.catch(() => undefined))))
      await page.screenshot({ path: resolve(output, `after-${width}.png`) })
      await model.click()
      await page.getByRole('listbox').waitFor()
      await page.keyboard.press('Escape')
      await page.getByTestId('agent-tab-about').waitFor()
      await page.reload()
      await page.getByTestId('agent-tab-about').waitFor()
      assert.equal(await page.locator('#agent-model').inputValue(), 'Medium')
      assert.deepEqual(errors, [])
      process.stdout.write(`Agent list → model settings, picker and reload passed at ${width}px.\n`)
    } catch (error) {
      process.stderr.write(`Page text: ${(await page.locator('body').innerText()).slice(0, 2500)}\n`)
      process.stderr.write(`Errors: ${JSON.stringify(errors)}\n`)
      await page.screenshot({ path: resolve(output, `failure-${width}.png`) })
      throw error
    } finally { await context.close() }
  }

  const { context, page, errors } = await prepare(390)
  try {
    await page.goto(`${ADMIN_URL}/admin/agents/${agentId}?tab=settings&detail=fails-once`)
    await page.getByText('Agents could not be loaded.', { exact: false }).waitFor()
    await page.getByTestId('agent-tab-about').waitFor({ timeout: 30_000 })
    const requests = await page.evaluate(() => window.__todoFixture.requests)
    assert.equal(requests.filter(request => request === `GET /api/agents/${agentId}/page`).length, 2)
    assert.ok(!requests.some(request => request.includes('/model-tiers?')))
    assert.ok(!requests.some(request => request.includes('/api/tools')))
    await page.goto(`${ADMIN_URL}/admin/agents/${agentId}?tab=settings&detail=missing`)
    await page.getByText('This agent could not be found.', { exact: false }).waitFor()
    assert.equal(await page.getByTestId('agent-tab-about').count(), 0,
      'a real detail refusal still withholds settings')
    assert.deepEqual(errors, [])
    process.stdout.write('Transient detail failure recovered; genuine detail 404 stayed closed.\n')
  } finally { await context.close() }
} finally {
  await browser.close()
  await stopProcess(admin)
}
