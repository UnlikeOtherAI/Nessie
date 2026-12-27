import assert from 'node:assert/strict'

/** In late-campaigns, typing the name releases the list that a direct link overtook. */
export const copyFirstCampaign = async (tab) => {
  const dialog = tab.getByRole('dialog')
  const past = dialog.getByRole('tab', { name: /^Past(?: campaigns)?$/ })
  const name = dialog.getByRole('textbox', { name: 'Name' })
  await name.waitFor()
  assert.equal(await past.count(), 0)
  await name.fill('Copy the first email')
  await past.click()
  const choice = dialog.getByRole('combobox', { name: 'Which campaign' })
  assert.ok(await choice.inputValue())
  // Accept the displayed option without changing it. A blank draft would offer Write the email.
  await dialog.getByRole('radio', { name: /^A past campaign/ }).check()
  await dialog.getByRole('button', { name: 'Create campaign' }).click()
  await tab.getByRole('button', { name: 'Edit the email' }).waitFor()
}

/** In saving-design, the draft exists but the subject and preview request is still outstanding. */
export const createWithDesign = async (tab) => {
  const dialog = tab.getByRole('dialog')
  const create = dialog.getByRole('button', { name: 'Create campaign' })
  await create.click()
  await tab.locator('html[data-saving-design="true"]').waitFor({ state: 'attached' })
  await dialog.getByRole('button', { disabled: true, name: 'Choose another design' }).waitFor()
  assert.ok(await create.isDisabled())
  assert.ok(await dialog.getByRole('button', { exact: true, name: 'Cancel' }).isDisabled())
  assert.ok(await dialog.getByRole('textbox', { name: 'Name' }).isDisabled())
  await tab.keyboard.press('Escape')
  assert.ok(await dialog.isVisible())
  await tab.evaluate(() => window.dispatchEvent(new Event('newsletter:save-design')))
}
