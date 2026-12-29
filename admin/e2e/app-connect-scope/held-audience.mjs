import assert from 'node:assert/strict'

export const checkHeldAudience = async (page, origin) => {
  await page.goto(`${origin}/e2e/app-connect-scope/index.html?view=edit-audience&connector=asana&holdAudience=1`)
  const edit = page.getByRole('button', { name: 'Edit audience' })
  const dialog = page.getByRole('dialog', { name: 'Edit audience' })
  const account = dialog.getByTestId('app-audience-account-label')
  const audience = dialog.getByLabel('Choose who this app connection is for')
  const address = dialog.getByRole('combobox', { name: 'Address line' })
  const save = dialog.getByRole('button', { name: 'Save audience' })
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  await edit.click()
  await account.fill('Updated Workspace')
  await audience.click()
  const menu = page.getByRole('listbox', { name: 'Choose who this app connection is for' })
  await menu.getByRole('option', { name: 'Custom', exact: true }).click()
  assert.equal(await save.isEnabled(), false)
  await address.fill('Morgan')
  await page.getByRole('option', { name: 'Morgan Rivers' }).click()
  await address.press('Escape')
  await save.click()

  const path = '/api/v1/integrations/app-connections/77777777-7777-4777-8777-777777777777/audience'
  await page.waitForFunction(target => window.__appConnectScopeFixture.calls.some(call => call.path === target), path)
  // The mock records the PUT synchronously. React Query can publish pending on a later render.
  // The response cannot finish until the explicit release below.
  await dialog.locator('input[data-testid="app-audience-account-label"]:disabled').waitFor()
  assert.ok(await account.isDisabled())
  assert.ok(await audience.isDisabled())
  assert.ok(await address.isDisabled())
  assert.ok(await cancel.isDisabled())
  assert.ok(await save.isDisabled())
  await page.evaluate(() => window.dispatchEvent(new Event('resume-audience-save')))
  await dialog.waitFor({ state: 'hidden' })
  await edit.click()
  assert.equal(await account.inputValue(), 'Updated Workspace')
  await dialog.getByText('Morgan Rivers', { exact: true }).waitFor()
  assert.ok(await save.isEnabled())
  assert.deepEqual(await page.evaluate(() =>
    window.__appConnectScopeFixture.calls.filter(call => call.path.endsWith('/audience'))), [{
    path,
    body: {
      accountLabel: 'Updated Workspace', scopeType: 'custom',
      customAudience: { userIds: ['99999999-9999-4999-8999-999999999999'], projectIds: [], allProjects: false },
    },
  }])
}
