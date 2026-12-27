import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const before = process.env.MODEL_PRICING_BEFORE === '1'
const output = process.env.MODEL_PRICING_SCREENSHOTS
if (!output) throw new Error('MODEL_PRICING_SCREENSHOTS must name a durable directory outside the worktree')
await mkdir(output, { recursive: true })
const reuseExisting = process.env.NESSIE_MODELS_HOME_REUSE_SERVER === '1'
if (!reuseExisting) await assertFreshServersAvailable()
const server = await startAdmin({ reuseExisting })
const browser = await launchBrowser()
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', hasTouch: width === 390 })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const shots = before ? ['collapsed']
      : ['collapsed', 'standard', 'peak', 'missing', 'currency', 'non_token', 'dynamic', 'invalid',
          'loading', 'error', 'no_collection', 'partial', 'free', 'conditions', 'expired']
    for (const state of shots) {
      await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=plan&tab=models&help=0&prices=${state}`, { timeout: 120_000 })
      const table = page.getByRole('table', { name: 'Models', exact: true })
      try { await table.waitFor() } catch (error) {
        throw new Error(`${error.message}\nPage errors: ${errors.join('\n')}\nServer: ${server.output().slice(-5000)}`)
      }
      await page.getByRole('searchbox', { name: 'Find a model', exact: true }).fill('mistral-large-4-0')
      const first = table.locator('tbody > tr').first()
      await first.scrollIntoViewIfNeeded()
      if (!before) {
        const button = first.locator('button[aria-expanded]')
        assert.equal(await first.getByRole('button', {
          name: 'Show prices and details for mistral-large-4-0 · Mistral', exact: true,
        }).count(), 1)
        assert.equal(await button.getAttribute('aria-expanded'), 'false')
        assert.equal(await first.getByText('Mistral Large 4', { exact: true }).count(), 0, 'collapsed row leads with the alias only')
        if (state !== 'collapsed') {
          await button.press('Enter')
          assert.equal(await button.getAttribute('aria-expanded'), 'true')
          const id = await button.getAttribute('aria-controls')
          assert.ok(id)
          assert.equal(await page.locator(`[id="${id}"]`).getByText('Credits per 1 million tokens', { exact: true }).count(), 1)
          if (width === 390) {
            const cell = await first.locator('td').first().boundingBox()
            assert.ok(cell && cell.width >= 120, 'expanded phone row must retain a readable model column')
          }
          if (state === 'peak') {
            await page.getByText('Peak · Input', { exact: true }).waitFor()
            await page.getByText('Off-peak · Output', { exact: true }).waitFor()
          }
          if (state === 'partial') assert.equal(await page.getByText('Price unavailable', { exact: true }).count(), 1)
          if (state === 'expired') assert.equal(await page.getByText('Price evidence expired', { exact: true }).count(), 4)
          if (state === 'conditions') await page.getByText('Provider receipt required', { exact: false }).waitFor()
        }
        // The independent Test button must not trigger the row's disclosure.
        if (state === 'collapsed') {
          await first.getByRole('button', { exact: true, name: 'Test · mistral-large-4-0 · Mistral' }).click()
          assert.equal(await button.getAttribute('aria-expanded'), 'false')
        }
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `${state}/${width}: page must not overflow horizontally`)
      await page.screenshot({ path: resolve(output, `${before ? 'before' : 'after'}-${state}-${width}.png`), animations: 'disabled', fullPage: true })
      if (!before && state !== 'collapsed') {
        const button = first.locator('button[aria-expanded]')
        await button.press('Space')
        assert.equal(await button.getAttribute('aria-expanded'), 'false')
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Model pricing ${before ? 'baseline pictures' : 'journeys'} passed: ${output}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
