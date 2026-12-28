// With the project guest option, the invitation methods can collapse even
// inside a desktop dialog. Follow whichever control the TabBar presents.
export const chooseInviteByEmail = (page) => chooseInviteMethod(page, 'Invite by email', '#invite-email')
export const chooseInviteGuest = (page) => chooseInviteMethod(page, 'Invite a guest', '#guest-email')

async function chooseInviteMethod(page, label, input) {
  const dialog = page.getByRole('dialog')
  const method = { name: 'How to add someone', exact: true }
  const choice = { name: label, exact: true }
  await dialog.getByRole('tab', choice).or(dialog.getByRole('button', method)).click()
  const field = dialog.locator(input)
  const option = page.getByRole('listbox', method).getByRole('option', choice)
  await field.or(option).waitFor()
  if (await option.isVisible()) await option.click()
  await field.waitFor()
}
