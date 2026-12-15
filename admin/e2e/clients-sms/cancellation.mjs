import assert from 'node:assert/strict'
import { join } from 'node:path'

const pending = 'fa3b0969-d3ce-477b-8931-9723e9fc3534'
const approvedWithNumbers = '9e90726b-163e-4bd9-869f-c986ae966e5e'

/** Cancel an application under review, see it kept as read-only history, and start again prefilled. */
export const verifyApplicationCancellation = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    // An approval that numbers use offers no cancellation.
    await page.goto(origin + '/admin/phone-numbers/applications/' + approvedWithNumbers + '?step=review')
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.getByText('This application is approved.', { exact: false }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: 'Cancel application', exact: true }).count(), 0)
    assert.equal(await page.getByRole('menuitem', { name: 'Cancel application', exact: true }).count(), 0)
    await page.goto(origin + '/admin/phone-numbers/applications/' + pending + '?step=review')
    await page.getByText('The provider review is pending.', { exact: false }).waitFor()
    const direct = page.getByRole('button', { name: 'Cancel application', exact: true })
    if (await direct.count()) await direct.first().click()
    else {
      await page.getByRole('button', { name: /More|Actions/ }).first().click()
      await page.getByRole('menuitem', { name: 'Cancel application', exact: true }).click()
    }
    const dialog = page.getByRole('dialog', { name: 'Cancel application', exact: true })
    await dialog.getByText('The provider review can’t be withdrawn and will still finish', { exact: false }).waitFor()
    await page.screenshot({ path: join(artifacts, `cancel-confirm-${width}.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Cancel application', exact: true }).click()
    await page.getByRole('heading', { name: 'Application cancelled', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: 'Application cancelled', exact: true }).waitFor()
    assert.equal(await page.getByRole('tablist', { name: 'Number setup steps', exact: true }).count(), 0)
    assert.equal(await page.getByRole('textbox').count(), 0, 'A cancelled application is read-only')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, `cancelled-application-${width}.png`), fullPage: true })
    await page.goto(origin + '/admin/phone-numbers?tab=applications')
    await page.getByRole('row').filter({ hasText: 'Czechia' }).filter({ hasText: 'UnlikeOtherAI s.r.o.' })
      .getByText('Cancelled', { exact: true }).waitFor()
    await page.goto(origin + '/admin/phone-numbers/applications/' + pending)
    await page.getByRole('button', { name: 'Start a new application', exact: true }).click()
    await page.getByRole('dialog', { name: 'Add number', exact: true }).waitFor()
    await page.waitForURL((url) => url.searchParams.get('step') === 'requirements')
    const started = new URL(page.url()).searchParams.get('application')
    assert.ok(started && started !== pending, 'Starting again opens a new application')
    // The new application is prefilled from the cancelled one and uses its saved evidence.
    await page.waitForFunction(() => [...document.querySelectorAll('input')]
      .some((input) => input.value === 'UnlikeOtherAI s.r.o.'))
    await page.getByRole('group', { name: 'Power of attorney', exact: true })
      .getByRole('button', { name: 'Replace', exact: true }).waitFor()
    await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
    await page.screenshot({ path: join(artifacts, `cancel-started-again-${width}.png`), fullPage: true })
    const { calls } = await control({})
    assert.equal(calls.filter((call) => call.path.endsWith('/cancel')).length, 1)
  }
  // The Applications list offers the same action in each cancellable row's menu, without opening the row.
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/phone-numbers?tab=applications')
    const rows = page.getByRole('row')
    const approvedRow = rows.filter({ hasText: 'United Kingdom' }).filter({ hasText: 'UnlikeOtherAI Ltd' })
    await approvedRow.waitFor()
    assert.equal(await approvedRow.getByRole('button', { name: 'Application actions', exact: true }).count(), 0,
      'An approval that numbers use has no row menu')
    const pendingRow = rows.filter({ hasText: 'Czechia' }).filter({ hasText: 'UnlikeOtherAI s.r.o.' })
    await pendingRow.getByRole('button', { name: 'Application actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Cancel application', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Cancel application', exact: true })
    await dialog.getByText('The provider review can’t be withdrawn and will still finish', { exact: false }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/admin/phone-numbers', 'The row menu never opens the row')
    await page.screenshot({ path: join(artifacts, `cancel-row-menu-${width}.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Cancel application', exact: true }).click()
    await pendingRow.getByText('Cancelled', { exact: true }).waitFor()
    assert.equal(await pendingRow.getByRole('button', { name: 'Application actions', exact: true }).count(), 0)
    assert.equal(new URL(page.url()).pathname, '/admin/phone-numbers')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
