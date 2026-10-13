export const attachmentSending = async ({
  adminUrl, assert, browser, createMailFixtures, expectNoErrors, newPage, shot,
}) => {
  for (const viewport of [{ height: 800, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    for (const source of ['gmail', 'mailbox']) {
      const fixture = createMailFixtures()
      const target = await newPage(browser, fixture, viewport)
      const { page } = target
      try {
        await page.goto(`${adminUrl}/mail/${source}/${source}-1/compose`)
        await page.getByRole('heading', { name: 'Compose email' }).waitFor()
        await page.getByRole('textbox', { name: 'To', exact: true }).fill('recipient@example.test')
        await page.getByRole('textbox', { name: 'Subject', exact: true }).fill('File export')
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Files attached.')
        await page.getByTestId('mail-compose-file-input').setInputFiles([
          { name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from([0, 255, 1, 254]) },
          { name: 'remove.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b') },
        ])
        await page.getByTestId('composer-attachment-chip').filter({ hasText: 'report.pdf' }).waitFor()
        await page.getByRole('button', { name: /Remove.*remove.csv/ }).click()
        await page.waitForFunction(() => Object.values(localStorage).some((value) => value.includes('report.pdf')
          && value.includes('attachmentId') && !value.includes('remove.csv')))
        await page.reload()
        await page.getByTestId('composer-attachment-chip').filter({ hasText: 'report.pdf' }).waitFor()
        assert(await page.getByTestId('composer-attachment-chip').count() === 1, 'removed file returned after reload')
        await shot(page, `${viewport.name}-${source}-outgoing-attachment`)
        await page.getByRole('button', { name: 'Send email' }).click()
        await page.getByTestId('connected-mail-sent').waitFor()
        const suffix = source === 'gmail' ? '/drafts' : '/send'
        const request = fixture.calls.find((call) => call.method === 'POST'
          && call.pathname.endsWith(`/${source}/${source}-1${suffix}`))
        assert(JSON.parse(request?.postData ?? '{}').attachmentIds?.length === 1,
          `${viewport.name} ${source} did not send exactly the retained attachment`)
        assert(fixture.calls.some((call) => call.method === 'DELETE' && call.pathname.startsWith('/api/attachments/')),
          'removed upload was not discarded')
      } finally {
        expectNoErrors(target.errors, fixture)
        await target.close()
      }
    }
  }
}
