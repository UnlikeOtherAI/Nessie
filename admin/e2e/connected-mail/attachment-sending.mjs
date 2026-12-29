import { gmailUndoJourneys } from './gmail-undo.mjs'

export const attachmentSending = async ({
  adminUrl, assert, browser, createMailFixtures, expectNoErrors, newPage, shot,
}) => {
  await gmailUndoJourneys(browser, adminUrl)
  for (const viewport of [{ height: 800, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    for (const source of ['gmail', 'mailbox']) {
      const fixture = createMailFixtures()
      const target = await newPage(browser, fixture, viewport)
      const { page } = target
      try {
        await page.goto(`${adminUrl}/mail/${source}/${source}-1/compose`)
        await page.getByRole('heading', { name: 'Compose email' }).waitFor()
        const recipient = page.getByRole('textbox', { name: 'To', exact: true })
        await page.getByRole('button', { name: 'Send email', exact: true }).click()
        assert(await recipient.getAttribute('aria-invalid') === 'true', 'an empty recipient had no inline error')
        assert(await recipient.evaluate((element) => !element.required),
          'recipient validation remains owned by submit-time form validation')
        await page.getByRole('alert').waitFor()
        await shot(page, `${viewport.name}-${source}-empty-recipient-validation`)
        await recipient.fill('recipient@example.test')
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
        const suffix = source === 'gmail' ? '/drafts' : '/send'
        let releaseSend
        const pending = new Promise((resolve) => { releaseSend = resolve })
        await page.route(`**/api/v1/comms/mail/accounts/${source}/${source}-1${suffix}`, async (route) => {
          await pending
          await route.fallback()
        })
        await page.getByRole('button', { name: 'Send email' }).click()
        await page.waitForFunction(() => document.querySelector('[data-testid="composer-attachment-chip"] button')?.disabled)
        assert(await page.getByRole('button', { name: /Remove.*report.pdf/ }).isDisabled(), 'pending send allowed file removal')
        releaseSend()
        await page.getByTestId('connected-mail-sent').waitFor()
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
    const fixture = createMailFixtures()
    const fingerprint = 'a'.repeat(64)
    fixture.setGmailDraftAttachments([{ filename: 'provider.csv', sizeBytes: 3, fingerprint }])
    const target = await newPage(browser, fixture, viewport)
    const { page } = target
    try {
      await page.goto(`${adminUrl}/mail/gmail/gmail-1/compose?draftId=${fixture.ids.gmailDraft}`)
      await page.getByTestId('composer-attachment-chip').filter({ hasText: 'provider.csv' }).waitFor()
      await page.getByRole('button', { name: /Remove.*provider.csv/ }).click()
      await page.getByTestId('mail-compose-file-input').setInputFiles({
        name: 'extra.pdf', mimeType: 'application/pdf', buffer: Buffer.from([0, 255, 1]),
      })
      await page.waitForFunction(() => Object.values(localStorage).some((value) => value.includes('extra.pdf')
        && value.includes('attachmentId') && value.includes('"retained":[]')))
      await page.reload()
      await page.getByTestId('composer-attachment-chip').filter({ hasText: 'extra.pdf' }).waitFor()
      assert(await page.getByTestId('composer-attachment-chip').count() === 1, 'provider removal did not survive reload')
      const stored = await page.evaluate(() => Object.values(localStorage).join('\n'))
      assert(!stored.includes('casey@acme.example') && !stored.includes('Thanks — I will'),
        'file selection persisted provider message content')
      const remove = page.getByRole('button', { name: /Remove.*extra.pdf/ })
      const attach = page.getByRole('button', { name: 'Attach files' })
      for (const button of [remove, attach]) {
        const bounds = await button.boundingBox()
        assert(bounds?.width >= 44 && bounds?.height >= 44, 'file control has a small touch target')
      }
      await shot(page, `${viewport.name}-gmail-existing-draft-attachment`)
      await page.getByRole('button', { name: 'Send email' }).click()
      await page.getByTestId('connected-mail-sent').waitFor()
      const update = fixture.calls.find((call) => call.method === 'PATCH' && call.pathname.includes('/drafts/'))
      const input = JSON.parse(update?.postData ?? '{}')
      assert(input.attachmentIds?.length === 1 && input.retainedAttachmentFingerprints?.length === 0,
        'existing draft did not send precisely the reloaded file selection')
      fixture.setGmailDraftAttachments([{ filename: 'extra.pdf', sizeBytes: 3, fingerprint: 'b'.repeat(64) }])
      await page.getByRole('button', { name: 'Undo send' }).click()
      await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
      await page.waitForFunction(() => Object.values(localStorage).some((value) => value.includes('"uploads":[]')
        && value.includes('b'.repeat(64))))
      assert(await page.getByTestId('composer-attachment-chip').count() === 1, 'Undo duplicated a provider-owned file')
      await page.getByRole('button', { name: /Remove.*extra.pdf/ }).click()
      assert(await page.getByTestId('composer-attachment-chip').count() === 0, 'Undo retained an invisible staged upload')
      await page.getByRole('button', { name: 'Send email' }).click()
      await page.getByTestId('connected-mail-sent').waitFor()
      const resend = fixture.calls.filter((call) => call.method === 'PATCH' && call.pathname.includes('/drafts/')).at(-1)
      const resendInput = JSON.parse(resend?.postData ?? '{}')
      assert(resendInput.attachmentIds?.length === 0 && resendInput.retainedAttachmentFingerprints?.length === 0,
        'a file removed after Undo returned in the next send')
    } finally {
      expectNoErrors(target.errors, fixture)
      await target.close()
    }
  }
}
