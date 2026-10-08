import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Exercise the final customer projection through the ordinary acquisition modal. */
export const verifyRegionalPrices = async ({ page, origin, artifacts, control }) => {
  await control({ applicationId: 'fa3b0969-d3ce-477b-8931-9723e9fc3534', status: 'approved' })
  for (const [country, application, monthly, segment, prefix] of [
    ['GB', '9e90726b-163e-4bd9-869f-c986ae966e5e', '5.50', '0.046', '+44'],
    ['CZ', 'fa3b0969-d3ce-477b-8931-9723e9fc3534', '8.50', '0.069', '+420'],
  ]) {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const [response] = await Promise.all([
        page.waitForResponse((item) => item.url().endsWith('/applications/' + application + '/inventory')
          && item.status() === 200, { timeout: 90000 }),
        page.goto(origin + '/admin/phone-numbers/new?country=' + country
          + '&application=' + application + '&step=chooseNumber'),
      ])
      const inventory = (await response.json()).data
      assert.deepEqual(Object.keys(inventory).sort(), ['messageQuotes', 'monthlyQuote', 'numbers', 'quotation'])
      assert.equal(inventory.monthlyQuote.currency, 'EUR')
      assert.equal(inventory.monthlyQuote.amount, monthly)
      assert.equal(inventory.messageQuotes[0].amount, segment)
      assert.equal(inventory.quotation, 'available')
      assert.ok(inventory.numbers.length > 0)
      for (const number of inventory.numbers) {
        assert.equal(number.country, country)
        assert.equal(number.mobile, true)
        assert.equal(number.sms, true)
      }
      const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
      await dialog.getByText("You'll choose the team that pays for texts", { exact: false }).waitFor()
      await dialog.getByText('EUR ' + monthly + ' per number / month.', { exact: true }).waitFor()
      await dialog.getByText('Outgoing: up to EUR ' + segment + ' / SMS segment.', { exact: false }).waitFor()
      await dialog.getByText('SMS rates depend on the destination, carrier and direction.', { exact: false }).waitFor()
      const copy = await dialog.innerText()
      assert.doesNotMatch(copy, /15\s*%|€\s*3\b|EUR\s*3\b|markup|provider cost|Twilio cost/i)
      const options = await dialog.getByLabel(/^Available mobile number/).locator('option').allTextContents()
      assert.ok(options.length > 1)
      assert.ok(options.slice(1).every((option) => option.startsWith(prefix) && option.includes('Mobile · SMS')))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
      const closeButton = dialog.getByRole('button', { name: 'Close', exact: true })
      await closeButton.click({ trial: true }) // Wait for the modal's opening transform to settle.
      const close = await closeButton.boundingBox()
      assert.ok(close && close.width >= 44 && close.height >= 44, 'Close remains a touch target')
      await page.screenshot({ path: join(artifacts, 'pricing-' + country + '-' + width + '.png'),
        fullPage: true, animations: 'disabled' })
    }
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}

/** Missing, changed and expired authority responses must never leave old consent usable. */
export const verifyQuoteConsent = async ({ page, origin, artifacts }) => {
  let mode = 'available'
  const route = async (request) => {
    const response = await request.fetch()
    const body = await response.json()
    if (mode === 'unavailable') Object.assign(body.data, { monthlyQuote: null, messageQuotes: [], quotation: 'unavailable' })
    if (mode === 'changed') Object.assign(body.data.monthlyQuote, { id: 'new-final-quote', amount: '6.25' })
    if (mode === 'expired') body.data.monthlyQuote.expiresAt = '2020-01-01T00:00:00.000Z'
    await request.fulfill({ response, json: body })
  }
  await page.route('**/api/sms/applications/*/inventory', route)
  try {
    await page.goto(origin + '/admin/phone-numbers/new?country=GB'
      + '&application=9e90726b-163e-4bd9-869f-c986ae966e5e&step=chooseNumber')
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    const buy = dialog.getByRole('button', { name: 'Add sample number', exact: true })
    await dialog.getByLabel(/^Available mobile number/).selectOption('+44 7700 900789')
    await dialog.getByLabel(/^Number name/).fill('Quote review')
    await dialog.getByRole('checkbox').check()
    assert.equal(await buy.isDisabled(), false)
    mode = 'changed'
    await dialog.getByRole('button', { name: 'Refresh prices', exact: true }).click()
    await dialog.getByText('EUR 6.25 per number / month.', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('checkbox').isChecked(), false)
    assert.equal(await buy.isDisabled(), true)
    await dialog.getByText('The price changed.', { exact: false }).waitFor()
    await page.screenshot({ path: join(artifacts, 'quote-changed.png'), fullPage: true })
    await dialog.getByRole('checkbox').check()
    mode = 'expired'
    await dialog.getByRole('button', { name: 'Refresh prices', exact: true }).click()
    await dialog.getByText('This price has expired.', { exact: false }).waitFor()
    assert.equal(await buy.isDisabled(), true)
    assert.equal(await dialog.getByRole('checkbox').count(), 0)
    await page.screenshot({ path: join(artifacts, 'quote-expired.png'), fullPage: true })
    mode = 'unavailable'
    await dialog.getByRole('button', { name: 'Refresh prices', exact: true }).click()
    await dialog.getByText('Pricing is temporarily unavailable.', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Refresh prices', exact: true }).isDisabled(), false)
    assert.equal(await buy.isDisabled(), true)
    assert.equal(await dialog.getByText(/EUR [0-9]/).count(), 0)
    await page.screenshot({ path: join(artifacts, 'quote-unavailable.png'), fullPage: true })
  } finally { await page.unroute('**/api/sms/applications/*/inventory', route) }
}
