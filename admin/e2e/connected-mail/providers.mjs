/** Provider entry uses the same address-first flow at both product widths. */
export const iCloudProvider = async ({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot }) => {
  for (const width of [1280, 390]) {
    const target = await newPage(browser, fixture, { height: 844, name: width === 1280 ? 'desktop' : 'phone', width })
    try {
      await target.page.goto(`${adminUrl}/mail`)
      await target.page.locator('#admin-shell-main').getByRole('button', { name: 'Connect a mailbox' }).click()
      const chooser = target.page.getByRole('dialog', { name: 'Connect a mailbox' })
      await chooser.getByRole('button', { name: /iCloud Mail/ }).waitFor()
      await shot(target.page, `${width}-icloud-provider-picker`)
      await chooser.getByRole('button', { name: /iCloud Mail/ }).click()
      const setup = target.page.getByRole('dialog', { name: 'Connect email' })
      await setup.getByText('Enter your iCloud email address and continue.', { exact: false }).waitFor()
      assert(await target.page.getByRole('dialog').count() === 1, 'iCloud stacked duplicate setup dialogs')
      await shot(target.page, `${width}-icloud-address-setup`)
      await setup.getByRole('button', { name: 'Cancel' }).click()
      await setup.waitFor({ state: 'detached' })
    } finally { expectNoErrors(target.errors, fixture); await target.close() }
  }
}
