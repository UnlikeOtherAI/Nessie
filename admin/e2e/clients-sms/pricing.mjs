import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Exercise the final customer projection through the ordinary acquisition modal. */
export const verifyRegionalPrices = async ({ page, origin, artifacts, control }) => {
  await control({ applicationId: 'fa3b0969-d3ce-477b-8931-9723e9fc3534', status: 'approved' })
  for (const [country, application, monthly, segment, prefix] of [
    ['GB', '9e90726b-163e-4bd9-869f-c986ae966e5e', '5.50', '0.046', '+44'],
    ['CZ', 'fa3b0969-d3ce-477b-8931-9723e9fc3534', '8.50', '0.069', '+420'],
  ]) {
    await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(':sms-purchase:'))
      .forEach((key) => localStorage.removeItem(key))).catch(() => undefined)
    await page.setViewportSize({ width: 390, height: 844 })
    const [response] = await Promise.all([
      page.waitForResponse((item) => new URL(item.url()).pathname.endsWith(
        '/applications/' + application + '/inventory')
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
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
      await dialog.getByText('€' + monthly + ' a month per number', { exact: true }).waitFor()
      await dialog.getByText('SMS is charged per message.', { exact: true }).waitFor()
      const add = dialog.getByRole('button', { name: 'Add 1 number · €' + monthly + '/month', exact: true })
      await add.waitFor()
      await add.click({ trial: true })
      const copy = await dialog.innerText()
      assert.doesNotMatch(copy, /15\s*%|€\s*3\b|EUR\s*3\b|markup|provider cost|Twilio cost|segment/i)
      assert.equal(await dialog.getByRole('checkbox', { name: 'Allow calls' }).count(), 0)
      if (country === 'CZ') {
        assert.equal(new URL(response.url()).searchParams.get('allowCalls'), 'false')
        assert.ok(inventory.numbers.every((number) => number.voice === false))
        await dialog.getByText('You can get calls and texts on separate numbers.', { exact: true }).waitFor()
      }
      const boxes = await dialog.getByRole('checkbox', { name: /^\+/ }).evaluateAll((inputs) => inputs.map((input) =>
        ({ label: input.labels?.[0]?.textContent ?? '', checked: input.checked })))
      assert.ok(boxes.length > 1)
      assert.ok(boxes.every((box) => box.label.startsWith(prefix)))
      assert.equal(boxes.filter((box) => box.checked).length, 1, 'The first number is ticked')
      assert.ok(boxes[0].checked)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
      const closeButton = dialog.getByRole('button', { name: 'Close', exact: true })
      await closeButton.click({ trial: true }) // Wait for the modal's opening transform to settle.
      const close = await closeButton.boundingBox()
      assert.ok(close && close.width >= 44 && close.height >= 44, 'Close remains a touch target')
      await page.screenshot({ path: join(artifacts, 'pricing-' + country + '-' + width + '.png'),
        fullPage: true, animations: 'disabled' })
      if (country === 'CZ' && width === 1280) {
        const [purchase] = await Promise.all([
          page.waitForResponse((item) => new URL(item.url()).pathname.endsWith('/applications/' + application + '/purchase')),
          add.click(),
        ])
        assert.ok(purchase.ok())
        assert.equal(purchase.request().postDataJSON().allowCalls, false)
        assert.ok(purchase.request().postDataJSON().addressId)
      }
    }
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}

/** The priced button always carries the current final price; an expired or missing price cannot be accepted. */
export const verifyQuoteConsent = async ({ page, origin, artifacts }) => {
  let mode = 'available'
  const route = async (request) => {
    const response = await request.fetch()
    const body = await response.json()
    if (mode === 'unavailable') Object.assign(body.data, { monthlyQuote: null, messageQuotes: [], quotation: 'unavailable' })
    if (mode === 'missing') Object.assign(body.data, { monthlyQuote: null })
    if (mode === 'unpriced-type') Object.assign(body.data, {
      monthlyQuote: null, messageQuotes: [], quotation: 'unavailable', quotationIssue: 'NUMBER_TYPE_PRICE_REQUIRED',
    })
    if (mode === 'changed') Object.assign(body.data.monthlyQuote, { id: 'new-final-quote', amount: '6.25' })
    if (mode === 'expired') body.data.monthlyQuote.expiresAt = '2020-01-01T00:00:00.000Z'
    await request.fulfill({ response, json: body })
  }
  await page.route(/\/api\/v1\/comms\/sms-administration\/applications\/[^/]+\/inventory(?:\?|$)/, route)
  try {
    await page.goto(origin + '/admin/phone-numbers/new?country=GB'
      + '&application=9e90726b-163e-4bd9-869f-c986ae966e5e&step=chooseNumber')
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    const refresh = dialog.getByRole('button', { name: 'Refresh prices', exact: true })
    await dialog.getByRole('button', { name: 'Add 1 number · €5.50/month', exact: true }).waitFor()
    assert.equal(await refresh.count(), 0, 'A current price needs no refresh')
    mode = 'expired'
    await page.reload()
    await dialog.getByText('This price has expired.', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
    assert.equal(await dialog.getByText(/€\s?[0-9]|EUR [0-9]/).count(), 0, 'An expired amount is never shown')
    await page.screenshot({ path: join(artifacts, 'quote-expired.png'), fullPage: true })
    mode = 'changed'
    await refresh.click()
    await dialog.getByRole('button', { name: 'Add 1 number · €6.25/month', exact: true }).waitFor()
    await dialog.getByText('€6.25 a month per number', { exact: true }).waitFor()
    await page.screenshot({ path: join(artifacts, 'quote-changed.png'), fullPage: true })
    mode = 'missing'
    await page.reload()
    await dialog.getByText('The price couldn’t be loaded.', { exact: false }).waitFor()
    await refresh.waitFor()
    assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
    mode = 'unpriced-type'
    await refresh.click()
    await dialog.getByText('A monthly price has not been set for this number type in your billing region.').waitFor()
    assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
    mode = 'unavailable'
    await refresh.click()
    await dialog.getByText('Prices aren’t available on this Nessie server', { exact: false }).waitFor()
    assert.equal(await refresh.count(), 0, 'No bypass when quotation is unavailable')
    assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
    assert.equal(await dialog.getByText(/€\s?[0-9]|EUR [0-9]/).count(), 0)
    await page.screenshot({ path: join(artifacts, 'quote-unavailable.png'), fullPage: true })
  } finally {
    await page.unroute(/\/api\/v1\/comms\/sms-administration\/applications\/[^/]+\/inventory(?:\?|$)/, route)
  }
}
