import assert from 'node:assert/strict'

export const exerciseBoardSharing = async (page) => {
  const button = name => page.getByRole('button', { name, exact: true })
  const first = button('Share with your first team')
  const add = button('Share board')
  const dialog = page.getByRole('dialog')
  const team = dialog.getByRole('combobox', { name: 'Team' })
  const access = dialog.getByRole('combobox', { name: 'Access' })
  const share = dialog.getByRole('button', { name: 'Share board' })
  const table = page.getByRole('table', { name: 'Teams with access' })
  const row = name => table.getByRole('row').filter({ hasText: name })

  await first.click()
  assert.equal(await share.isDisabled(), true)
  await team.selectOption({ label: 'North Studio / Design' })
  assert.equal(await access.inputValue(), 'read')
  await share.click()
  await row('North Studio').getByText('Can view').waitFor()
  await add.click()
  assert.equal(await team.getByText('North Studio / Design').count(), 0)
  await team.selectOption({ label: 'Harbour Group / Delivery' })
  await access.selectOption('write')
  await share.click()
  await row('Delivery').getByText('Can edit').waitFor()
  await page.reload()
  await row('Design').getByText('Can view').waitFor()
  await row('Delivery').getByText('Can edit').waitFor()
  const edit = row('Delivery').getByRole('button')
  const bounds = await edit.boundingBox()
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width,
    'Edit access is visible without horizontal scrolling')

  await edit.click()
  await access.selectOption('read')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await row('Delivery').getByText('Can edit').waitFor()
  for (const label of ['Delivery', 'Design']) {
    await row(label).getByRole('button').click()
    await access.selectOption('')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await row(label).waitFor({ state: 'detached' })
  }
  await first.waitFor()
}
