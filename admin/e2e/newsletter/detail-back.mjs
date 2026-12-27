// The wide memory-router fixture exercises ScreenHeader's page fallback.
// The phone uses the app shell's route Back, which this fixture does not mount.
const backToList = async (tab, title) => {
  const main = tab.locator('main')
  await main.getByRole('button', { name: /^Back from /u }).click()
  await main.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor()
}

export const verifyFormBack = async (tab, listTitle, name, setup) => {
  await backToList(tab, listTitle)
  const main = tab.locator('main')
  await main.getByText(name, { exact: true }).first().click()
  await main.getByText(setup, { exact: true }).first().waitFor()
  await backToList(tab, listTitle)
  await main.getByText(name, { exact: true }).first().waitFor()
}

export const verifyCampaignBack = async (tab, open, see, draft, sent) => {
  for (const [path, ready] of [[draft, 'Check before sending'], [sent, 'The first 24 hours']]) {
    await open(tab, path)
    await see(tab, ready)
    await backToList(tab, 'Newsletter')
    await see(tab, 'October hours')
  }
}
