import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Exercise the final customer projection through the ordinary acquisition modal. */
export const verifyRegionalPrices = async ({ page, origin, artifacts, control }) => {
  await control({ applicationId: 'pending-cz', status: 'approved' })
  for (const [country, application, monthly, segment, prefix] of [
    ['GB', 'approved-uk', '5.50', '0.046', '+44'],
    ['CZ', 'pending-cz', '8.50', '0.069', '+420'],
  ]) {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const response = page.waitForResponse((item) =>
        item.url().endsWith('/applications/' + application + '/inventory') && item.status() === 200)
      await page.goto(origin + '/admin/phone-numbers/new?country=' + country
        + '&application=' + application + '&step=chooseNumber')
      const inventory = (await (await response).json()).data
      assert.deepEqual(Object.keys(inventory).sort(), ['currency', 'monthlyPrice', 'numbers', 'quoteId', 'segmentPrice'])
      assert.equal(inventory.currency, 'EUR')
      assert.equal(inventory.monthlyPrice, Number(monthly))
      assert.equal(inventory.segmentPrice, Number(segment))
      assert.ok(inventory.numbers.length > 0)
      for (const number of inventory.numbers) {
        assert.equal(number.country, country)
        assert.equal(number.mobile, true)
        assert.equal(number.sms, true)
      }
      const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
      await dialog.getByText('Each phone number is charged separately every month. SMS usage is additional.',
        { exact: true }).waitFor()
      await dialog.getByText('Sample monthly price: EUR ' + monthly + ' per number.', { exact: false }).waitFor()
      await dialog.getByText('Sample domestic outbound SMS: EUR ' + segment + ' / segment.', { exact: false }).waitFor()
      await dialog.getByText('SMS rates vary by destination.', { exact: false }).waitFor()
      const copy = await dialog.innerText()
      assert.doesNotMatch(copy, /15\s*%|€\s*3\b|EUR\s*3\b|markup|provider cost|Twilio cost/i)
      const options = await dialog.getByLabel(/^Available mobile number/).locator('option').allTextContents()
      assert.ok(options.length > 1)
      assert.ok(options.slice(1).every((option) => option.startsWith(prefix) && option.includes('Mobile · SMS')))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
      const close = await dialog.getByRole('button', { name: 'Close', exact: true }).boundingBox()
      assert.ok(close && close.width >= 44 && close.height >= 44, 'Close remains a touch target')
      await page.screenshot({ path: join(artifacts, 'pricing-' + country + '-' + width + '.png'),
        fullPage: true, animations: 'disabled' })
    }
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
