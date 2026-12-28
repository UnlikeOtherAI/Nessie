import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { checkPersonalAccounts } from './account-recovery.mjs'

const screenshots = process.env.NESSIE_MODEL_PRIVACY_PROOF_DIR
  ?? resolve(REPO_ROOT, 'e2e/screenshots/model-subscription-deepseek')
const browser = await launchBrowser()
const context = await browser.newContext({ viewport: { height: 844, width: 390 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`)
})

try {
  await checkPersonalAccounts(page, ADMIN_URL)
  // This worktree's own admin (NAV_E2E_ADMIN_PORT or its resolved dev port),
  // never whichever server happens to hold the default port.
  await page.goto(`${ADMIN_URL}/e2e/model-subscription-deepseek/index.html`)
  await page.waitForTimeout(250)
  if (!await page.getByRole('button', { name: 'Link DeepSeek API' }).count()) {
    throw new Error(`DeepSeek fixture did not render: ${errors.join(' | ')}\n${await page.locator('body').innerText()}`)
  }

  // DeepSeek is an addition, not a replacement: the four providers that
  // already shipped must still offer their own link button beside it.
  for (const provider of [
    'ChatGPT Codex',
    'DeepSeek API',
    'GLM Coding Plan',
    'Grok (SuperGrok)',
    'Kimi for Coding',
  ]) {
    await page.getByRole('button', { name: `Link ${provider}` }).waitFor()
  }

  await page.getByRole('button', { name: 'Link DeepSeek API' }).waitFor()
  await page.getByRole('button', { name: 'Link DeepSeek API' }).click()
  await page.getByText('own DeepSeek API balance').waitFor()
  await page.getByRole('button', { name: 'Cancel' }).click()

  await page.locator('#deepseek-agent-model').click()
  await page.getByText('Your subscriptions').waitFor()
  await page.getByText('DeepSeek API', { exact: true }).waitFor()
  await page.getByText('DeepSeek Flash', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  const account = page.getByRole('region', { name: 'Linked Kimi account' })
  await account.getByText('kimi-for-coding', { exact: true }).waitFor()
  await account.getByText('retired-model-with-dashes', { exact: true }).waitFor()
  await account.getByRole('button', { name: 'Refresh models', exact: true }).click()
  await account.getByText('future-model-with-dashes', { exact: true }).waitFor()
  await page.locator('#deepseek-agent-model').click()
  await page.getByText('Provider Coding Update', { exact: true }).last().waitFor()
  assert.equal(await page.getByText(/1,048,576 tokens of context/u).count(), 0)
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'model-picker-no-context-size-mobile.png') })
  await page.keyboard.press('Escape')
  assert.equal(await account.getByText('retired-model-with-dashes', { exact: true }).count(), 0)
  await account.getByRole('button', { name: 'Refresh models', exact: true }).click()
  await account.getByText('Models could not be checked. Try again.').waitFor()
  for (const name of ['Provider Coding Update', 'future-model-with-dashes']) {
    await page.locator('#deepseek-agent-model').click()
    await page.getByRole('option').filter({ has: page.getByText(name, { exact: true }) }).click()
    assert.match(await page.locator('#deepseek-agent-model').inputValue(), new RegExp(name.replace(/[()]/g, '\\$&')))
  }
  assert.deepEqual(errors, [], errors.join(' | '))

  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'phone-deepseek-connection.png') })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'desktop-kimi-models.png') })
  console.log(`personal Kimi and DeepSeek subscription verification passed: ${screenshots}`)
} finally {
  await context.close()
  await browser.close()
}
