import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startMailReaderSession } from './fixtures.mjs'
import { replyFixture } from './reply-all.mjs'
import { composeBodyText, composeRecipients } from './compose-fields.mjs'

/** Card Edit uses the same production composer and frozen provider references after reload. */
export const replyEditJourneys = async (browser, adminUrl, artifacts) => {
  for (const source of ['gmail', 'mailbox']) for (const width of [1280, 390]) {
    const words = JSON.parse(await readFile(new URL('../../src/i18n/locales/en-GB/mailConnections.json', import.meta.url)))
    const fixture = replyFixture(source, { card: true })
    fixture.allowSend()
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', hasTouch: width === 390 })
    await context.addInitScript(startMailReaderSession, 'en-GB')
    let failCardRead = false
    const cardPath = `/api/v1/agents/agent-cards/${fixture.ids.mailboxComposeCard}`
    await context.route('**/api/**', (route, request) => {
      if (failCardRead && request.method() === 'GET' && new URL(request.url()).pathname === cardPath) {
        failCardRead = false
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } })
      }
      return fixture.respond(route, request)
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => {
      if (message.type() !== 'error') return
      if (message.text().includes('503') && message.location().url.endsWith(cardPath)) return
      errors.push(message.text())
    })
    try {
      await page.goto(`${adminUrl}/channels/${fixture.ids.channel}`, { waitUntil: 'domcontentloaded' })
      const card = page.getByTestId('agent-card')
      await card.getByTestId('agent-card-action-edit').click()
      const field = name => page.getByRole('textbox', { name: words.compose[name], exact: true })
      await field('message').waitFor()
      assert.ok(page.url().includes(`agentCard=${fixture.ids.mailboxComposeCard}`))
      assert.ok(page.url().includes('threadId=thread-1'))
      assert.equal(await composeRecipients(field('cc')), 'colleague@example.test')
      assert.equal(await composeRecipients(field('bcc')), '', 'the card omitted the cleared recipient')
      await field('message').click()
      await field('message').press('ControlOrMeta+a')
      await page.keyboard.insertText('Human edited the same original reply.')
      assert.equal(await composeBodyText(field('message')), 'Human edited the same original reply.')
      await page.goBack()
      await page.getByTestId('agent-card').waitFor()
      await page.goForward()
      await field('message').click()
      assert.equal(await composeBodyText(field('message')), 'Human edited the same original reply.')
      const edit = new URL(page.url())
      const other = new URL(edit)
      other.searchParams.set('threadId', 'thread-2')
      await page.goto(other.href, { waitUntil: 'domcontentloaded' })
      await page.getByText(words.mail.draftGone).waitFor()
      assert.equal(await field('message').count(), 0)
      failCardRead = true
      await page.goto(edit.href, { waitUntil: 'domcontentloaded' })
      await page.getByText('Could not load this card.').waitFor()
      assert.equal(await field('message').count(), 0)
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await field('message').click()
      assert.equal(await composeBodyText(field('message')), 'Human edited the same original reply.')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await field('message').click()
      assert.equal(await composeBodyText(field('message')), 'Human edited the same original reply.')
      assert.equal(await composeRecipients(field('cc')), 'colleague@example.test')
      assert.equal(fixture.writes.length, 0, 'Edit and reload must not send')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(artifacts, `reply-edit-${source}-${width}.png`), fullPage: true })
      const sent = page.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname.endsWith('/send') && response.status() === 200)
      await page.getByRole('button', { name: words.compose.send, exact: true }).click()
      await sent
      const mail = source === 'mailbox' ? fixture.writes.at(-1).body
        : fixture.writes.filter(write => write.path.includes('/drafts')).at(-1).body
      assert.equal(mail.inReplyTo, 'original@example.test')
      assert.equal(mail.providerThreadId, 'thread-1')
      assert.deepEqual(mail.to, ['sender@example.test', 'decisions@team.example'])
      assert.deepEqual(mail.cc, ['colleague@example.test'])
      assert.deepEqual(mail.bcc, [])
      assert.equal(mail.body, 'Human edited the same original reply.')
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [])
      console.log(`PASS Reply Edit ${source} ${width}: reload retains frozen refs and human Send`)
    } finally { await context.close() }
  }
}
