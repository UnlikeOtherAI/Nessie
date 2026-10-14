import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createMailFixtures } from './fixtures.mjs'

const projectAddress = 'decisions@team.example'
const senderAddress = 'sender@example.test'
const copyAddress = 'colleague@example.test'

export const replyFixture = (source, { card = false } = {}) => {
  const base = createMailFixtures()
  const accountId = source === 'gmail' ? 'gmail-1' : 'mailbox-1'
  const ownAddress = source === 'gmail' ? 'alex@example.com' : 'inbox@team.example'
  const writes = []
  let draftFields = null
  let refuse = true
  const message = {
    attachments: [], blockedRemoteContent: false, body: 'Keep this decision in the project email discussion.',
    bodyFormat: 'text', cc: [`You <${ownAddress.toUpperCase()}>`, copyAddress, projectAddress, senderAddress],
    from: `Sender <${senderAddress}>`, id: 'message-1', inReplyTo: 'parent@example.test',
    messageId: 'original@example.test', receivedAt: '2026-10-14T15:00:00Z', subject: 'Project decisions',
    threadId: 'thread-1', to: [`"Project, decisions" <${projectAddress}>`],
  }
  if (card) base.showMailboxComposeCard({ cc: copyAddress, bcc: '' })
  return { ...base, accountId, ownAddress, writes, allowSend: () => { refuse = false },
    respond: async (route, request) => {
    const url = new URL(request.url())
    const method = request.method()
    if (card && method === 'GET' && url.pathname === `/api/agent-cards/${base.ids.mailboxComposeCard}`) {
      return base.respond({ fulfill: async response => {
        const body = JSON.parse(response.body)
        body.data.mailCompose = { source, accountId, inReplyTo: 'original@example.test',
          threadId: 'thread-1', ...(source === 'mailbox' ? { inReplyToUid: 7, uidValidity: 42 } : {}) }
        body.data.actions.find(action => action.key === 'edit').href = `/mail/${source}/${accountId}/compose?threadId=thread-1`
        for (const block of body.data.blocks) {
          if (block.key === 'to') block.default = `${senderAddress}, ${projectAddress}`
          if (block.key === 'body') block.default = 'A reviewed reply to the original discussion.'
        }
        return route.fulfill({ ...response, body: JSON.stringify(body) })
      } }, request)
    }
    if (method === 'GET' && url.pathname.endsWith('/threads/thread-1')) return route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: {
        id: 'thread-1', earlierMessagesMayExist: false, messages: [message],
      } }),
    })
    if (method === 'POST' && url.pathname.endsWith('/drafts') || method === 'PATCH' && url.pathname.includes('/drafts/')) {
      draftFields = request.postDataJSON()
      writes.push({ method, path: url.pathname, body: draftFields })
    }
    if (method === 'POST' && url.pathname.endsWith('/send')) {
      writes.push({ method, path: url.pathname, body: request.postDataJSON() })
      if (refuse) {
        refuse = false
        return route.fulfill({ status: 403, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Review refused' } }) })
      }
    }
    if (method === 'GET' && url.pathname === `/api/gmail/drafts/${base.ids.gmailDraft}` && draftFields) {
      return base.respond({ fulfill: async response => {
        const body = JSON.parse(response.body)
        body.data = { ...body.data, to: draftFields.to, cc: draftFields.cc, bcc: draftFields.bcc,
          subject: draftFields.subject, body: draftFields.body }
        return route.fulfill({ ...response, body: JSON.stringify(body) })
      } }, request)
    }
    return base.respond(route, request)
  } }
}

const saved = (page, mode, body) => page.waitForFunction(({ mode, body }) => Object.keys(localStorage)
  .some(key => key.includes(`${mode}:message-1`) && localStorage.getItem(key)?.includes(body)), { mode, body })

