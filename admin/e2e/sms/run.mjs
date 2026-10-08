import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'

const base = `http://127.0.0.1:${resolveAdminPort()}/e2e/sms/index.html`
const artifacts = fileURLToPath(new URL('./artifacts/', import.meta.url))
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
const states = ['empty', 'channels', 'business', 'new-business', 'number', 'requirements', 'review',
  'action', 'purchase', 'registration', 'activate', 'active', 'agent', 'inbox', 'failed', 'unknown', 'optout']
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await context.route('**/api/**', (route) => { errors.push(`Unexpected API: ${route.request().url()}`); return route.abort() })
    for (const state of states) {
      await page.goto(`${base}?scenario=${state}`, { waitUntil: 'networkidle' })
      await page.getByRole('heading', { level: 1 }).waitFor()
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}/${state} overflow`)
      await page.screenshot({ path: `${artifacts}/${width}-${state}.png`, fullPage: true })
      const body = page.locator('.admin-page-body')
      if (await body.evaluate((element) => element.scrollHeight > element.clientHeight + 8)) {
        await body.evaluate((element) => { element.scrollTop = element.scrollHeight })
        await page.screenshot({ path: `${artifacts}/${width}-${state}-bottom.png`, fullPage: true })
      }
    }
    await page.goto(`${base}?scenario=business`)
    await page.getByLabel(/UnlikeOtherAI s.r.o./).check()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    assert.match(page.url(), /business=cz/)
    await page.getByText('For UnlikeOtherAI s.r.o.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Continue to business verification' }).click()
    assert.equal(await page.getByRole('button', { name: 'Submit for verification' }).isDisabled(), true)
    await page.getByLabel('Company registration number', { exact: true }).fill('EXAMPLE-ONLY')
    await page.getByLabel('Registered address', { exact: true }).fill('Example address, Prague')
    await page.getByLabel('Company registration document', { exact: true }).setInputFiles({
      name: 'example.txt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('FICTIONAL PREVIEW DOCUMENT'),
    })
    await page.getByLabel('I am authorised', { exact: false }).check()
    await page.getByRole('button', { name: 'Submit for verification' }).click()
    await page.getByText('Your business verification is under review', { exact: true }).waitFor()
    assert.match(page.url(), /business=cz/)
    await page.getByRole('button', { name: 'Simulate provider approval' }).click()
    assert.equal(await page.getByRole('button', { name: 'Confirm number purchase' }).isDisabled(), true)
    await page.getByLabel('I confirm this business', { exact: false }).check()
    await page.getByRole('button', { name: 'Confirm number purchase' }).click()
    await page.locator('.admin-page-body').getByText('Messaging approval pending', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Simulate provider approval' }).click()
    assert.equal(await page.getByRole('combobox', { name: 'Who answers new texts?', exact: true }).inputValue(), 'none')
    await page.goto(`${base}?scenario=activate`)
    assert.equal(await page.getByRole('button', { name: 'Activate SMS channel' }).isDisabled(), true)
    await page.getByLabel('I confirm the business', { exact: false }).check()
    await page.getByRole('combobox', { name: 'Who answers new texts?', exact: true }).selectOption('Scout')
    await page.getByRole('button', { name: 'Activate SMS channel' }).click()
    await page.getByRole('button', { name: 'Pause all texts from this number' }).click()
    await page.locator('.admin-page-body').getByText('Sending paused', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Resume sending' }).click()
    await page.getByRole('button', { name: 'Open SMS inbox' }).click()
    assert.equal(await page.getByRole('textbox', { name: 'SMS reply' }).isDisabled(), true)
    await page.getByRole('button', { name: 'Take over', exact: true }).click()
    await page.getByRole('textbox', { name: 'SMS reply' }).fill('Tuesday at 10 works.')
    await page.getByRole('tab', { name: 'Internal note' }).click()
    await page.getByRole('textbox', { name: 'Internal note' }).fill('Ask Maya about pricing.')
    await page.getByRole('tab', { name: 'SMS reply' }).click()
    assert.equal(await page.getByRole('textbox', { name: 'SMS reply' }).inputValue(), 'Tuesday at 10 works.')
    await page.getByRole('button', { name: 'Send SMS', exact: true }).click()
    await page.getByText('Simulated send · no SMS sent', { exact: true }).waitFor()
    await page.getByText('Waiting for Alex', { exact: true }).waitFor()
    await page.screenshot({ path: `${artifacts}/${width}-human-reply.png`, fullPage: true })
    for (const state of ['optout', 'unknown']) {
      await page.goto(`${base}?scenario=${state}`)
      if (state !== 'optout') await page.getByRole('button', { name: 'Take over', exact: true }).click()
      await page.getByRole('tab', { name: 'SMS reply' }).click()
      assert.equal(await page.getByRole('textbox', { name: 'SMS reply' }).isDisabled(), true)
      await page.getByRole('tab', { name: 'Internal note' }).click()
      assert.equal(await page.getByRole('textbox', { name: 'Internal note' }).isEnabled(), true)
    }
    assert.deepEqual(errors, [], `Browser errors at ${width}px`)
    console.log(`${width}px: ${states.length} states, setup, business isolation, activation, takeover, drafts and blocked sends passed`)
    await context.close()
  }
} finally { await browser.close() }
