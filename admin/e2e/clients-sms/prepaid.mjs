import assert from 'node:assert/strict'
import { join } from 'node:path'
import { teamId } from './seed.mjs'

const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'

export const verifyTeamPrepaid = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
    await page.getByRole('heading', { name: 'Prepaid texts', exact: true }).waitFor()
    const credits = page.getByLabel(/^Additional credits for incoming texts/)
    const reserve = page.getByRole('button', { name: 'Set aside credits', exact: true })
    if (expectInlineValidation) assert.ok(await reserve.isEnabled())
    else assert.ok(await reserve.isDisabled())
    await reserve.click()
    if (expectInlineValidation) {
      assert.equal(await credits.getAttribute('aria-invalid'), 'true')
      await page.getByRole('alert').getByText('Required', { exact: true }).waitFor()
    }
    await page.screenshot({ path: join(artifacts, `team-prepaid-empty-validation-${width}.png`), fullPage: true })
    await credits.fill('0')
    if (expectInlineValidation) {
      await reserve.click()
      assert.equal(await credits.getAttribute('aria-invalid'), 'true')
      await page.getByRole('alert').getByText('Enter a number greater than zero.', { exact: true }).waitFor()
    } else assert.ok(await reserve.isDisabled())
    await page.screenshot({ path: join(artifacts, `team-prepaid-zero-validation-${width}.png`), fullPage: true })
    await credits.fill('10')
    await reserve.click()
    await page.getByText('Credits set aside: 10', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Credits set aside: 10', { exact: true }).waitFor()
    const recovery = page.waitForResponse((response) => response.request().method() === 'POST'
      && response.url().endsWith('/prepaid/reconcile'))
    await page.getByRole('button', { name: 'Check status', exact: true }).click()
    const recovered = await recovery
    assert.equal(recovered.status(), 200, 'Explicit recovery completes successfully')
    assert.deepEqual(recovered.request().postDataJSON(), {})
    await page.getByRole('button', { name: 'Check status', exact: true }).waitFor({ state: 'visible' })
    let loseResponse = true
    const keys = []
    await page.route('**/api/v1/comms/sms-administration/teams/*/numbers/*/prepaid', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      keys.push(route.request().postDataJSON().idempotencyKey)
      const response = await route.fetch()
      if (loseResponse) {
        loseResponse = false
        return route.fulfill({ status: 503, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Interrupted fixture response' } }) })
      }
      return route.fulfill({ response })
    })
    await credits.fill('25')
    await reserve.click()
    await page.getByRole('alert').waitFor()
    await reserve.click()
    await page.getByText('Credits have been set aside.', { exact: true }).waitFor()
    await page.getByText('Credits set aside: 35', { exact: true }).waitFor()
    assert.equal(keys.length, 2)
    assert.equal(keys[0], keys[1], 'Lost response reuses exact funding request')
    assert.equal(await credits.inputValue(), '')
    assert.equal(await page.getByRole('alert').count(), 0, 'Successful retry clears prior errors')
    assert.equal(await page.locator('.notification-toast').count(), 0, 'Inline errors are not duplicated as toasts')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await reserve.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, `team-prepaid-${width}.png`), fullPage: true })
    await page.unroute('**/api/v1/comms/sms-administration/teams/*/numbers/*/prepaid')
    await page.route('**/api/v1/billing-platform/billing/capability', (route) => route.fulfill({ json: { data: {
      canManageBilling: true,
        canReadTeamUsage: false, canReadStatement: true, scope: { organisationId: 'sms-fixture-org',
        teamId, tokenVersion: 1, userId: 'sms-fixture-owner' },
    } } }))
    await page.route('**/api/v1/comms/sms-administration/teams/*/numbers/*/prepaid', (route) => route.request().method() === 'POST'
      ? route.fulfill({ status: 402, json: { error: {
        code: 'BILLING_SMS_INSUFFICIENT_CREDITS', message: 'Not enough prepaid credit',
      } } }) : route.continue())
    await credits.fill('100')
    await reserve.click()
    await page.getByText('There are not enough available prepaid credits to set this amount aside.', { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Manage credits', exact: true }).waitFor()
    assert.equal(await page.locator('.notification-toast').count(), 0, 'Credit recovery is not covered by a duplicate toast')
    assert.equal(await credits.inputValue(), '100')
    await page.getByTestId('billing-recovery').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, `team-prepaid-refused-${width}.png`), fullPage: true })
    await page.unroute('**/api/v1/comms/sms-administration/teams/*/numbers/*/prepaid')
    await page.unroute('**/api/v1/billing-platform/billing/capability')
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
