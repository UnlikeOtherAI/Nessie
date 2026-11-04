import assert from 'node:assert/strict'

/** Values entered on the batch page, through both a saved template and its own message. */
export const walkBatchFields = async ({ open, shoot, tab, width }) => {
  await open(tab, '/comms/outreach/templates/70000000-0000-4000-8000-000000000001')
  await tab.getByRole('textbox', { name: 'Field name', exact: true }).fill('opening_time')
  await tab.getByRole('button', { name: 'Add opening_time', exact: true }).click()
  await tab.getByText('English', { exact: true }).click()
  const dialog = tab.getByRole('dialog')
  await dialog.getByRole('textbox', { name: /^Message/ }).fill('Hi {{first_name}}, open at {{opening_time}}!')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByRole('link', { name: 'Batches', exact: true }).click()
  await tab.getByRole('button', { name: 'New batch', exact: true }).click()
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Opening time')
  await dialog.getByRole('combobox', { name: /^To/ }).selectOption({ label: 'Saturday bookings (42)' })
  await dialog.getByRole('combobox', { name: 'Template', exact: true })
    .selectOption('70000000-0000-4000-8000-000000000001')
  await dialog.getByRole('button', { name: 'Create draft', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByRole('textbox', { name: 'opening_time', exact: true }).fill('09:00')
  await tab.getByRole('textbox', { name: 'opening_time', exact: true }).press('Tab')
  await tab.getByText('Ready to review.', { exact: true }).waitFor()
  const savedFields = () => tab.evaluate(async () => {
    const list = (await (await fetch('/api/comms/outreach/batches')).json()).data.rows
    const row = list.find((item) => item.name === 'Opening time')
    return (await (await fetch(`/api/comms/outreach/batches/${row.id}`)).json()).data.fields
  })
  assert.deepEqual(await savedFields(), { opening_time: '09:00' })
  await tab.getByRole('textbox', { name: 'opening_time', exact: true }).scrollIntoViewIfNeeded()
  await shoot(tab, `flow-template-values-${width}.png`, { fullPage: true })

  // A different message supplies its own values and drops unused template values on the next edit.
  await tab.getByRole('combobox', { name: 'Template', exact: true }).selectOption('')
  await tab.getByRole('textbox', { name: /^Message/ }).fill('Hi {{first_name}}, come to {{location}}.')
  await tab.getByRole('textbox', { name: 'location', exact: true }).fill('Praha')
  await tab.getByRole('textbox', { name: 'location', exact: true }).press('Tab')
  await tab.getByText('Ready to review.', { exact: true }).waitFor()
  assert.deepEqual(await savedFields(), { location: 'Praha' })
  assert.equal(await tab.getByRole('textbox', { name: 'first_name', exact: true }).count(), 0)
  await tab.getByRole('textbox', { name: 'location', exact: true }).scrollIntoViewIfNeeded()
  await shoot(tab, `flow-message-values-${width}.png`, { fullPage: true })
}
