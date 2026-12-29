import assert from 'node:assert/strict'

const alumni = '50000000-0000-4000-8000-000000000002'

/** Hold the real list picker open through a failed directory read, then recover in place. */
export const verifyListRecovery = async (tab, open, kind) => {
  const campaign = kind === 'campaign'
  const contact = kind === 'contact'
  const route = contact ? '/comms/contact-forms'
    : `/comms/newsletter?${campaign ? 'new' : 'tab=forms&newForm'}=1&list=${alumni}`
  await open(tab, route, contact ? 'state=empty,retry-lists' : 'state=retry-lists')
  if (contact) await tab.locator('main').getByRole('button', { name: 'New contact form' }).first().click()
  const dialog = tab.getByRole('dialog')
  const create = dialog.getByRole('button', { name: campaign ? 'Create campaign' : 'Create form', exact: true })
  const list = dialog.getByRole('combobox', { name: campaign ? /^Send to/ : /^People join/ })
  const name = dialog.getByRole('textbox', { name: /^Name/ })
  await dialog.getByRole('status', { name: 'Loading contact lists…' }).waitFor()
  assert.equal(await list.count(), 0)
  assert.equal(await create.isDisabled(), true)
  await name.fill('Summer fair')
  await dialog.getByText('Could not load contact lists.', { exact: false }).waitFor()
  assert.equal(await create.isDisabled(), true)
  await name.press('Enter')
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
  await list.waitFor()
  assert.equal(await name.inputValue(), 'Summer fair')
  assert.equal(await create.isEnabled(), true)
  if (contact) {
    // A contact form still only offers existing lists that require consent.
    assert.equal(await list.locator(`option[value="${alumni}"]`).count(), 0)
    await list.getByRole('option', { name: /Wholesale enquiries/ }).waitFor({ state: 'attached' })
    assert.match(await list.locator('option:checked').textContent(), /Summer fair/)
  } else assert.equal(await list.inputValue(), alumni, 'the selected contact list survived retry')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
}
