// Actual router journeys: header Back must pop/replace, leaving browser Forward usable.
export const mailBackJourneys = async ({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot }) => {
  for (const viewport of [
    { height: 844, name: 'phone', width: 390 },
    { height: 1024, name: 'tablet', width: 768 },
    { height: 800, name: 'desktop', width: 1280 },
  ]) {
    const target = await newPage(browser, fixture, viewport)
    const { page } = target
    try {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const account = `${adminUrl}/mail/gmail/gmail-1?filter=unread`
      await page.goto(account)
      await page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()
      await page.getByLabel('Search mail').fill('private retained search')
      await page.getByLabel('Search mail').press('Enter')
      await page.getByRole('button', { name: 'New email', exact: true }).click()
      await page.getByRole('heading', { name: 'Compose email' }).waitFor()
      await page.getByRole('button', { name: 'Back to Mailboxes', exact: true }).click()
      await page.waitForURL(account)
      await page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()
      assert(await page.getByLabel('Search mail').inputValue() === 'private retained search',
        `${viewport.name}: compose Back lost the mounted mailbox search`)
      assert(new URL(page.url()).searchParams.get('filter') === 'unread', 'Back lost the unread filter')
      await page.goForward()
      await page.getByRole('heading', { name: 'Compose email' }).waitFor()
      await page.goBack()
      await page.waitForURL(account)
      await shot(page, `${viewport.name}-mail-back-context`)

      // A cold compose has no in-app predecessor. Its Back replaces with the
      // account and carries only the account's declared filter state.
      await page.goto(`${adminUrl}/mail/gmail/gmail-1/compose?filter=unread&reply=message-1&threadId=thread-1`)
      await page.getByRole('heading', { name: 'Compose email' }).waitFor()
      await page.getByRole('button', { name: 'Back to Mailboxes', exact: true }).click()
      await page.waitForURL(account)
      assert(!new URL(page.url()).searchParams.has('reply'), 'compose-only state followed cold Back')

      // A chat's real email doorway gives the mail flow a cross-section origin.
      fixture.showDoorway()
      await page.goto(`${adminUrl}/channels/${fixture.ids.channel}`)
      const card = page.getByTestId('email-chat-card')
      await card.getByRole('button', { name: /Casey.*Launch checklist/ }).click()
      const readBeforeOpen = fixture.calls.filter((call) => call.method === 'POST'
        && call.pathname.endsWith('/threads/thread-1/read')).length
      const humanRead = viewport.name === 'phone'
        ? page.waitForResponse((response) => response.request().method() === 'POST'
          && new URL(response.url()).pathname.endsWith('/threads/thread-1/read'))
        : null
      await card.getByRole('button', { name: 'Show whole email' }).click()
      await page.getByRole('button', { name: 'Reply', exact: true }).click()
      await page.getByRole('heading', { name: 'Compose email' }).waitFor()
      await page.locator('#admin-shell-main').getByRole('button', { name: 'Back', exact: true }).click()
      // Phone returns to the thread it replied from; wide layouts opened the
      // email in the chat dialog, so compose Back returns straight to chat.
      if (viewport.name === 'phone') {
        await page.waitForURL(/\/threads\/thread-1$/)
        await humanRead
        const reads = fixture.calls.filter((call) => call.method === 'POST'
          && call.pathname.endsWith('/threads/thread-1/read'))
        assert(reads.length === readBeforeOpen + 1, 'the first phone open must mark unread mail read exactly once')
        assert(JSON.parse(reads.at(-1).postData).messageIds.join(',') === 'message-1',
          'the first phone open marked messages it did not display')
        await page.locator('#admin-shell-main').getByRole('button', { name: 'Back', exact: true }).click()
      }
      await page.waitForURL(`${adminUrl}/channels/${fixture.ids.channel}`)
      await card.waitFor()
      await shot(page, `${viewport.name}-mail-back-chat-origin`)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      assert(!overflow, `${viewport.name}: page overflows horizontally`)
    } finally {
      expectNoErrors(target.errors, fixture)
      await target.close()
    }
  }
}
