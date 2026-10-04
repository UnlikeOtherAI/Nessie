import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const proofDir = process.env.NESSIE_BILLING_PRIVACY_PROOF_DIR
  ?? '/Users/dictator/Documents/Codex/2026-10-04/token-billing-proof/nessie/privacy'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [
    { height: 900, name: 'desktop', width: 1440 },
    { height: 844, name: 'mobile', width: 390 },
  ]) {
    const page = await browser.newPage({ viewport })
    page.on('pageerror', (error) => console.error(`billing privacy page error: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') console.error(`billing privacy browser error: ${message.text()}`)
    })
    page.setDefaultNavigationTimeout(120_000)
    await page.goto(`${ADMIN_URL}/e2e/billing-privacy/index.html`)
    await page.getByTestId('uoa-billing-statement').waitFor()
    await page.getByText('Standard', { exact: true }).waitFor()
    const visible = await page.locator('body').innerText()
    assert.match(visible, /Total due/)
    assert.doesNotMatch(visible, /provider cost|markup|billed tokens|billable units/i)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({ fullPage: true, path: resolve(proofDir, `${viewport.name}-statement.png`) })

    await page.getByRole('tab', { name: 'People' }).click()
    await page.getByText('Example User', { exact: true }).click()
    await page.getByText('$3.6', { exact: true }).last().waitFor()
    await page.waitForTimeout(350)
    const people = await page.locator('body').innerText()
    assert.doesNotMatch(people, /provider cost|markup|billed tokens|billable units/i)
    await page.screenshot({ fullPage: true, path: resolve(proofDir, `${viewport.name}-people.png`) })

    await page.getByRole('tab', { name: 'Providers' }).click()
    await page.getByText('DeepWater', { exact: true }).last().click()
    await page.getByText('Called through', { exact: true }).waitFor()
    await page.waitForTimeout(350)
    const providers = await page.locator('body').innerText()
    assert.doesNotMatch(providers, /provider cost|markup|billed tokens|billable units/i)
    await page.screenshot({ fullPage: true, path: resolve(proofDir, `${viewport.name}-providers.png`) })
    await page.close()
  }
  console.log(`Billing privacy screenshots: ${proofDir}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
