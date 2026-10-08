import assert from 'node:assert/strict'
import { join } from 'node:path'

/** The production wizard with a synthetic payment boundary: never opens real Stripe. */
export const verifyNumberPayments = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'payment' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/phone-numbers/new?country=GB'
      + '&application=9e90726b-163e-4bd9-869f-c986ae966e5e&step=chooseNumber')
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await dialog.getByLabel(/^Available mobile number/).selectOption('+44 7700 900789')
    await dialog.getByLabel(/^Number name/).fill('Prepaid support')
    await dialog.getByText("You'll choose the team that pays for texts", { exact: false }).waitFor()
    await dialog.getByRole('checkbox').check()
    await dialog.getByRole('button', { name: 'Add sample number', exact: true }).click()
    await dialog.getByRole('heading', { name: 'Pay for this number', exact: true }).waitFor()
    const operationId = new URL(page.url()).searchParams.get('operation')
    assert.ok(operationId)
    const savedUrl = page.url()
    await page.reload()
    await dialog.getByRole('button', { name: 'Open secure payment', exact: true }).waitFor()
    await dialog.getByText('+44 7700 900789', { exact: true }).waitFor()
    await dialog.getByText('EUR 5.50 per number / month.', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Finish adding number', exact: true }).count(), 0)
    const before = await control({})
    assert.equal(before.calls.filter((row) => row.path.endsWith('/purchase')).length, 1)
    assert.equal(before.calls.filter((row) => row.path.endsWith('/continue')).length, 0)
    await page.screenshot({ path: join(artifacts, `payment-required-${width}.png`), fullPage: true })

    await page.route('https://checkout.stripe.com/**', (route) => route.fulfill({
      contentType: 'text/html', body: '<html><body>Simulated secure payment; no charge.</body></html>',
    }))
    await dialog.getByRole('button', { name: 'Open secure payment', exact: true }).click()
    await page.waitForURL('https://checkout.stripe.com/**')
    await page.goto(savedUrl)
    await dialog.getByRole('button', { name: 'Open secure payment', exact: true }).waitFor()
    // Merely returning from checkout is not proof of payment.
    assert.equal(await dialog.getByRole('button', { name: 'Finish adding number', exact: true }).count(), 0)
    await control({ operationId, paymentState: 'payment_pending' })
    await dialog.getByRole('button', { name: "I've already paid", exact: true }).click()
    await dialog.getByText('Your payment is being processed.', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Open secure payment', exact: true }).count(), 0)
    await page.screenshot({ path: join(artifacts, `payment-pending-${width}.png`), fullPage: true })

    await control({ operationId, paymentState: 'paid' })
    await dialog.getByRole('button', { name: 'Check status', exact: true }).click()
    await dialog.getByText('Payment confirmed.', { exact: false }).waitFor()
    const checked = await control({})
    assert.equal(checked.calls.filter((row) => row.path.endsWith('/continue')).length, 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, `payment-paid-${width}.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Finish adding number', exact: true }).click()
    await page.waitForURL(/\/admin\/phone-numbers\/[a-f0-9-]+$/)
    const after = await control({})
    assert.equal(after.calls.filter((row) => row.path.endsWith('/continue')).length, 1)
    assert.equal(after.calls.filter((row) => row.path.endsWith('/purchase')).length, 1)
    await page.unroute('https://checkout.stripe.com/**')
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
