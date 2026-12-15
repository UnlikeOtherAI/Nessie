import assert from 'node:assert/strict'
import { join } from 'node:path'
import { teamId } from './seed.mjs'
import { purchaseNumbers } from './purchase-steps.mjs'

const purchasePath = '/admin/phone-numbers/new?country=GB&application=9e90726b-163e-4bd9-869f-c986ae966e5e&step=chooseNumber'
const forgetPurchaseDrafts = (page) => page.evaluate(() => Object.keys(localStorage)
  .filter((key) => key.includes(':sms-purchase:')).forEach((key) => localStorage.removeItem(key))).catch(() => undefined)
const count = (calls, suffix) => calls.filter((row) => row.path.endsWith(suffix)).length
const until = async (check, timeout = 20_000) => {
  const deadline = Date.now() + timeout
  while (!await check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the automatic number setup')
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/** The production wizard with a synthetic payment boundary: never opens real Stripe. */
export const verifyNumberPayments = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'payment' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await forgetPurchaseDrafts(page)
    await page.goto(origin + purchasePath)
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await purchaseNumbers(dialog, { names: { '+44 7700 900789': 'Prepaid support' } })
    await dialog.getByRole('heading', { name: 'Pay for this number', exact: true }).waitFor()
    const operationId = new URL(page.url()).searchParams.get('operation')
    assert.ok(operationId)
    const savedUrl = page.url()
    await page.reload()
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    const reopened = new URL(savedUrl)
    reopened.searchParams.delete('operation')
    await page.goto(reopened.href)
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    // One line at the top, then the number's own row: its price, Pay, and not adding it. No Check status.
    await dialog.getByText('This number is €5.50 a month. Texts are paid from team credits.', { exact: true }).waitFor()
    await dialog.getByText('+44 7700 900789 · €5.50/month', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Check status', exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: "I've already paid", exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Finish adding number', exact: true }).count(), 0)
    const cancel = dialog.getByRole('button', { name: 'Don’t add this number', exact: true })
    await cancel.click({ trial: true })
    const cancelBox = await cancel.boundingBox()
    assert.ok(cancelBox && cancelBox.x >= 0 && cancelBox.x + cancelBox.width <= width,
      'Don’t add this number stays inside the phone viewport')
    const before = await control({})
    assert.equal(count(before.calls, '/purchase'), 1)
    assert.equal(count(before.calls, '/continue'), 0)
    await page.screenshot({ path: join(artifacts, `payment-required-${width}.png`), fullPage: true })

    await page.route('https://checkout.stripe.com/**', (route) => route.fulfill({
      contentType: 'text/html', body: '<html><body>Simulated secure payment; no charge.</body></html>',
    }))
    await dialog.getByRole('button', { name: 'Pay', exact: true }).click()
    await page.waitForURL('https://checkout.stripe.com/**')
    await page.goto(savedUrl)
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    // Merely returning from checkout is not proof of payment.
    assert.equal(count((await control({})).calls, '/continue'), 0)
    // The open payment screen notices processing and confirmation by itself.
    await control({ operationId, paymentState: 'payment_pending' })
    await dialog.getByText('Your payment is being processed.', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Pay', exact: true }).count(), 0)
    await page.screenshot({ path: join(artifacts, `payment-pending-${width}.png`), fullPage: true })
    await control({ operationId, paymentState: 'paid' })
    await page.waitForURL(/\/admin\/phone-numbers\/[a-f0-9-]+$/)
    await page.getByRole('heading', { name: 'Prepaid support', exact: true }).waitFor()
    const after = await control({})
    assert.equal(count(after.calls, '/continue'), 1, 'Paid numbers are added once, without another press')
    assert.equal(count(after.calls, '/purchase'), 1)
    // Several teams still use the already selected team, without asking again.
    await until(async () => count((await control({})).calls, '/routing') === 1)
    assert.equal(await page.getByLabel('Assigned team', { exact: true }).count(), 0)
    assert.equal(count((await control({})).calls, '/settings'), 1)
    await page.screenshot({ path: join(artifacts, `payment-number-${width}.png`), fullPage: true })
    await page.unroute('https://checkout.stripe.com/**')
  }
  // One team: the paid number is assigned to it and messaging is set up, with no further decision.
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'one-team' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await forgetPurchaseDrafts(page)
    await page.goto(origin + purchasePath)
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await purchaseNumbers(dialog)
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    const operationId = new URL(page.url()).searchParams.get('operation')
    await control({ operationId, paymentState: 'paid' })
    await page.waitForURL(/\/admin\/phone-numbers\/[a-f0-9-]+$/)
    // Left unnamed, the number is its own name.
    await page.getByRole('heading', { name: '+44 7700 900789', exact: true }).waitFor()
    await until(async () => count((await control({})).calls, '/routing') === 1)
    await page.getByText('Setting up messaging…', { exact: true }).waitFor({ state: 'detached' })
    const numberPath = new URL(page.url()).pathname
    await page.reload()
    assert.equal(await page.getByLabel('Assigned team', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('heading', { name: 'Which team will use this number?', exact: true }).count(), 0)
    const { calls } = await control({})
    assert.equal(count(calls, '/settings'), 1, 'Assigned once, through the settings route')
    assert.equal(count(calls, '/routing'), 1, 'Messaging set up once, through the routing route')
    await page.screenshot({ path: join(artifacts, `single-team-ready-${width}.png`), fullPage: true })
    // The default destination stays Clients inbox even when there is one eligible agent.
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberPath.split('/').at(-1))
    await page.getByRole('heading', { name: 'Where should incoming texts go?', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Where should incoming texts go?', exact: true })
      .getByText('Clients inbox', { exact: true }).waitFor()
    assert.equal(count((await control({})).calls, '/numbers/' + numberPath.split('/').at(-1)), 0,
      'Preselecting the agent saves nothing')
    await page.screenshot({ path: join(artifacts, `single-team-agent-${width}.png`), fullPage: true })
  }
  // A saved request can precede billing initiation; cancellation must remain durable while payment is processing.
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'payment' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await forgetPurchaseDrafts(page)
    await page.goto(origin + purchasePath)
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await purchaseNumbers(dialog, { names: { '+44 7700 900789': 'Cancelled request' } })
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    const operationId = new URL(page.url()).searchParams.get('operation')
    await control({ operationId, paymentState: 'not_started' })
    await page.reload()
    await dialog.getByRole('button', { name: 'Continue to payment', exact: true }).click()
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    await control({ operationId, paymentState: 'payment_pending' })
    await page.reload()
    // A payment is being processed, so not adding the number asks first: it has to be refunded.
    await dialog.getByRole('button', { name: 'Don’t add this number', exact: true }).click()
    await page.getByRole('dialog', { name: 'Don’t add this number?', exact: true })
      .getByRole('button', { name: 'Don’t add this number', exact: true }).click()
    await dialog.getByText('Cancellation is being processed.', { exact: false }).waitFor()
    await page.reload()
    await dialog.getByText('Cancellation is being processed.', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Choose number', exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Pay', exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Check status', exact: true }).count(), 0)
    await page.screenshot({ path: join(artifacts, `payment-cancellation-${width}.png`), fullPage: true })
    // The cancellation is asked again by itself until billing confirms it ended.
    await control({ operationId, paymentState: 'ended' })
    await dialog.getByText('Not added', { exact: true }).waitFor({ timeout: 20_000 })
    await dialog.getByRole('button', { name: 'Choose number', exact: true }).click()
    await dialog.getByRole('checkbox').first().waitFor({ state: 'attached' })
    assert.equal(new URL(page.url()).searchParams.get('operation'), null)
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}

/**
 * Several numbers at once: one purchase each, in turn, then one summary line, one payment row each, one not added
 * without a confirmation while nothing was paid, and one Done once every row has settled.
 */
export const verifySeveralNumbers = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'payment' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await forgetPurchaseDrafts(page)
    await page.goto(origin + purchasePath)
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await purchaseNumbers(dialog, { numbers: ['+44 7700 900789', '+44 7700 900790'],
      names: { '+44 7700 900790': 'Sales line' }, price: 'Add 2 numbers · €11.00/month' })
    await dialog.getByRole('button', { name: 'Pay', exact: true }).nth(1).waitFor()
    // The held payments can draw their rows from the directory a moment before the address names them.
    await page.waitForURL((url) => url.searchParams.get('operation')?.split(',').length === 2)
    const operations = new URL(page.url()).searchParams.get('operation')?.split(',') ?? []
    assert.equal(operations.length, 2, 'One operation per number')
    const purchases = (await control({})).calls.filter((call) => call.path.endsWith('/purchase'))
    assert.equal(purchases.length, 2, 'One purchase per number')
    await dialog.getByRole('heading', { name: 'Pay for these numbers', exact: true }).waitFor()
    await dialog.getByText('Each number is paid separately: 2 payments of €5.50 a month. Texts are paid from team '
      + 'credits.', { exact: true }).waitFor()
    await dialog.getByText('+44 7700 900789 · €5.50/month', { exact: true }).waitFor()
    await dialog.getByText('+44 7700 900790 · €5.50/month', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Done', exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Check status', exact: true }).count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, `payment-several-${width}.png`), fullPage: true })
    // A reload keeps both payments in place, and a second press of the priced button cannot buy twice.
    await page.reload()
    await dialog.getByRole('button', { name: 'Pay', exact: true }).nth(1).waitFor()
    // Nothing is paid for the first number yet, so not adding it needs no confirmation.
    const first = dialog.locator(`[data-sms-payment="${operations[0]}"]`)
    await first.getByRole('button', { name: 'Don’t add this number', exact: true }).click()
    await first.getByText('Not added', { exact: true }).waitFor()
    assert.equal(await page.getByRole('dialog', { name: 'Don’t add this number?', exact: true }).count(), 0)
    await control({ operationId: operations[1], paymentState: 'paid' })
    await dialog.locator(`[data-sms-payment="${operations[1]}"]`).getByText('Added', { exact: true }).waitFor()
    await page.screenshot({ path: join(artifacts, `payment-several-settled-${width}.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/admin/phone-numbers')
    assert.equal(count((await control({})).calls, '/purchase'), 2)
  }
}

/**
 * Billing's payment page is not readable for a moment after the purchase: in this session that is "Preparing
 * secure payment…" until the address arrives, never an interruption; on a resumed visit it still is one.
 */
export const verifyPaymentPreparing = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, scenario: 'payment' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await forgetPurchaseDrafts(page)
  await page.goto(origin + purchasePath)
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  // The purchase's own answer and the first status read come before the payment page exists.
  await control({ hideCheckout: 2 })
  await purchaseNumbers(dialog)
  await dialog.getByText('Preparing secure payment…', { exact: true }).waitFor()
  assert.equal(await dialog.getByText('Setup was interrupted', { exact: false }).count(), 0)
  assert.equal(await dialog.getByRole('button', { name: 'Continue to payment', exact: true }).count(), 0)
  await page.screenshot({ path: join(artifacts, 'payment-preparing-1280.png'), fullPage: true })
  await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor({ timeout: 20_000 })
  assert.equal(await dialog.getByText('Preparing secure payment…', { exact: true }).count(), 0)
  // A later visit that finds no payment page yet is a resumed attempt, and says so.
  await control({ hideCheckout: 1 })
  await page.reload()
  await dialog.getByText('Setup was interrupted. Continue from the last saved step.', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Continue to payment', exact: true }).waitFor()
}

/** Back from the number's checkout, paid or not, to the payment it belongs to, never to Channels. */
export const verifyCheckoutReturn = async ({ page, origin, control }) => {
  await control({ reset: true, scenario: 'payment' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await forgetPurchaseDrafts(page)
  await page.goto(origin + purchasePath)
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  await purchaseNumbers(dialog)
  await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
  const operationId = new URL(page.url()).searchParams.get('operation')
  // The checkout's cancel return lands on the app's root, as UOA sends it.
  await page.goto(origin + '/?uoa_billing=recurring_addon_cancel')
  await page.waitForURL((url) => url.pathname === '/admin/phone-numbers/new'
    && url.searchParams.get('operation') === operationId)
  await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Don’t add this number', exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('uoa_billing'), null, 'The outcome is consumed, not kept')
  // With nothing held, the return is the Numbers list.
  await control({ reset: true })
  await page.goto(origin + '/?uoa_billing=recurring_addon_success')
  await page.waitForURL((url) => url.pathname === '/admin/phone-numbers' && !url.search.includes('uoa_billing'))
  await page.getByRole('heading', { name: 'Phone numbers', exact: true }).waitFor()
}

/**
 * Prices that wait for the organisation's billing region: the same region choice as Credits and billing, in the
 * Add number step, and on to the prices once it is set. No dead end.
 */
export const verifyRegionDoorway = async ({ page, origin, artifacts, control }) => {
  for (const width of [1280, 390]) {
    await control({ reset: true, regionRequired: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await forgetPurchaseDrafts(page)
    await page.goto(origin + purchasePath)
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await dialog.getByText('Prices need the organisation’s billing region. Choose it to see them.', { exact: true })
      .waitFor()
    // One button per region, the detected one first in weight; one press sets it, with no Save or confirmation.
    const pounds = dialog.getByRole('button', { name: 'Bill in pounds (GBP)', exact: true })
    assert.match(await pounds.getAttribute('class'), /admin-button-primary/)
    await dialog.getByText('This can’t be changed later.', { exact: true }).waitFor()
    await page.screenshot({ path: join(artifacts, `region-doorway-${width}.png`), fullPage: true })
    await pounds.click()
    // Set: the step reads its prices again and carries on.
    await dialog.getByText('€5.50 a month per number', { exact: true }).waitFor()
    assert.equal(await dialog.locator('[data-sms-region-doorway]').count(), 0)
    await dialog.getByRole('button', { name: 'Add 1 number · €5.50/month', exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
}
