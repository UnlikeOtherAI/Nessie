import assert from 'node:assert/strict'
import { join } from 'node:path'
import { teamId } from './seed.mjs'

export const verifyTeamPrepaid = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
    await page.getByRole('heading', { name: 'Prepaid texts', exact: true }).waitFor()
    const credits = page.getByLabel(/^Additional credits for incoming texts/)
    const reserve = page.getByRole('button', { name: 'Set aside credits', exact: true })
    await credits.fill('0')
    assert.ok(await reserve.isDisabled())
    await credits.fill('10')
    await reserve.click()
    await page.getByText('Credits set aside: 10', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Credits set aside: 10', { exact: true }).waitFor()
    let loseResponse = true
    const keys = []
    await page.route('**/api/sms/teams/*/numbers/*/prepaid', async (route) => {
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
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await reserve.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, `team-prepaid-${width}.png`), fullPage: true })
    await page.unroute('**/api/sms/teams/*/numbers/*/prepaid')
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
