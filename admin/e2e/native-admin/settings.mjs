/** Your settings draws the same screens as Admin's personal pages, at addresses of its own. */
export async function opensInSettings({ page, base }, address) {
  await page.goto(base + '/settings/' + address)
  await page.waitForFunction(path => {
    const { owner, path: presented, screen } = window.probe ?? {}
    return !!owner && presented === path && screen.items?.some(item => item.kind !== 'loading')
  }, '/settings/' + address)
}
