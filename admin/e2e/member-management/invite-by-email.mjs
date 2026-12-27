// With the project guest option, the invitation methods can collapse even
// inside a desktop dialog. Follow whichever control the TabBar presents.
export async function chooseInviteByEmail(page) {
  const dialog = page.getByRole('dialog')
  const method = { name: 'How to add someone', exact: true }
  const email = { name: 'Invite by email', exact: true }
  await dialog.getByRole('tab', email).or(dialog.getByRole('button', method)).click()
  const field = dialog.locator('#invite-email')
  const option = page.getByRole('listbox', method).getByRole('option', email)
  await field.or(option).waitFor()
  if (await option.isVisible()) await option.click()
  await field.waitFor()
}
