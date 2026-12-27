import assert from 'node:assert/strict'

/** A stale recipient can open the wrong record. A stale signup also has Resend and Remove. */
export const verifyPeopleResults = async ({ tab, width, open, signup = false }) => {
  const page = tab.locator('main')
  const actions = page.locator('table').getByRole('button', { name: signup ? /^Actions for / : /^Open / })
  const held = tab.locator('html[data-loading-people="true"]')
  const checkPending = async () => {
    await held.waitFor({ state: 'attached' })
    assert.equal(await actions.count(), 0, 'The old results were actionable while the next page was loading')
    assert.equal(await page.getByRole('button', { name: 'Show more', exact: true }).count(), 0)
    assert.equal(await page.getByText('Nobody matches.', { exact: true }).count(), 0)
    await tab.evaluate(() => window.dispatchEvent(new Event('newsletter:show-people')))
  }

  await open()
  await actions.first().waitFor()
  await page.getByRole('searchbox', { name: signup ? 'Search signups' : 'Search recipients' })
    .fill('not-a-match@example.test')
  assert.equal(await actions.count(), 0, 'The old results stayed actionable during the search delay')
  await checkPending()
  await page.getByText('Nobody matches.', { exact: true }).waitFor()

  if (width >= 1000) {
    await open()
    await actions.first().waitFor()
    const name = signup ? /^Could not add/ : /^Bounced/
    const filter = page.getByRole('radio', { name })
    if (await filter.isVisible()) {
      await filter.click()
    } else {
      await page.getByRole('button', { name: 'Show', exact: true }).click()
      await tab.getByRole('option', { name }).click()
    }
    await checkPending()
    await actions.first().waitFor()
    await page.getByText(signup ? 'The CRM asks for an approval' : 'Address does not exist', { exact: false })
      .locator('visible=true').first().waitFor()
  }
}