/** Actual shared reader/composer/router; only provider HTTP boundaries are fictional. */
export const replyAllJourneys = async (browser, adminUrl, artifacts) => {
  for (const source of ['gmail', 'mailbox']) for (const language of ['en-GB', 'cs']) for (const width of [1280, 390]) {
    const words = JSON.parse(await readFile(new URL(`../../src/i18n/locales/${language}/mailConnections.json`, import.meta.url)))
    const fixture = replyFixture(source)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: language,
      hasTouch: width === 390 })
    await context.addInitScript(language => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
      localStorage.setItem('nessie.language', language)
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; send() {} close() {} }
      window.WebSocket = QuietWebSocket
    }, language)
    await context.route('**/api/**', fixture.respond)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    const consoleErrors = []
    const transitions = []
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) transitions.push(frame.url()) })
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().includes('403')) consoleErrors.push(message.text())
    })
    const shot = name => page.screenshot({ path: resolve(artifacts, `reply-all-${source}-${language}-${width}-${name}.png`), fullPage: true })
    try {
      const readerUrl = `${adminUrl}/mail/${source}/${fixture.accountId}/threads/thread-1`
      await page.goto(readerUrl, { waitUntil: 'domcontentloaded' })
      const all = () => page.getByRole('button', { name: words.compose.replyAll, exact: true })
      const one = () => page.getByRole('button', { name: words.compose.reply, exact: true })
      await all().waitFor()
      assert.ok(await all().evaluate(element => element.getBoundingClientRect().height) >= (width === 390 ? 44 : 32))
      await shot('reader')
      await one().click()
      const field = name => page.getByLabel(words.compose[name], { exact: true })
      await field('to').waitFor()
      assert.equal(await field('to').inputValue(), senderAddress)
      assert.equal(await field('cc').inputValue(), '')
      await field('message').evaluate(element => {
        window.__replyTypedNode = element
        window.__replyInputEvents = []
        const snapshot = () => {
          let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))]
          while (fiber && fiber.type?.name !== 'ConnectedMailCompose') fiber = fiber.return
          const refs = []
          for (let hook = fiber?.memoizedState; hook; hook = hook.next) {
            const value = hook.memoizedState?.current
            if (typeof value === 'string' || value && typeof value.body === 'string') refs.push(value)
          }
          return { value: element.value, replyId: fiber?.memoizedProps.replyTo?.id, refs }
        }
        element.addEventListener('input', () => {
          window.__replyInputEvents.push({ before: snapshot() })
          queueMicrotask(() => window.__replyInputEvents.push({ after: snapshot() }))
        })
      })
      await field('message').fill('Sender-only draft')
      assert.equal(await field('message').inputValue(), 'Sender-only draft')
      await saved(page, 'reply', 'Sender-only draft')
      await page.goBack()
      await all().click()
      await field('to').waitFor()
      assert.ok(page.url().includes('replyAll=1'))
      assert.equal(await field('from').inputValue(), fixture.ownAddress)
      assert.equal(await field('to').inputValue(), `${senderAddress}, ${projectAddress}`)
      assert.equal(await field('cc').inputValue(), copyAddress)
      assert.equal(await field('bcc').inputValue(), '')
      await field('message').fill('The decision stays with everyone in this discussion.')
      await saved(page, 'reply-all', 'The decision stays with everyone in this discussion.')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await field('message').waitFor()
      await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('The decision stays'))
      await shot('composer')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.goBack()
      await one().click()
      await field('message').waitFor()
      assert.equal(await field('message').inputValue(), 'Sender-only draft')
      assert.equal(await field('cc').inputValue(), '')
      await page.goBack()
      await all().click()
      await field('message').waitFor()
      assert.equal(await field('message').inputValue(), 'The decision stays with everyone in this discussion.')
      assert.equal(fixture.writes.length, 0, 'opening, typing, reload and Back must never send')
      const denied = page.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname.endsWith('/send') && response.status() === 403)
      await page.getByRole('button', { name: words.compose.send, exact: true }).click()
      await denied
      await page.locator('form p[aria-live="polite"]').last().waitFor()
      assert.equal(await field('cc').inputValue(), copyAddress)
      assert.equal(await field('message').inputValue(), 'The decision stays with everyone in this discussion.')
      await shot('refusal')
      const delivered = page.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname.endsWith('/send') && response.status() === 200)
      await page.getByRole('button', { name: words.compose.send, exact: true }).click()
      await delivered
      const mail = source === 'mailbox' ? fixture.writes.at(-1).body
        : fixture.writes.filter(write => write.path.includes('/drafts')).at(-1).body
      assert.deepEqual(mail.to, [senderAddress, projectAddress])
      assert.deepEqual(mail.cc, [copyAddress])
      assert.deepEqual(mail.bcc, [])
      assert.equal(mail.inReplyTo, 'original@example.test')
      assert.equal(mail.providerThreadId, 'thread-1')
      assert.equal(mail.body, 'The decision stays with everyone in this discussion.')
      assert.deepEqual(errors, [])
      assert.deepEqual(consoleErrors, [])
      assert.deepEqual(fixture.unhandled, [])
      console.log(`PASS Reply all ${source} ${language} ${width}: exact recipients/thread, separate drafts, refusal and human Send`)
    } catch (error) {
      await shot('failure')
      const diagnostic = await page.evaluate(async () => ({
        url: location.href, body: document.querySelector('textarea')?.value,
        content: (await import('/src/lib/team-content-context.ts')).readTeamContentContext().key,
        typedNodeStillConnected: window.__replyTypedNode?.isConnected,
        typedValue: window.__replyTypedNode?.value,
        inputEvents: window.__replyInputEvents,
        drafts: Object.fromEntries(Object.keys(localStorage).filter(key => key.includes('draft'))
          .map(key => [key, localStorage.getItem(key)])),
      }))
      await writeFile(resolve(artifacts, `reply-all-${source}-${language}-${width}-failure.json`),
        JSON.stringify({ diagnostic, transitions, errors, consoleErrors, unhandled: fixture.unhandled }, null, 2))
      throw error
    } finally { await context.close() }
  }
}
