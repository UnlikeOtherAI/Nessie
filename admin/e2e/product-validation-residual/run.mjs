import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const before = process.argv.includes('--before')
const selected = process.argv.find((arg) => arg.startsWith('--surface='))?.slice('--surface='.length)
const surfaces = ['channel', 'team-address', 'personal-model']
if (selected && !surfaces.includes(selected)) throw new Error(`Unknown residual product surface: ${selected}`)
const output = process.env.NESSIE_PRODUCT_VALIDATION_RESIDUAL_ARTIFACTS_DIR
  ?? resolve(homedir(), '.nessie', 'testing', 'form-validation', 'product-residual', before ? 'before' : 'after')
const viewports = [{ height: 900, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]

await mkdir(output, { recursive: true })
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  for (const viewport of viewports) {
    const context = await browser.newContext({
      hasTouch: viewport.name === 'phone',
      isMobile: viewport.name === 'phone',
      reducedMotion: 'reduce',
      viewport: { height: viewport.height, width: viewport.width },
    })
    const page = await context.newPage()
    for (const surface of selected ? [selected] : surfaces) {
      await page.goto(`${ADMIN_URL}/e2e/product-validation-residual/index.html?surface=${surface}`)
      const file = (state) => resolve(output, `${viewport.name}-${surface}-${state}.png`)

      if (surface === 'channel') {
        const dialog = page.getByRole('dialog', { name: 'Create a channel' })
        const field = dialog.getByRole('textbox', { name: 'Name' })
        await field.fill('support-channel')
        await dialog.getByRole('button', { name: 'Create channel' }).click()
        const error = dialog.getByRole('alert')
        await error.waitFor()
        assert.equal(await field.getAttribute('aria-invalid'), 'true')
        const errorId = await field.getAttribute('aria-describedby')
        assert.ok(errorId)
        assert.equal(await dialog.locator(`#${errorId}`).count(), 1)
        const className = await error.getAttribute('class')
        assert.match(className ?? '', /text-xs/)
        if (!before) assert.match(className ?? '', /mt-1/)
        const calls = await page.evaluate(() => window.productValidationResidual.calls)
        assert.equal(calls.filter((call) => call.method === 'POST' && call.path === '/api/v1/messaging/channels').length, 1)
        assert.equal(await page.evaluate(() => window.productValidationResidual.successfulWrites()), 0,
          'the fixture rejects the channel write and persists nothing')
        await page.screenshot({ fullPage: true, path: file('rejected') })
      } else if (surface === 'team-address') {
        const field = page.getByRole('textbox')
        await page.getByText(/already in use|already taken/i).waitFor()
        const calls = await page.evaluate(() => window.productValidationResidual.calls)
        assert.ok(calls.some((call) => call.method === 'GET' && call.path.startsWith('/api/v1/identity/teams/slug-available?')))
        assert.equal(calls.some((call) => call.method !== 'GET'), false, 'checking an address sends no write')
        if (!before) {
          assert.equal(await field.getAttribute('aria-invalid'), 'true')
          const errorId = await field.getAttribute('aria-describedby')
          assert.ok(errorId)
          assert.equal(await page.locator(`#${errorId}`).getAttribute('role'), 'alert')
        } else {
          assert.equal(await field.getAttribute('aria-invalid'), null)
          assert.equal(await page.getByRole('alert').count(), 0)
        }
        await page.screenshot({ fullPage: true, path: file('address-taken') })
      } else {
        const field = page.getByRole('combobox')
        assert.equal(await field.getAttribute('aria-invalid'), null)
        assert.equal(await field.getAttribute('aria-describedby'), null,
          'the hidden personal-plan error is not referenced by the visible control')
        assert.equal(await page.getByRole('alert').count(), 0)
        await page.screenshot({ fullPage: true, path: file('personal-plan-no-error') })
      }
    }
    await context.close()
  }
  console.log(`Product residual validation proof passed; screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
