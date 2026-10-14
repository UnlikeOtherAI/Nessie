import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** Delivery facts change the existing staff card; Share answer itself never claims SMTP success. */
export const runQuestionDeliveryChecks = async ({ browser, shot }) => {
  const messages = {
    'en-GB': ['Reply stopped because access could not be confirmed.', 'The reply needs review.', 'Reply sent to this customer.'],
    cs: ['Odpověď se zastavila, protože přístup nešlo ověřit.', 'Odpověď vyžaduje kontrolu.', 'Odpověď byla odeslána tomuto zákazníkovi.'],
  }
  for (const width of [390, 1280]) for (const locale of ['en-GB', 'cs']) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, locale })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      for (const [index, state] of ['access_required', 'review_required', 'sent'].entries()) {
        await page.goto(ADMIN_URL + '/e2e/finance-cards/index.html?scenario=clients-question&delivery=' + state,
          { waitUntil: 'domcontentloaded', timeout: 180_000 })
        const card = page.getByTestId('customer-question')
        await card.getByText(messages[locale][index], { exact: false }).waitFor()
        await card.getByText('book-customer@example.test', { exact: true }).waitFor()
        await card.getByText('PK0426', { exact: true }).waitFor()
        assert.equal(await card.getByRole('button', { name: /Share answer|Sdílet odpověď/ }).count(), 0)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        assert.deepEqual(await page.evaluate(() => window.__financePosts), [])
        assert.deepEqual(errors, [])
        await shot(card, 'question-delivery-' + state + '-' + locale + '-' + width)
      }
    } finally { await context.close() }
  }
}
