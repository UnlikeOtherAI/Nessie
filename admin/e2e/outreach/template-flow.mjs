import assert from 'node:assert/strict'

const template = (serial) => `/comms/outreach/templates/70000000-0000-4000-8000-${String(serial).padStart(12, '0')}`

/** The routed template pages and approval renderer, through their real query/mutation hooks. */
export const walkTemplateAndApproval = async ({ open, press, shoot, tab, width }) => {
  const picture = (name) => shoot(tab, `${name}-${width}.png`, { fullPage: true })
  const dialog = tab.getByRole('dialog')
  await open(tab, '/fixture/setup')
  await tab.getByTestId('clients-setup-guide').waitFor()
  await picture('clients-setup-guide')
  await open(tab, '/comms/outreach?tab=templates', 'help=0')
  await tab.getByText('Table ready', { exact: true }).waitFor()
  await picture('templates-home')
  await tab.getByText('Table ready', { exact: true }).click()
  await tab.getByRole('heading', { name: 'Table ready', exact: true }).waitFor()
  await tab.getByText('The approved wording keeps sending until this one is approved.').locator('visible=true').waitFor()
  await picture('template-whatsapp')
  const actionsBox = await tab.getByRole('button', { name: 'Actions for English' }).boundingBox()
  if (!actionsBox || actionsBox.x < 0 || actionsBox.x + actionsBox.width > width) {
    throw new Error('Template actions must fit without horizontal scrolling')
  }
  await tab.getByRole('button', { name: 'Actions for English' }).click()
  await tab.getByRole('menuitem', { name: 'Submit for approval', exact: true }).click()
  await dialog.waitFor()
  await picture('template-submit')
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByText('Waiting for Meta', { exact: true }).waitFor()
  await tab.getByRole('heading', { name: 'Table ready', exact: true }).waitFor()
  await picture('template-submitted')
  await tab.getByRole('button', { name: 'Actions for English' }).click()
  await tab.getByRole('menuitem', { name: 'Translate…', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'Into' }).selectOption('cs')
  await picture('template-translate')
  await dialog.getByRole('button', { name: 'Translate', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByText('Ahoj {{first_name}}, váš stůl je připravený.').locator('visible=true').waitFor()

  for (const [serial, channel, title] of [[1, 'SMS', 'Closed today'], [3, 'Email', 'Monthly hello']]) {
    await open(tab, template(serial), 'role=reader')
    await tab.getByRole('heading', { name: title, exact: true }).waitFor()
    await picture(`template-${channel.toLowerCase()}-reader`)
    await tab.getByText('English', { exact: true }).click()
    await dialog.getByRole('heading', { name: `${channel} · English`, exact: true }).waitFor()
    const message = dialog.getByRole('textbox', { name: 'Message', exact: true })
    if (channel === 'Email') {
      // An email's wording is read in the email composer, as the words that leave, never a locked field.
      assert.equal(await message.count(), 0)
      await dialog.getByRole('document', { name: 'Message' }).waitFor()
    } else assert.equal(await message.isEditable(), false)
    assert.equal(await dialog.getByRole('button', { name: 'Save', exact: true }).count(), 0)
    await picture(`template-${channel.toLowerCase()}-read-wording`)
    await tab.keyboard.press('Escape')
  }

  await open(tab, template(1))
  await tab.getByText('English', { exact: true }).click()
  await dialog.getByRole('textbox', { name: /^Message/ }).fill('Hi {{first_name}}, open tomorrow at 7!')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByText('Hi {{first_name}}, open tomorrow at 7!', { exact: true }).locator('visible=true').waitFor()

  // The same draft and the same menu: only whether the server offers a template sender differs.
  for (const [channels, offered] of [['sender', 1], ['none', 0]]) {
    await open(tab, template(2), `channels=${channels}`)
    await tab.getByRole('button', { name: 'Actions for English' }).click()
    await tab.getByRole('menuitem', { name: 'Translate…', exact: true }).waitFor()
    const submit = tab.getByRole('menuitem', { name: 'Submit for approval', exact: true })
    // The endpoint list may answer after the menu opens, so the offered case waits for the item.
    if (offered) await submit.waitFor()
    assert.equal(await submit.count(), offered)
    if (!offered) await picture('template-no-whatsapp-number')
    await tab.keyboard.press('Escape')
  }

  // A connected template sender still sends no batch.
  await open(tab, '/comms/outreach', 'channels=sender&help=0')
  await tab.getByText('Saturday closure', { exact: true }).locator('visible=true').first().waitFor()
  await press('New batch')
  const from = dialog.getByRole('combobox', { name: /^Send from/ })
  await from.waitFor()
  const offeredFrom = await from.locator('option').allTextContents()
  assert.ok(offeredFrom.some((label) => label.startsWith('SMS')), 'the dialog has read its channels')
  assert.deepEqual(offeredFrom.filter((label) => label.startsWith('WhatsApp')), [])
  await tab.keyboard.press('Escape')

  await open(tab, '/fixture/approval', 'state=reading')
  const card = tab.getByTestId('outreach-approval-card')
  await card.getByText('Reading the list', { exact: false }).waitFor()
  assert.equal(await card.getByRole('button', { name: 'Send to 40 people' }).count(), 0)
  assert.equal(await card.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
  await picture('approval-reading')
  await open(tab, '/fixture/approval')
  await card.getByText('English (40)', { exact: true }).waitFor()
  await picture('approval-ready')
  await card.getByRole('button', { name: 'Send', exact: true }).click()
  await card.getByRole('button', { name: 'Send', exact: true }).waitFor({ state: 'detached' })
  await card.getByText('Approved. Open the batch to check delivery.', { exact: true }).waitFor()
  assert.equal(await card.getByText('As soon as you press Send', { exact: true }).count(), 0)
  await card.getByText('Hi Jana, our winter menu', { exact: false }).waitFor()
  await picture('approval-sent')

  await open(tab, '/fixture/approval', 'state=review-replaced')
  await card.getByRole('button', { name: 'Send', exact: true }).waitFor()
  await card.getByText('English (40)', { exact: true }).waitFor()
  await card.getByRole('button', { name: 'Send', exact: true }).click()
  await card.getByText('Hi Jana, these are the newly reviewed words.', { exact: false }).waitFor()
  await picture('approval-review-replaced')
  await card.getByRole('button', { name: 'Send', exact: true }).click()
  await card.getByRole('button', { name: 'Send', exact: true }).waitFor({ state: 'detached' })
}
