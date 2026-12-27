import assert from 'node:assert/strict'

/** Runs only against the disposable number in the local SMS review server. */
export const verifyNumberEditRecovery = async (page) => {
  const settings = '**/api/v1/comms/sms-administration/numbers/*/settings'
  const dialog = page.getByRole('dialog', { name: 'Edit number', exact: true })
  const open = () => page.getByRole('button', { name: 'Edit number', exact: true }).click()
  const close = async () => {
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const name = dialog.getByLabel(/^Number name/)
  const retry = dialog.getByRole('button', { name: 'Retry', exact: true })
  const conflict = dialog.getByText('Updated by someone else just now', { exact: true })

  // Save someone else's change first, then let the mock reject the original request as stale.
  await page.route(settings, async (route) => {
    const body = route.request().postDataJSON()
    await route.fetch({ postData: { ...body, name: 'New partnerships' } })
    await route.continue()
  }, { times: 1 })
  await open()
  await name.fill('Refused name')
  await name.press('Tab')
  await conflict.waitFor()
  await page.getByRole('heading', { name: 'New partnerships', exact: true }).waitFor()
  assert.equal(await name.inputValue(), 'New partnerships')
  await close()
  await open()
  await conflict.waitFor()
  assert.equal(await name.inputValue(), 'New partnerships')
  assert.equal(await retry.count(), 0, 'A stale write must never be retried against the newer revision')

  // An outage leaves a draft. Retry must send what is on screen.
  await page.route(settings, (route) => route.fulfill({
    status: 503, json: { error: { code: 'SMS_REVIEW', message: 'Number settings temporarily unavailable.' } },
  }), { times: 1 })
  await name.fill('Partnerships')
  await name.press('Tab')
  await retry.waitFor()
  await close()
  await open()
  assert.equal(await name.inputValue(), 'Partnerships')
  await retry.click()
  await dialog.getByText('Saved', { exact: true }).waitFor()
  await close()
  await page.getByRole('heading', { name: 'Partnerships', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Resume sending', exact: true }).waitFor()
}
