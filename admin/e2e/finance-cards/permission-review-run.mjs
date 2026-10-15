import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** The actual card renderer opens review without an answer or a follow-up wake. */
export const runPermissionReviewChecks = async ({ browser, shot }) => {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.setDefaultTimeout(30_000)
    try {
      await page.goto(`${ADMIN_URL}/e2e/finance-cards/index.html?scenario=permission-review`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const card = page.getByTestId('permission-review')
      await card.getByRole('button', { name: 'Review permission', exact: true }).waitFor()
      await card.getByText('business@example.test', { exact: true }).waitFor()
      await card.getByText('hello@deepwater.test', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await shot(card, `permission-review-before-${width}`)
      await card.getByRole('button', { name: 'Review permission', exact: true }).click()
      await page.getByTestId('location').filter({
        hasText: '/admin/automations/triggers/60000000-0000-4000-8000-000000000710',
      }).waitFor()
      assert.deepEqual(await page.evaluate(() => window.__financePosts), [], 'navigation never submits a card response')
      assert.deepEqual(await page.evaluate(() => window.__financeCalls), [], 'navigation makes no activation or wake request')
      assert.equal(await card.getByRole('button', { name: 'Review permission', exact: true }).count(), 1,
        'review does not settle the card or show Answered')
      assert.equal(await card.getByText('Answered', { exact: true }).count(), 0)
      await shot(card, `permission-review-after-${width}`)
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
}
