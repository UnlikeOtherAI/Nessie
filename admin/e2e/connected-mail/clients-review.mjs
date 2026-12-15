import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createCommsPage } from '../comms/page.mjs'

/** Review the exact proposal in Clients while its private activity room stays unreadable. */
export const clientsConversationReview = async ({ adminUrl, assert, browser, shot }) => {
  for (const width of [1280, 390]) for (const resolution of ['approved', 'rejected', 'unavailable']) {
    const fixture = createCommsFixtures()
    const activity = { channelId: 'a1111111-1111-4111-8111-111111111111',
      threadId: 'a2222222-2222-4222-8222-222222222222' }
    const waiting = { state: 'awaiting_approval', mode: 'draft', detail: null, activity,
      canResume: false, agent: { id: 'a3333333-3333-4333-8333-333333333333', name: 'Support' } }
    fixture.setConversationAutomation(waiting)
    const approvalId = 'a4444444-4444-4444-8444-444444444444'
    const fileId = 'a5555555-5555-4555-8555-555555555555'
    const writes = []
    const activityReads = []
    const original = fixture.respond
    fixture.respond = async (route, request) => {
      const path = new URL(request.url()).pathname
      if (path === `/api/attachments/${fileId}`) return route.fulfill({ contentType: 'text/plain',
        body: 'Controlled approval attachment' })
      if (path === `/api/v1/comms/conversations/${fixture.ids.conversation}/draft-approval`) {
        if (resolution === 'unavailable') return route.fulfill({ status: 404, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Draft not found' } }) })
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
          approvalId, mailboxAddress: 'support@example.com', to: ['casey@acme.example'], cc: [], bcc: [],
          subject: 'Review this exact proposal', text: 'The complete Support reply.', status: 'pending',
          expiresAt: '2099-10-13T12:00:00Z', externalDisclosureSources: [],
          replyReference: { occurredAt: '2026-10-13T12:00:00Z', coveredCount: 2 },
          coveredEmails: [{ id: 'a6666666-6666-4666-8666-666666666666', conversationId: fixture.ids.conversation,
            subject: 'Printer support', occurredAt: '2026-10-13T12:00:00Z', replyTarget: true },
          { id: 'a7777777-7777-4777-8777-777777777777', conversationId: 'a8888888-8888-4888-8888-888888888888',
            subject: 'Follow-up subject', occurredAt: '2026-10-13T11:00:00Z', replyTarget: false }],
          attachments: [{ kind: 'file', id: fileId, name: 'support-note.txt', contentType: 'text/plain',
            sizeBytes: '30', downloadUrl: `/api/attachments/${fileId}`, thumbnailUrl: null,
            width: null, height: null, fetch: null }],
        } }) })
      }
      if (path === `/api/v1/workflows/approvals/${approvalId}/resolve`) {
        writes.push(request.postDataJSON())
        if (resolution === 'approved' && writes.length === 1) return route.fulfill({ status: 503,
          contentType: 'application/json', body: JSON.stringify({ error: { code: 'AUTHORITY_UNAVAILABLE',
            message: 'Mailbox permissions could not be checked. Try again.' } }) })
        fixture.setConversationAutomation({ ...waiting, state: 'on' })
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {} }) })
      }
      if (path.includes(activity.channelId) || path.includes(activity.threadId)) {
        activityReads.push(path)
        return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
      }
      return original(route, request)
    }
    const { context, page } = await createCommsPage(browser, fixture, width, 800)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`)
      const review = page.getByTestId('agent-line').getByRole('button', { name: 'Review', exact: true })
      await review.click()
      const form = page.getByTestId('clients-mail-approval-form')
      if (resolution === 'unavailable') {
        await form.getByRole('alert').waitFor()
        assert(await form.getByRole('button', { name: 'Send email', exact: true }).isDisabled(), 'missing draft enabled Send')
        assert(await form.locator('details').count() === 0, 'unavailable preview disclosed selected-email context')
        await shot(page, `${width}-clients-conversation-review-unavailable`)
        await form.getByRole('button', { name: 'Cancel', exact: true }).click()
        await form.waitFor({ state: 'detached' })
        assert(writes.length === 0 && activityReads.length === 0, 'unavailable Cancel wrote or read activity')
        continue
      }
      await form.getByRole('textbox', { name: 'Subject', exact: true }).waitFor()
      assert(await form.getByRole('textbox', { name: 'Message', exact: true }).inputValue() === 'The complete Support reply.',
        'Inbox review did not render the frozen body')
      assert(await form.getByRole('textbox', { name: 'Message', exact: true }).isDisabled(), 'frozen draft became mutable')
      assert(await form.getByRole('textbox', { name: /^(Cc|Bcc)$/ }).count() === 0, 'empty recipients rendered')
      assert(new URL(page.url()).pathname.startsWith('/comms/conversations/'), 'review left Clients')
      await form.locator('details summary').click()
      const selected = await form.locator('details li').allTextContents()
      assert(selected.length === 2 && selected[0].includes('Printer support') && selected[1].includes('Follow-up subject'),
        'the complete frozen preview lost selected source subjects or order')
      await form.getByTestId('comms-attachment-file').getByRole('button', { name: 'View support-note.txt', exact: true }).click()
      const viewer = page.getByTestId('attachment-viewer')
      await viewer.getByText('Controlled approval attachment', { exact: true }).waitFor()
      await shot(page, `${width}-clients-conversation-file-preview-${resolution}`)
      const [download] = await Promise.all([page.waitForEvent('download'),
        viewer.getByRole('button', { name: 'Download support-note.txt', exact: true }).click()])
      assert(download.suggestedFilename() === 'support-note.txt', 'review downloaded another file')
      await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
      await viewer.waitFor({ state: 'detached' })
      await shot(page, `${width}-clients-conversation-review-${resolution}`)
      await page.keyboard.press('Escape')
      await form.waitFor({ state: 'detached' })
      assert(writes.length === 0, 'closing review resolved the draft')
      await review.click()
      await form.getByRole('button', { name: resolution === 'approved' ? 'Send email' : 'Cancel', exact: true }).click()
      if (resolution === 'approved') {
        await form.getByRole('alert').waitFor()
        assert(await form.getByRole('alert').textContent()
          === 'The service is temporarily unavailable. Try again in a moment.', 'a refused Send hid its localized error')
        assert(writes.length === 1, 'a refused Send automatically retried')
        await shot(page, `${width}-clients-conversation-review-refused-send`)
        await form.getByRole('button', { name: 'Send email', exact: true }).click()
      }
      await form.waitFor({ state: 'detached' })
      assert(writes.length === (resolution === 'approved' ? 2 : 1)
        && writes.every(write => write.resolution === resolution), 'review bypassed original approval')
      assert(activityReads.length === 0, 'draft review read or joined the private activity room')
      assert(errors.length === 0, errors.join('\n'))
      assert(fixture.shell.unhandled.length === 0, JSON.stringify(fixture.shell.unhandled))
    } finally { await context.close() }
  }
}
