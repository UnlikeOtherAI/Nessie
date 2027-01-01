import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

export async function walkUkVat({ page, button, phone, shot, url }) {
  // Vite cannot serve the hoisted font from a Builderella cache outside
  // the workspace. Supply that exact installed asset to this isolated page.
  const font = '../../../node_modules/country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2'
  await page.route('**/TwemojiCountryFlags.woff2', route =>
    route.fulfill({ path: fileURLToPath(new URL(font, import.meta.url)), contentType: 'font/woff2' }))
  const choose = async (query) => {
    await page.goto(url + query + '#/finance/live/compliance', { waitUntil: 'domcontentloaded' })
    await page.locator('[data-compliance-deadlines]').waitFor()
    if (phone) await page.locator('summary').filter({ hasText: 'Calendar' }).first().click()
    await page.getByLabel('Filter by entity', { exact: true }).selectOption({ index: 1 })
    await page.getByLabel('Tax year', { exact: true }).selectOption('2026')
    await page.locator('[data-compliance-obligation-id]').first().waitFor()
  }
  const action = async (name) => {
    const target = page.getByRole('button', { name, exact: true, includeHidden: true })
    await target.waitFor({ state: 'attached' })
    if (!(await target.isVisible())) await page.locator('[data-compliance-obligation-id]')
      .filter({ has: target }).locator('summary').click()
    await button(name).click()
  }
  if (process.env.FINANCE_VAT_BASELINE) {
    await choose('?uk-vat&before')
    await shot('calendar-before')
  }
  await choose('?uk-vat')
  const generate = page.getByRole('button', { name: 'Generate 2026 calendar' })
  assert.ok(await generate.isDisabled())
  const period = page.getByLabel('VAT period ends', { exact: true })
  for (const schedule of ['manual', 'monthly', 'jan', 'feb', 'mar']) {
    await period.selectOption(schedule)
    assert.ok(await generate.isEnabled())
  }
  await page.getByText(/2026-11-07/).first().waitFor({ state: 'attached' })
  await shot('calendar-after')
  await period.selectOption('monthly')
  await generate.click()
  await page.getByRole('alert').filter({ hasText: 'Check the existing periods against HMRC' }).waitFor()
  await page.getByText(/2026-11-07/).first().waitFor({ state: 'attached' })
  await period.selectOption('mar')
  await action('Mark submitted')
  await button('Cancel').click()
  await action('Mark submitted')
  await button('Nothing left to pay').click()
  await page.getByText('Recorded as filed', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-compliance-obligation-id]').count(), 1)
  await action('Mark not submitted')
  await action('Mark submitted')
  await button('Keep a payment reminder').click()
  await page.getByText(/UK VAT payment ·/).waitFor()
  await action('Mark paid')
  await page.getByText('Recorded as paid', { exact: true }).waitFor()
  await shot('recorded')
  await action('Reopen payment')
  await page.getByRole('button', { name: 'Mark paid', includeHidden: true }).waitFor({ state: 'attached' })
  await page.getByText('Recorded as filed', { exact: true }).waitFor()
}
