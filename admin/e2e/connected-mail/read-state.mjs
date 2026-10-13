/** Failure keeps provider unread truth and names the failed human action in its reader. */
export const readStateFailure = async ({
  adminUrl, assert, browser, expectNoErrors, createMailFixtures, newPage, shot,
}) => {
  for (const width of [1280, 390]) {
    for (const [source, accountId] of [['gmail', 'gmail-1'], ['mailbox', 'mailbox-1']]) {
      const fixture = createMailFixtures()
      fixture.failRead(true)
      const target = await newPage(browser, fixture, { height: 844, name: width === 1280 ? 'desktop' : 'phone', width })
      const page = target.page
      try {
        await page.goto(`${adminUrl}/mail/${source}/${accountId}`)
        await page.locator('#mailbox-thread-thread-1').click()
        await page.getByRole('alert').getByText('This email could not be marked as read.', { exact: true }).waitFor()
        if (width === 1280) {
          await page.locator('#mailbox-thread-thread-1').getByText('Unread', { exact: true }).waitFor()
        }
        assert(fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/read')).length === 1,
          'a failed human read must not repeatedly issue mark-read writes')
        await shot(page, `${width}-${source}-failed-read`)
        if (width === 1280) {
          fixture.failRead(false)
          await page.locator('#mailbox-thread-thread-2').click()
          await page.getByText('This email could not be marked as read.', { exact: true }).waitFor({ state: 'detached' })
        }
      } finally { expectNoErrors(target.errors, fixture); await target.close() }
    }
  }
}
