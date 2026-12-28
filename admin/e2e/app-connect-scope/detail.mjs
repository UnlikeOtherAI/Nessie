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
  await checkAccountRemoval(page, origin)
}

const checkAccountRemoval = async (page, origin) => {
  const base = `${origin}/e2e/app-connect-scope/index.html?view=detail&connector=asana&accounts=`
  const remove = page.getByTestId('app-detail-remove')
  const confirm = page.getByTestId('confirm-dialog-confirm')
  const first = '/api/v1/integrations/app-connections/33333333-3333-3333-8333-333333333333'
  const second = '/api/v1/integrations/app-connections/44444444-4444-4444-8444-444444444444'
  const deletes = () => page.evaluate(() => window.appDetailDeletes)
  const refresh = () => page.evaluate(() => window.refreshAppDetail())
  for (const variant of ['replaced', 'restricted']) {
    await page.goto(base + variant)
    await remove.click()
    await confirm.waitFor()
    await refresh()
    await confirm.waitFor({ state: 'hidden' })
    if (variant === 'replaced') await page.getByText('New account', { exact: true }).waitFor()
    else assert.equal(await remove.count(), 0)
    await refresh()
    await remove.waitFor()
    await page.getByText('Reviewed channel account', { exact: true }).waitFor()
    assert.equal(await confirm.count(), 0)
    assert.deepEqual(await deletes(), [])
  }

  for (const variant of ['partial', 'stale']) {
    await page.goto(base + variant)
    await remove.click()
    await confirm.click()
    if (variant === 'stale') {
      const retry = page.getByRole('button', { name: 'Retry', exact: true })
      await retry.waitFor()
      assert.equal(await remove.count(), 0)
      assert.equal(await page.getByTestId('app-connections').count(), 0)
      assert.deepEqual(await deletes(), [first, second])
      await retry.click()
    }
    await page.getByText('We couldn’t remove this app. Try again.', { exact: true }).waitFor()
    await page.getByText('Waiting project account', { exact: true }).waitFor()
    assert.equal(await page.getByText('Reviewed channel account', { exact: true }).count(), 0)
    await confirm.waitFor({ state: 'detached' })
    assert.deepEqual(await deletes(), [first, second])
    await remove.click()
    await confirm.click()
    await page.getByTestId('app-detail-tab-accounts').waitFor({ state: 'detached' })
    await confirm.waitFor({ state: 'hidden' })
    assert.deepEqual(await deletes(), [first, second, second])
    assert.equal(await page.evaluate(() => window.appDetailReads.length), variant === 'stale' ? 4 : 3)
  }
}
