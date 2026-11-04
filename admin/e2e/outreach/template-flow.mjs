import assert from 'node:assert/strict'

const template = (serial) => `/comms/outreach/templates/70000000-0000-4000-8000-${String(serial).padStart(12, '0')}`

/** The routed template pages and approval renderer, through their real query/mutation hooks. */
export const walkTemplateAndApproval = async ({ open, shoot, tab, width }) => {
  const picture = (name) => shoot(tab, `${name}-${width}.png`, { fullPage: true })
  const dialog = tab.getByRole('dialog')
  await open(tab, '/comms/outreach?tab=templates', 'help=0')
  await tab.getByText('Table ready', { exact: true }).waitFor()
  await picture('templates-home')
  await tab.getByText('Table ready', { exact: true }).click()
  await tab.getByRole('heading', { name: 'Table ready', exact: true }).waitFor()
  await tab.getByText('The approved wording keeps sending until this one is approved.').waitFor()
  await picture('template-whatsapp')
  await tab.getByRole('button', { name: 'Actions for English' }).click()
  await tab.getByRole('menuitem', { name: 'Submit for approval', exact: true }).click()
  await dialog.waitFor()
  await picture('template-submit')
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByText('Waiting for Meta', { exact: true }).waitFor()
  await picture('template-submitted')
  await tab.getByRole('button', { name: 'Actions for English' }).click()
  await tab.getByRole('menuitem', { name: 'Translate…', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'Into' }).selectOption('cs')
  await picture('template-translate')
  await dialog.getByRole('button', { name: 'Translate', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByText('Ahoj {{first_name}}, váš stůl je připravený.').waitFor()

  for (const [serial, channel, title] of [[1, 'SMS', 'Closed today'], [3, 'Email', 'Monthly hello']]) {
    await open(tab, template(serial), 'role=reader')
    await tab.getByRole('heading', { name: title, exact: true }).waitFor()
    await picture(`template-${channel.toLowerCase()}-reader`)
    await tab.getByText('English', { exact: true }).click()
    await dialog.getByRole('heading', { name: `${channel} · English`, exact: true }).waitFor()
    assert.equal(await dialog.getByRole('textbox', { name: 'Message', exact: true }).isEditable(), false)
    assert.equal(await dialog.getByRole('button', { name: 'Save', exact: true }).count(), 0)
    await picture(`template-${channel.toLowerCase()}-read-wording`)
    await tab.keyboard.press('Escape')
  }

  await open(tab, template(1))
  await tab.getByText('English', { exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Message', exact: true }).fill('Hi {{first_name}}, open tomorrow at 7!')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByText('Hi {{first_name}}, open tomorrow at 7!', { exact: true }).waitFor()

  await open(tab, '/fixture/approval', 'state=reading')
  const card = tab.getByTestId('outreach-approval-card')
  await card.getByText('Reading the list', { exact: false }).waitFor()
  assert.equal(await card.getByRole('button', { name: 'Send to 40 people' }).count(), 0)
  assert.equal(await card.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
  await picture('approval-reading')
  await open(tab, '/fixture/approval')
  await card.getByText('English (28)', { exact: true }).waitFor()
  await picture('approval-ready')
  await card.getByRole('button', { name: 'Send', exact: true }).click()
  await card.getByRole('button', { name: 'Send', exact: true }).waitFor({ state: 'detached' })
  await card.getByText('Winter menu', { exact: true }).waitFor()
  await picture('approval-sent')
}
