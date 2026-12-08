import { clickTab } from '../navigation/lib/page.mjs'

const TABS = 'What to show about the machines'
const at = (page) => page.locator('main').evaluate((main) => ({
  path: main.dataset.fixturePath, search: main.dataset.fixtureSearch,
}))

/**
 * Dev reaches a computer through Machines: the menu's Machines page (its
 * Capacity tab), then the computer's row in the table.
 */
export const openMachine = async (page, name, press = (locator) => locator.click()) => {
  const { path, search } = await at(page)
  if (path !== '/dev/machines') await press(page.getByRole('navigation', { name: 'Dev' }).getByTestId('dev-machines'))
  else if (search.includes('view=monitor')) await clickTab(page, TABS, 'Capacity')
  const row = page.locator('main').getByRole('button', { name: `Open ${name}`, exact: true })
  await row.waitFor({ timeout: 60_000 })
  await press(row)
}

/** The Capacity table's row for one computer. */
export const machineRow = (page, name) => page.locator('main [data-testid="dev-machines"] tr')
  .filter({ has: page.getByRole('button', { name: `Open ${name}`, exact: true }) })

/** The fleet monitor is Machines › Live load, its one address. */
export const openLiveLoad = async (page) => {
  await page.getByRole('navigation', { name: 'Dev' }).getByTestId('dev-machines').click()
  await clickTab(page, TABS, 'Live load')
  await page.locator('main[data-fixture-path="/dev/machines"][data-fixture-search="?view=monitor"]').waitFor()
}
