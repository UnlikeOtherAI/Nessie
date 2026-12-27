import assert from 'node:assert/strict'

/** Done joins a pending autosave. A refusal must keep the canvas open with the same work. */
export const verifyBuilderRecovery = async ({ tab, width, press, see, conflict }) => {
  await see(tab, 'No subject yet')
  if (width < 1024) await press(tab, 'Add block')
  await tab.getByTestId('drawer-item:Divider').getByRole('button', { name: /^Divider/ }).click()
  const blocks = tab.locator('iframe#preview-frame').contentFrame().locator('.nl-agent-block')
  await blocks.first().waitFor()
  await tab.locator('html[data-saving-content="true"]').waitFor({ state: 'attached' })
  await press(tab, 'Done')
  await tab.evaluate(() => window.dispatchEvent(new Event('newsletter:refuse-content')))
  await see(tab, 'Not saved')
  assert.equal(await blocks.count(), 1)
  if (conflict) {
    await see(tab, 'Somebody else changed this email')
    await tab.getByRole('button', { name: 'Load the newer version' }).waitFor()
    assert.equal(await tab.getByRole('button', { name: 'Try again', exact: true }).count(), 0)
    await press(tab, 'Done')
    await tab.getByRole('button', { name: 'Write the email' }).waitFor()
    return
  }
  await see(tab, 'Your last change could not be saved.')
  await press(tab, 'Try again')
  await tab.getByText('Saved', { exact: true }).waitFor()
  // A successful retry must not fulfil the earlier Done press.
  await press(tab, 'Done')
  await tab.getByRole('button', { name: 'Edit the email' }).click()
  await blocks.first().waitFor()
  assert.equal(await blocks.count(), 1)
}
