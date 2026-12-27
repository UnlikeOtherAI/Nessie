import assert from 'node:assert/strict'
import { startMailReaderSession } from './fixtures.mjs'
import { replyFixture } from './reply-all.mjs'
import { composeBodyText, composeRecipients } from './compose-fields.mjs'

// Start cold so the reader cannot supply a previously cached conversation.
export const replySourceJourneys = async (browser, adminUrl) => {
  for (const width of [1280, 390]) for (const kind of ['replyAll', 'forward', 'chat']) {
    const source = kind === 'forward' ? 'mailbox' : 'gmail'
    const fixture = replyFixture(source)
    if (kind === 'chat') fixture.showDoorway({ reply: true })
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', hasTouch: width === 390 })
    await context.addInitScript(startMailReaderSession, 'en-GB')
    let accountsDown = kind === 'replyAll'
    const release = Promise.withResolvers()
    const accounts = '/api/v1/comms/mail/accounts'
    const thread = `${accounts}/${source}/${fixture.accountId}/threads/thread-1`
    const unavailable = { status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } }
    let reads = 0
    await context.route('**/api/**', async (route, request) => {
      const { pathname } = new URL(request.url())
      if (accountsDown && pathname === accounts) return route.fulfill(unavailable)
      if (request.method() === 'GET' && pathname === thread) {
        reads++
        if (reads === 1) {
          await release.promise
          return route.fulfill(unavailable)
        }
        if (reads === 2) return fixture.respond({ fulfill: response => {
          const { data } = JSON.parse(response.body)
          if (kind === 'chat') data.id = 'another-thread'
          else data.messages[0].id = 'another-message'
          return route.fulfill({ json: { data } })
        } }, request)
      }
      return fixture.respond(route, request)
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const composer = page.getByTestId('mail-compose')
    const retry = page.getByRole('button', { name: 'Try again', exact: true })
    const problem = page.getByTestId('mailbox-problem')
    const field = name => composer.getByRole('textbox', { name, exact: true })
    try {
      const query = kind === 'forward' ? 'forward=message-1' : 'reply=message-1&replyAll=1'
      const target = kind === 'chat' ? `/channels/${fixture.ids.channel}`
        : `/channels/inbox/mail/${source}/${fixture.accountId}/compose?threadId=thread-1&${query}`
      await page.goto(adminUrl + target, { waitUntil: 'domcontentloaded' })
      if (accountsDown) {
        await page.getByText('Could not load your connected accounts.', { exact: true }).waitFor()
        assert.equal(await composer.count(), 0)
        accountsDown = false
        await retry.click()
      }
      await page.getByRole('status', { name: 'Loading conversation…' }).waitFor()
      assert.equal(await composer.count(), 0, 'a delayed original must never open the new-email draft')
      release.resolve()
      await problem.getByText('Could not load this conversation.').waitFor()
      assert.equal(await composer.count(), 0)
      const mismatch = page.waitForResponse(response => new URL(response.url()).pathname === thread && response.ok())
      await retry.click()
      await mismatch
      await problem.getByText('Could not load this conversation.').waitFor()
      assert.equal(await composer.count(), 0, 'another message or thread is not a reply target')
      await retry.click()
      await field('Message').waitFor()
      assert.equal(reads, 3)
      if (kind === 'forward') {
        assert.equal(await composeRecipients(field('To')), '')
        assert.equal(await field('Subject').inputValue(), 'Fwd: Project decisions')
        assert.match(await composeBodyText(field('Message')), /Keep this decision in the project email discussion/)
      } else {
        assert.equal(await composeRecipients(field('To')), kind === 'chat'
          ? 'sender@example.test' : 'sender@example.test, decisions@team.example')
        assert.equal(await field('Subject').inputValue(), 'Re: Project decisions')
      }
      assert.deepEqual(fixture.writes, [])
      assert.deepEqual(fixture.unhandled, [])
      assert.deepEqual(errors, [])
    } finally {
      release.resolve()
      await context.close()
    }
  }
}
