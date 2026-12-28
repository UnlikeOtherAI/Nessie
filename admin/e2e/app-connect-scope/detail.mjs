import assert from 'node:assert/strict'

/** A retry reads the same app. It never confirms the Connect review. */
export const checkAppDetailRecovery = async (page, origin) => {
  const base = `${origin}/e2e/app-connect-scope/index.html?view=detail&connector=asana&connect=true&failAppRead=`
  const path = '/api/v1/integrations/apps/asana'
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  const missing = page.getByText('This app could not be found.', { exact: true })
  const review = page.getByRole('heading', { name: 'Review connection to Asana', exact: true })
  const expectReads = async (count) => {
    assert.deepEqual(await page.evaluate(() => window.appDetailReads), Array(count).fill(path))
    assert.deepEqual(await page.evaluate(() => window.__appConnectScopeFixture.calls), [])
  }
  await page.goto(base + '1')
  await retry.waitFor()
  await page.getByText('Could not open this app.', { exact: false }).waitFor()
  assert.equal(await missing.count(), 0)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await expectReads(1)
  await retry.click()
  await review.waitFor()
  await expectReads(2)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  await expectReads(2)

  for (const failure of ['404', 'gone']) {
    await page.goto(base + failure)
    if (failure === 'gone') {
      await review.waitFor()
      await page.evaluate(() => window.refreshAppDetail())
    }
    await missing.waitFor()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.equal(await retry.count(), 0)
    await expectReads(failure === '404' ? 1 : 2)
  }
}
