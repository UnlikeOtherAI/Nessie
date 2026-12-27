import assert from 'node:assert/strict'
import { createMailFixtures, startMailReaderSession } from './fixtures.mjs'
import { composeBodyText, composeRecipients } from './compose-fields.mjs'

// A cancellation and the next content read have independent outcomes. A
// failed read must never reopen the pre-send form or repeat either POST.
export const gmailUndoJourneys = async (browser, adminUrl) => {
  for (const width of [1280, 390]) for (const kind of ['existing', 'new', 'held']) {
    const fixture = createMailFixtures()
    const id = fixture.ids.gmailDraft
    const draftPath = `/api/v1/comms/gmail/drafts/${id}`
    const actionPath = `/api/v1/comms/mail/send-actions/${id}`
    const accountPath = '/api/v1/comms/mail/accounts/gmail/gmail-1'
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    await context.addInitScript(startMailReaderSession, 'en-GB')
    const release = Promise.withResolvers()
    const writes = []
    const errors = []
    const unavailable = { status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } }
    const sendAfter = new Date(Date.now() + 60_000).toISOString()
    if (kind === 'held') fixture.setGmailDraftActionStatus({ state: 'sending', sendAfter })
    let undone = false
    let reads = 0
    let refuseUndo = kind === 'existing'
    let recovery = 'offline'
    await context.route('**/api/**', async (route, request) => {
      const { pathname } = new URL(request.url())
      const method = request.method()
      if (method !== 'GET' && (pathname.startsWith(accountPath) || pathname.endsWith('/undo'))) {
        writes.push([method, pathname])
      }
      if (method === 'POST' && pathname === accountPath + '/send') {
        fixture.setGmailDraftActionStatus({ state: 'sending', sendAfter })
        return route.fulfill({ json: { data: { actionId: id, sendAfter, status: 'sending' } } })
      }
      if (method === 'GET' && pathname === actionPath) {
        return route.fulfill({ json: { data: { id, source: 'gmail', connectionId: 'gmail-1',
          state: undone ? 'draft' : 'sending', sendAfter: undone ? null : sendAfter } } })
      }
      if (method === 'POST' && pathname === (kind === 'held' ? draftPath : actionPath) + '/undo') {
        if (refuseUndo) {
          refuseUndo = false
          return route.fulfill(unavailable)
        }
        undone = true
        fixture.setGmailDraftActionStatus({ state: 'draft', sendAfter: null })
        return route.fulfill({ json: { data: { actionId: id, state: 'draft' } } })
      }
      if (method === 'GET' && pathname === draftPath) {
        if (undone) {
          reads++
          await release.promise
          if (recovery === 'offline') return route.fulfill(unavailable)
          return route.fulfill({ json: { data: {
            id, connectionId: recovery === 'wrong' ? 'other-account' : 'gmail-1', state: 'draft',
            editable: true, revision: 3, contentFingerprint: 'updated', to: ['new@example.test'],
            subject: 'Revised subject', body: 'Revised message.', cc: [], bcc: [],
            attachments: [{ filename: 'revised.pdf', sizeBytes: 4, fingerprint: 'b'.repeat(64) }],
          } } })
        }
        if (kind === 'held') return route.fulfill(unavailable)
      }
      return fixture.respond(route, request)
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(String(error)))
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => page.getByRole('textbox', { name, exact: true })
    const failed = page.getByText('Sending was cancelled. Retry to reload your Gmail draft.', { exact: true })
    const closed = async () => {
      assert.equal(await page.getByTestId('mail-compose').count(), 0)
      assert.equal(await button('Send email').count(), 0)
      assert.equal(await button('Undo send').count(), 0)
    }
    try {
      const query = kind === 'new' ? '' : `?draftId=${id}`
      await page.goto(`${adminUrl}/channels/inbox/mail/gmail/gmail-1/compose${query}`)
      if (kind === 'new') {
        await field('To').fill('first@example.test')
        await field('Subject').fill('Original subject')
        await field('Message').fill('Original message.')
      }
      if (kind !== 'held') await button('Send email').click()
      if (kind === 'existing') {
        await button('Undo send').click()
        await page.getByTestId('connected-mail-sent').getByRole('alert').waitFor()
        assert.equal(reads, 0)
      }
      await button('Undo send').click()
      await page.getByRole('status', { name: 'Loading Gmail draft…' }).waitFor()
      await closed()
      release.resolve()
      await failed.waitFor()
      await closed()
      assert.equal(reads, 1)
      assert.equal(writes.filter(([, path]) => path.endsWith('/undo')).length, kind === 'existing' ? 2 : 1)
      const confirmedWrites = writes.slice()
      if (kind === 'new') {
        await page.reload()
        await failed.waitFor()
        await closed()
        assert.equal(reads, 2)
      }
      recovery = 'wrong'
      const mismatch = page.waitForResponse(r => new URL(r.url()).pathname === draftPath && r.ok())
      await button('Retry').click()
      await mismatch
      await failed.waitFor()
      await closed()
      recovery = 'restored'
      await button('Retry').click()
      await field('Message').waitFor()
      assert.equal(await field('Subject').inputValue(), 'Revised subject')
      assert.equal(await composeRecipients(field('To')), 'new@example.test')
      assert.equal(await composeBodyText(field('Message')), 'Revised message.')
      const files = page.getByTestId('composer-attachment-chip')
      await files.filter({ hasText: 'revised.pdf' }).waitFor()
      assert.equal(await files.count(), 1)
      assert.equal(await button('Send email').isEnabled(), true)
      assert.deepEqual(writes, confirmedWrites)
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [])
    } finally {
      release.resolve()
      await context.close()
    }
  }
}
