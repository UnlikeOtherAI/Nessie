import assert from 'node:assert/strict'

/** No delivery can use an earlier version while the sender sees a different email. */
export const verifySetupRecovery = async ({ tab, open }) => {
  const delivery = async disabled => {
    for (const name of ['Send a test to my inbox', 'Send…', 'Schedule…']) {
      await tab.getByRole('button', { name, exact: true, disabled }).waitFor()
    }
  }
  const held = tab.locator('html[data-saving-design="true"]')
  const release = () => tab.evaluate(() => window.dispatchEvent(new Event('newsletter:save-design')))
  const subject = tab.getByRole('textbox', { name: 'Subject line' })
  const refusal = tab.getByText('That change could not be saved. Try again.', { exact: true })
  const revised = 'Updated collection times'
  await open('refuse-setup')
  await delivery(false)
  const original = await subject.inputValue()
  await subject.fill(revised)
  await delivery(true)
  await subject.blur()
  await held.waitFor({ state: 'attached' })
  await delivery(true)
  await release()
  await refusal.waitFor()
  assert.equal(await subject.inputValue(), revised)
  await delivery(true)
  await subject.fill(original)
  await refusal.waitFor({ state: 'detached' })
  await delivery(false)

  // A different field saving cannot clear the subject's refusal.
  await open('refuse-setup')
  await delivery(false)
  await subject.fill(revised)
  await subject.blur()
  await held.waitFor({ state: 'attached' })
  await release()
  await refusal.waitFor()
  const recipients = tab.getByRole('combobox', { name: 'Recipients' })
  await recipients.selectOption('50000000-0000-4000-8000-000000000002')
  await tab.getByText('96 people are on this list.', { exact: false }).waitFor()
  await delivery(true)
  await subject.focus()
  await subject.blur()
  await delivery(false)
  await tab.getByRole('button', { name: 'Send…', exact: true }).click()
  const dialog = tab.getByRole('dialog')
  await dialog.getByText(revised, { exact: false }).waitFor()
  await dialog.getByText('Workshop alumni', { exact: false }).waitFor()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

  await open('saving-design')
  await delivery(false)
  await recipients.selectOption('50000000-0000-4000-8000-000000000002')
  await held.waitFor({ state: 'attached' })
  await delivery(true)
  await release()
  await delivery(false)
}
