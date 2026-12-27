// The bridge installs before Dev finishes loading its translations. Wait for
// the actual control, then use the form TabBar selected for this width.
const choose = async (scope, role, label, name) => {
  const item = { name, exact: true }
  const group = { name: label, exact: true }
  const choice = scope.getByRole(role, item)
  const picker = scope.getByRole('button', group)
  await choice.or(picker).waitFor()
  if (await choice.isVisible()) {
    await choice.click()
    return
  }
  await picker.click()
  const menu = scope.page().getByRole('listbox', group)
  await menu.getByRole('option', item).click()
  await menu.waitFor({ state: 'hidden' })
}

export const openComputerSessions = async page => {
  const main = page.locator('main')
  await choose(main, 'tab', 'Computer view', 'Computer sessions')
  await main.locator('[data-session-catalog]').getByLabel('Session source', { exact: true }).waitFor()
}

export const chooseSessionSource = (page, name) =>
  choose(page.locator('main [data-session-catalog]'), 'radio', 'Session source', name)
