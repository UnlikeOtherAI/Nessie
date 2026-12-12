import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.CHANNEL_DECISIONS_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/channel-decisions'))
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 1280, height: 900 } })
  await page.goto(`${ADMIN_URL}/e2e/channel-decisions/index.html`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Details', exact: true }).waitFor({ timeout: 120_000 })
  await page.getByRole('button', { name: 'Details', exact: true }).click()
  const chooseSection = async () => {
    const tab = page.getByRole('tab', { name: 'How agents respond', exact: true })
    if (await tab.count()) return tab.click()
    await page.locator('button.tabbar-trigger[aria-label="Details sections"]').click()
    await page.locator('[role="listbox"][aria-label="Details sections"] .tabbar-option', { hasText: 'How agents respond' }).click()
  }
  await chooseSection()
  const enable = page.getByRole('switch', { name: 'Use Jev for this channel' })
  if (!await enable.isChecked()) await enable.click()
  const add = page.getByRole('button', { name: 'Add decision', exact: true })
  await add.waitFor()
  await add.click()
  const decision = page.getByRole('region', { name: 'Decision 1', exact: true })
  const outcome = (n) => decision.getByRole('group', { name: `Outcome ${n}`, exact: true })
  if (!await outcome(2).count()) await decision.getByRole('button', { name: 'Add outcome', exact: true }).click()
  if (!await outcome(2).count()) await decision.locator('details').nth(2).locator('summary').click()
  await outcome(1).getByLabel('Outcome name').fill('confirmed')
  await outcome(1).getByLabel('Outcome name').blur()
  await outcome(2).getByLabel('Outcome name').fill('confirmed')
  await outcome(2).getByLabel('Outcome name').blur()
  await page.getByRole('alert').filter({ hasText: 'Option IDs must be unique' }).waitFor()
  await page.screenshot({ path: resolve(screenshots, 'desktop-duplicate-outcome-id.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('[data-testid="conversation-details"][data-layout="single"]').waitFor()
  await page.getByRole('button', { name: 'Add decision', exact: true }).click()
  const phoneDecision = page.getByRole('region', { name: 'Decision 1', exact: true })
  await phoneDecision.getByRole('button', { name: 'Add outcome', exact: true }).click()
  const phoneOutcome2 = phoneDecision.getByRole('group', { name: 'Outcome 2', exact: true })
  if (!await phoneOutcome2.count()) await phoneDecision.locator('details').nth(2).locator('summary').click()
  await phoneDecision.getByRole('group', { name: 'Outcome 1', exact: true }).getByLabel('Outcome name').fill('confirmed')
  await phoneDecision.getByRole('group', { name: 'Outcome 1', exact: true }).getByLabel('Outcome name').blur()
  await phoneOutcome2.getByLabel('Outcome name').fill('confirmed')
  await phoneOutcome2.getByLabel('Outcome name').blur()
  await page.getByRole('alert').filter({ hasText: 'Option IDs must be unique' }).waitFor()
  await page.screenshot({ path: resolve(screenshots, 'phone-duplicate-outcome-id.png'), fullPage: true })
} finally {
  await browser.close()
  await stopProcess(admin)
}
