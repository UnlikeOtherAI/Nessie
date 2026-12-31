#!/usr/bin/env node
// Connected mail is deliberately proven through the real admin application.
// The provider boundary is intercepted with stable data so this suite neither
// needs a human mailbox nor risks reading or sending real email.
//
//   pnpm --filter @nessie/admin test:e2e:connected-mail

import { mkdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'
import { inspectWithTransientRetry } from '../site-agent-clients/inspect.mjs'

import { iCloudProvider } from './providers.mjs'
import { attachmentSending } from './attachment-sending.mjs'
import { readStateFailure } from './read-state.mjs'
import { mailReviewJourneys } from './review-journeys.mjs'
import { mailBackJourneys } from './navigation-back.mjs'
import { createMailFixtures } from './fixtures.mjs'
import { pngOf } from '../comms/attachment-fixtures.mjs'
import { agentCardMailDraft, agentCardMailCancel, clientsEmailApproval, chatDoorway, gmailPreviewDirectSend, gmailPreviewRevocation, narrowComposeDoorway } from './chat-draft-review.mjs'
import { adminUrl, startAdmin, warmAdmin } from './servers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const reviewOnly = process.argv.includes('--review-only')
const attachmentsOnly = process.argv.includes('--attachments-only')
const screenshots = resolve(process.env.CONNECTED_MAIL_SHOTS_DIR
  || resolve(here, '..', '..', '..', 'e2e', 'screenshots', reviewOnly ? 'connected-mail-review' : 'connected-mail'))
const chromiumPath = process.env.CHROMIUM_PATH?.trim() || undefined
const trackingPixel = pngOf(1, 1, [46, 94, 140])

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

const shot = (page, name) => page.screenshot({ path: resolve(screenshots, `${name}.png`), fullPage: true })
const installSiteAgentFixture = async (page) => {
  await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
  await page.waitForFunction(() => window.__siteAgentClientsFixture)
}
const inspectSiteAgent = async (page) => {
  const installed = await page.evaluate(() => Boolean(window.__siteAgentClientsFixture)).catch(() => false)
  if (!installed) {
    await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
    await page.waitForFunction(() => window.__siteAgentClientsFixture)
  }
  return inspectWithTransientRetry(() => page.evaluate(() => window.__siteAgentClientsFixture.inspectWithInventory()))
}
const assertSiteAgentCoverage = async (page, label, expected) => {
  await inspectSiteAgent(page)
  await page.waitForFunction((target) => {
    const controls = window.__siteAgentClientsFixture.coverageInventory().supported
    return target
      ? controls.some((control) => (!target.role || control.role === target.role)
        && control.name === target.name && (!target.operation || control.operations.includes(target.operation)))
      : controls.length > 0
  }, expected ?? null, { timeout: 25_000 })
  const { snapshot, inventory } = await inspectSiteAgent(page)
  const coverage = await assertAdvertisedCoverage(page, snapshot, label, () => inventory)
  return { snapshot, coverage }
}
const siteAgentClick = async (page, name) => {
  const snapshot = (await assertSiteAgentCoverage(page, `before click ${name}`, { role: 'button', name })).snapshot
  const control = snapshot.value.controls.find((item) => item.role === 'button' && item.name === name)
  assert(control?.ref, `No live WebMCP ref for ${name}`)
  const result = await page.evaluate((ref) => window.__siteAgentClientsFixture.tools.execute('page_click', { ref }), control.ref)
  assert(result.status === 'dispatched', `WebMCP click failed for ${name}: ${JSON.stringify(result)}`)
}
const siteAgentFill = async (page, name, value) => {
  const snapshot = (await assertSiteAgentCoverage(page, `before fill ${name}`, { name, operation: 'fill' })).snapshot
  const control = snapshot.value.controls.find((item) => item.name === name && item.operations?.includes('fill'))
  assert(control?.ref, `No live WebMCP fill ref for ${name}`)
  const result = await page.evaluate(({ ref, value }) => window.__siteAgentClientsFixture.tools.execute('page_fill',
    { fields: [{ ref, value }] }), { ref: control.ref, value })
  assert(result.status === 'dispatched', `WebMCP fill failed for ${name}: ${JSON.stringify(result)}`)
}

const newPage = async (browser, fixture, { height, name, width }) => {
  const context = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: name !== 'desktop',
    viewport: { height, width },
  })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    // The shell's realtime subscription is outside mail's assertion boundary.
    // A quiet, protocol-shaped socket preserves the running shell without a
    // failed network connection masquerading as a page error.
    class QuietWebSocket extends EventTarget {
      static CONNECTING = 0
      static OPEN = 1
      static CLOSING = 2
      static CLOSED = 3
      readyState = QuietWebSocket.OPEN
      close() { this.readyState = QuietWebSocket.CLOSED; this.dispatchEvent(new Event('close')) }
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  // Product-usage beacons leave the fixture's boundary; answered quietly, as the appearance suites do.
  await context.route('https://unlikeotherai.com/_metrics/**', (route) => route.fulfill({ status: 204 }))
  const trackerRequests = []
  await context.route('https://tracker.example/**', (route) => {
    trackerRequests.push(route.request().url())
    return route.fulfill({ body: trackingPixel, contentType: 'image/png', status: 200 })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  // Keep selector failures fast; a navigation gets longer. The dev server's
  // first compile is not in it: `warmAdmin` loads the app before any step.
  page.setDefaultNavigationTimeout(60_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(`page: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()} (${message.location().url})`)
  })
  return { close: () => context.close(), errors, page, trackerRequests }
}

const expectNoErrors = (errors, fixture) => {
  assert(fixture.unhandled.length === 0, `unexpected API calls:\n${JSON.stringify(fixture.unhandled)}`)
  // These scenarios deliberately model a server that completed the Gmail
  // action but whose response was lost. Chromium reports that expected 504 as
  // a console error; every other browser error remains a failure.
  const unexpectedErrors = errors.filter((error) => !(
    (error.includes('status of 504') && error.includes('/api/v1/comms/mail/accounts/gmail/gmail-1/send'))
    || (error.includes('status of 404') && error.includes('/api/v1/comms/mail/accounts/gmail/gmail-1/threads/'))
    || (error.includes('status of 502') && error.includes('/api/v1/comms/mail/accounts/gmail/gmail-1/threads'))
    || (error.includes('status of 422') && /\/api\/v1\/comms\/gmail\/drafts\/[^/]+\/send/.test(error))
    || (error.includes('status of 500') && /\/api\/v1\/comms\/mail\/accounts\/(gmail|mailbox)\/[^/]+\/threads\/thread-1\/read/.test(error))
  ))
  assert(unexpectedErrors.length === 0, `browser errors:\n${unexpectedErrors.join('\n')}`)
}

const waitForThreads = (page, source, accountId, expected) => page.waitForResponse((response) => {
  if (response.request().method() !== 'GET') return false
  const url = new URL(response.url())
  if (url.pathname !== `/api/v1/comms/mail/accounts/${source}/${accountId}/threads`) return false
  return Object.entries(expected).every(([key, value]) =>
    value === undefined ? !url.searchParams.has(key) : url.searchParams.get(key) === String(value))
})

const fillCompose = async (page, subject) => {
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('casey@acme.example')
  await page.getByRole('textbox', { name: 'Subject', exact: true }).fill(subject)
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Thanks — I will take this from here.')
}

const desktopMail = async ({ browser, fixture }) => {
  const target = await newPage(browser, fixture, { height: 800, name: 'desktop', width: 1280 })
  const { page, trackerRequests } = target
  try {
    await page.goto(`${adminUrl}/mail`)
    await page.getByRole('heading', { name: 'Mailboxes' }).waitFor({ timeout: 60_000 })
    await installSiteAgentFixture(page)
    await assertSiteAgentCoverage(page, 'mailbox-account-list')
    const main = page.locator('#admin-shell-main')
    await main.getByText('Alex work').waitFor()
    await shot(page, 'desktop-account-chooser')

    // Connect a mailbox asks which kind first, then hands over to that flow.
    await siteAgentClick(page, 'Connect a mailbox')
    const chooser = page.getByRole('dialog', { name: 'Connect a mailbox' })
    await assertSiteAgentCoverage(page, 'mailbox-provider-picker')
    await chooser.getByRole('button', { name: /Gmail/ }).click()
    await page.getByRole('dialog', { name: 'Connect Gmail' }).getByRole('button', { name: 'Grant all permissions' }).waitFor()
    await shot(page, 'desktop-connect-gmail')
    await page.getByRole('dialog', { name: 'Connect Gmail' }).getByRole('button', { name: 'Back', exact: true }).click()
    await chooser.getByRole('button', { name: /iCloud Mail/ }).click()
    const icloud = page.getByRole('dialog', { name: 'Connect email' })
    await icloud.getByText('Enter your iCloud email address and continue.', { exact: false }).waitFor()
    assert(await page.getByRole('dialog').count() === 1, 'iCloud setup stacked duplicate dialogs')
    await shot(page, 'desktop-connect-icloud')
    await page.keyboard.press('Escape')
    await icloud.waitFor({ state: 'detached' })
    await main.getByRole('button', { name: 'Connect a mailbox' }).click()
    await chooser.getByRole('button', { name: /Other email address/ }).click()
    const imap = page.getByRole('dialog', { name: 'Connect email' })
    await imap.getByRole('textbox').first().waitFor()
    await chooser.waitFor({ state: 'detached' })
    assert(await page.getByRole('dialog').count() === 1, 'the address flow stacked on the chooser instead of replacing it')
    await shot(page, 'desktop-connect-other')
    await page.keyboard.press('Escape')
    await imap.waitFor({ state: 'detached' })

    await main.getByRole('link', { name: /Alex work/ }).click()
    await page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()
    await assertSiteAgentCoverage(page, 'mailbox-thread-list')
    await page.getByText('Launch checklist').first().waitFor()
    assert(await page.getByText('Select an email to read it.').count() === 1, 'a loaded list did not invite a choice')
    const first = page.locator('#mailbox-thread-thread-1')
    assert(await first.getAttribute('tabindex') === '0', 'the first unselected conversation must be the keyboard tab stop')
    await first.focus()
    assert(await first.evaluate((element) => document.activeElement === element), 'the first conversation could not receive keyboard focus')

    const refresh = waitForThreads(page, 'gmail', 'gmail-1', { cursor: undefined, pageSize: 25, query: undefined })
    await page.getByRole('button', { name: 'Refresh' }).click()
    await refresh
    assert(!new URL(page.url()).searchParams.has('query'), 'Refresh leaked a provider query into the address bar')

    const nextPage = waitForThreads(page, 'gmail', 'gmail-1', { cursor: 'next-page', pageSize: 25, query: undefined })
    await page.getByRole('button', { name: 'Next' }).click()
    await nextPage

    // The menu lists each mailbox; it is how a person moves between them.
    const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
    const mailboxThreads = waitForThreads(page, 'mailbox', 'mailbox-1', { cursor: undefined, pageSize: 25, query: undefined })
    await menu.getByRole('link', { name: /Operations inbox/ }).click()
    await Promise.all([mailboxThreads, page.waitForURL(/\/mail\/mailbox\/mailbox-1$/)])
    await menu.getByRole('link', { name: /Alex work/ }).click()
    await page.waitForURL(/\/mail\/gmail\/gmail-1$/)
    // The list's own header names the mailbox; until it does, the field on
    // screen may still be the previous mailbox's, leaving with its layer.
    const gmailList = page.getByTestId('connected-mail-thread-list')
      .filter({ has: page.getByRole('heading', { name: 'Alex work' }) })
    await gmailList.getByRole('listbox', { name: 'Mail conversations' }).waitFor()

    // Search is sent on Enter, and Escape clears it.
    const searchField = gmailList.getByLabel('Search mail')
    await searchField.fill('private provider query')
    const search = waitForThreads(page, 'gmail', 'gmail-1', { cursor: undefined, pageSize: 25, query: 'private provider query' })
    await searchField.press('Enter')
    await search
    assert(!new URL(page.url()).searchParams.has('query'), 'provider query leaked into the address bar')
    await searchField.press('Escape')
    assert(await searchField.inputValue() === '', 'Escape did not clear the search')
    await page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()

    await first.focus()
    await first.press('ArrowDown')
    await page.waitForURL(/threads\/thread-2/)
    await page.locator('#mailbox-thread-thread-2').waitFor({ state: 'attached' })
    await page.waitForFunction(() => document.querySelector('#mailbox-thread-thread-2')?.getAttribute('aria-selected') === 'true')
    const readBefore = fixture.calls.filter((call) => call.method === 'POST'
      && call.pathname.endsWith('/threads/thread-1/read')).length
    assert(readBefore === 1, `the earlier phone open must have marked thread 1 read exactly once: ${readBefore}`)
    await page.locator('#mailbox-thread-thread-1').click()
    await page.getByText('Remote images are blocked so the sender cannot tell you opened this.').waitFor()
    const emailBody = page.frameLocator('.email-html-frame').locator('#nessie-email-content')
    assert(await emailBody.locator('img').getAttribute('data-blocked-src') === 'https://tracker.example/pixel.png',
      'remote image was not held behind the sanitizer affordance')
    assert(trackerRequests.length === 0, 'opening the email fetched remote tracking content without consent')
    await page.getByRole('button', { name: 'Load images' }).click()
    await page.waitForFunction(() => {
      const image = document.querySelector('.email-html-frame')?.contentDocument
        ?.querySelector('#nessie-email-content img')
      return image?.getAttribute('src') === 'https://tracker.example/pixel.png'
        && image.complete && image.naturalWidth > 0
    })
    assert(await emailBody.locator('img').getAttribute('src') === 'https://tracker.example/pixel.png',
      'remote image did not reveal after explicit consent')
    assert(trackerRequests.length === 1 && trackerRequests[0] === 'https://tracker.example/pixel.png',
      `explicit consent should fetch only the displayed remote image: ${JSON.stringify(trackerRequests)}`)
    const readCalls = fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/threads/thread-1/read'))
    assert(readCalls.length === readBefore, `reopening already-read mail must not mark it read again: ${JSON.stringify(readCalls)}`)
    assert(JSON.parse(readCalls[0].postData).messageIds.join(',') === 'message-1',
      'the earlier human open marked messages not displayed')
    await shot(page, 'desktop-thread-reader')

    await page.getByRole('button', { name: 'Reply' }).click()
    await page.getByRole('heading', { name: 'Compose email' }).waitFor()
    await assertSiteAgentCoverage(page, 'connected-mail-reply-compose')
    // The account pins From: the composer shows it as text, never a field.
    const from = page.getByTestId('mail-compose').locator('.email-composer-row').filter({ hasText: 'From' })
    assert(await from.getByRole('textbox').count() === 0, 'From must be pinned by the account')
    assert((await from.textContent())?.includes('alex@example.com'), 'From must display the selected account')
    await siteAgentFill(page, 'To', 'casey@acme.example')
    await siteAgentFill(page, 'Subject', 'Re: Launch checklist')
    await siteAgentFill(page, 'Message', 'Thanks — I will take this from here.')
    // A Gmail draft is plain text both ways: the composer offers no formatting toolbar for it.
    assert(await page.getByTestId('mail-compose').locator('.admin-markdown-editor').count() === 0,
      'a Gmail draft offered formatting it cannot send')
    await shot(page, 'desktop-gmail-compose')
    await page.getByRole('button', { name: 'Send email' }).click()
    await page.getByTestId('connected-mail-sent').waitFor()
    await page.getByText('Your email is queued to send.').waitFor()
    assert(fixture.calls.some((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/drafts')), 'Gmail draft creation was not driven')
    assert(fixture.calls.some((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')), 'Gmail held send was not driven')
    await shot(page, 'desktop-gmail-held-send')
    await page.reload()
    await page.getByTestId('connected-mail-sent').waitFor()
    await page.getByRole('button', { name: 'Undo send' }).waitFor()
    await shot(page, 'desktop-gmail-held-send-reloaded')
    await page.getByRole('button', { name: 'Undo send' }).click()
    assert(fixture.calls.some((call) => call.method === 'POST' && call.pathname.endsWith('/undo')), 'Gmail undo did not reach the held provider draft')
    await page.getByRole('heading', { name: 'Compose email' }).waitFor()
    assert(await page.getByRole('textbox', { name: 'Subject', exact: true }).inputValue() === 'Re: Launch checklist', 'Undo did not restore the held Gmail draft in the composer')
    assert(await page.getByRole('textbox', { name: 'Message', exact: true }).inputValue() === 'Thanks — I will take this from here.', 'Undo did not hydrate the provider draft body')
    await shot(page, 'desktop-gmail-undo-restored')
    await page.getByRole('button', { name: 'Back to mail' }).click()
    await page.waitForURL(/\/mail\/gmail\/gmail-1$/)

    // A server-held send whose response dies after the action is persisted
    // must recover as Undo on reload, never as a fresh send attempt.
    fixture.loseNextGmailSendResponse()
    await page.goto(`${adminUrl}/mail/gmail/gmail-1/compose`)
    await page.getByRole('heading', { name: 'Compose email' }).waitFor()
    await fillCompose(page, 'Lost held-send response')
    const lostSend = page.waitForResponse((response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/gmail/gmail-1/send'))
    await page.getByRole('button', { name: 'Send email' }).click()
    await lostSend
    const gmailSendCount = fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length
    await page.reload()
    await page.getByTestId('connected-mail-sent').waitFor()
    await page.getByRole('button', { name: 'Undo send' }).click()
    assert(fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length === gmailSendCount, 'lost held response retried a Gmail send')
    await page.getByRole('heading', { name: 'Compose email' }).waitFor()

    // Once dispatch has claimed the action, recovery remains an explicit,
    // locked outcome — there is neither a second send nor an Undo promise.
    fixture.loseNextGmailSendResponse()
    await page.goto(`${adminUrl}/mail/gmail/gmail-1/compose?threadId=thread-1&reply=message-1`)
    await page.getByRole('heading', { name: 'Compose email' }).waitFor()
    await fillCompose(page, 'Dispatching held-send response')
    const dispatchingSend = page.waitForResponse((response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/gmail/gmail-1/send'))
    await page.getByRole('button', { name: 'Send email' }).click()
    await dispatchingSend
    fixture.setGmailDraftActionStatus({ sendAfter: null, state: 'dispatching' })
    const dispatchingSendCount = fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length
    await page.reload()
    await page.getByText('Your email is being delivered. It will not be sent again.').waitFor()
    assert(await page.getByRole('button', { name: 'Undo send' }).count() === 0, 'a dispatching email offered Undo')
    assert(fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length === dispatchingSendCount, 'dispatching recovery retried a Gmail send')
    fixture.setGmailDraftActionStatus({ sendAfter: null, state: 'delivery_unknown' })
    await page.getByText('Delivery is unconfirmed. Check the provider’s Sent mail; this action will not be resent.').waitFor()
    assert(await page.getByRole('button', { name: 'Undo send' }).count() === 0, 'an unconfirmed delivery offered Undo')
    await page.getByRole('button', { name: 'I checked Sent — start a new email' }).click()
    await page.waitForURL(/\/mail\/gmail\/gmail-1\/compose\?compose=/)
    await page.waitForFunction(() => {
      const field = document.querySelector('input[aria-label="To"]')
      return field instanceof HTMLInputElement && field.value === ''
    })
    const freshRecipient = await page.getByRole('textbox', { name: 'To', exact: true }).inputValue()
    assert(freshRecipient === '', `the unconfirmed action reopened its old recipient: ${freshRecipient}`)
    await page.getByRole('textbox', { name: 'To', exact: true }).fill('fresh@acme.example')
    await page.waitForTimeout(350)
    await page.reload()
    assert(await page.getByRole('textbox', { name: 'To', exact: true }).inputValue() === 'fresh@acme.example', 'a fresh-compose reload lost its new draft')
    assert(fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length === dispatchingSendCount, 'starting a new email retried delivery')

    // A provider update is likewise an incomplete action. It must stay out of
    // the editable form, poll to draft, then reopen Send without a reload.
    fixture.loseNextGmailSendResponse()
    await fillCompose(page, 'Restoring Gmail draft')
    const updatingSend = page.waitForResponse((response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/gmail/gmail-1/send'))
    await page.getByRole('button', { name: 'Send email' }).click()
    await updatingSend
    fixture.setGmailDraftActionStatus({ state: 'updating' })
    await page.reload()
    await page.getByText('Your draft is being restored. It will be available shortly.').waitFor()
    assert(await page.getByRole('button', { name: 'Undo send' }).count() === 0, 'a restoring draft offered Undo')
    assert(await page.getByRole('button', { name: 'Send email' }).count() === 0, 'a restoring draft exposed Send')
    fixture.setGmailDraftActionStatus({ state: 'draft' })
    const restoredSend = page.getByRole('button', { name: 'Send email' })
    await restoredSend.waitFor()
    assert(await restoredSend.isEnabled(), 'a restored Gmail draft did not become editable without reload')

    fixture.loseNextGmailSendResponse()
    await fillCompose(page, 'Expired held-send response')
    const expiredSend = page.waitForResponse((response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/gmail/gmail-1/send'))
    await page.getByRole('button', { name: 'Send email' }).click()
    await expiredSend
    fixture.setGmailDraftActionStatus({ sendAfter: '2020-01-01T00:00:00.000Z', state: 'sending' })
    const expiredSendCount = fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length
    await page.reload()
    await page.getByText('Your email is being checked before delivery. It will not be sent again.').waitFor()
    assert(await page.getByRole('button', { name: 'Undo send' }).count() === 0, 'an expired held send offered Undo')
    assert(fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/gmail/gmail-1/send')).length === expiredSendCount, 'expired held-send recovery retried delivery')

    await page.goto(`${adminUrl}/mail/mailbox/mailbox-1/compose`)
    await page.getByRole('heading', { name: 'Compose email' }).waitFor()
    const mailboxSendCount = fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/mailbox/mailbox-1/send')).length
    await page.getByRole('textbox', { name: 'To', exact: true }).fill('Operations <inbox@team.example>')
    await page.getByRole('textbox', { name: 'Subject', exact: true }).fill('Operations update')
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Thanks — I will take this from here.')
    // A team mailbox sends formatting, and its company signature shows under the body as it will leave.
    await page.getByTestId('mail-compose').locator('.admin-markdown-editor-toolbar').waitFor()
    await page.getByTestId('composer-signature').frameLocator('iframe').getByText('Operations lead').waitFor()
    await shot(page, 'desktop-mailbox-compose')
    await page.getByRole('button', { name: 'Send email' }).click()
    await page.getByRole('alert').filter({ hasText: 'Recipients must be bare email addresses.' }).waitFor()
    assert(await page.getByRole('textbox', { name: 'To', exact: true }).getAttribute('aria-invalid') === 'true', 'invalid recipients must be associated with their field error')
    assert(fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/mailbox/mailbox-1/send')).length === mailboxSendCount, 'invalid recipients reached the send mutation')
    await page.getByRole('textbox', { name: 'To', exact: true }).fill('inbox@team.example')
    await page.getByRole('button', { name: 'Send email' }).click()
    await page.getByText('Your email was sent.').waitFor()
    assert(fixture.calls.some((call) => call.method === 'POST' && call.pathname.endsWith('/mailbox/mailbox-1/send')), 'mailbox send was not driven')
    assert(!fixture.calls.some((call) => call.method === 'POST' && call.pathname.endsWith('/mailbox/mailbox-1/drafts')), 'mailbox incorrectly requested a Gmail-style provider draft')

    fixture.setGmailCapabilities({ canCompose: false, canSend: false })
    await page.goto(`${adminUrl}/mail/gmail/gmail-1/compose`)
    await page.getByText('Drafting email is not available for this account.').waitFor()
    await page.getByRole('button', { name: 'Open mailbox settings' }).waitFor()
    assert(await page.getByRole('button', { name: 'Send email' }).count() === 0, 'an account without compose capability exposed an active email form')
    fixture.setGmailCapabilities({ canCompose: true, canSend: true })
  } finally {
    expectNoErrors(target.errors, fixture)
    await target.close()
  }
}

// A mailbox that cannot be read says so where its mail would be, with the
// fix, and offers no New email beside it; it never invites a choice of email.
const mailboxProblems = async ({ browser, fixture }) => {
  for (const viewport of [{ height: 800, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    const target = await newPage(browser, fixture, viewport)
    const { page } = target
    try {
      fixture.failThreads(true)
      await page.goto(`${adminUrl}/mail/gmail/gmail-1`)
      const problem = page.getByTestId('mailbox-problem')
      await problem.getByText('Could not load this mailbox.').waitFor()
      await problem.getByRole('button', { name: 'Check mailbox settings' }).waitFor()
      assert(await page.getByRole('button', { name: 'New email' }).count() === 0, `${viewport.name}: New email offered beside an unreadable mailbox`)
      assert(await page.getByText('Select an email to read it.').count() === 0, `${viewport.name}: an unreadable mailbox invited a choice`)
      await shot(page, `${viewport.name}-mailbox-unreadable`)
      fixture.failThreads(false)
      await problem.getByRole('button', { name: 'Try again' }).click()
      await page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()
      await page.getByRole('button', { name: 'New email' }).waitFor()
    } finally {
      fixture.failThreads(false)
      expectNoErrors(target.errors, fixture)
      await target.close()
    }
  }
}

const approvalsMailSendPreview = async ({ browser, fixture }) => {
  const target = await newPage(browser, fixture, { height: 800, name: 'desktop', width: 1280 })
  const { page } = target
  try {
    fixture.showPendingGmailApproval()
    // The approval is answered where it was asked. There is no list to open.
    await page.goto(`${adminUrl}/channels/${fixture.ids.channel}`)
    await page.getByTestId('approval-gate').waitFor()
    const approve = page.getByTestId('approval-gate-approve')
    await approve.waitFor()
    assert(await approve.isDisabled(), 'mail approval was enabled before its exact private preview loaded')
    fixture.releasePendingGmailApprovalPreview()
    const preview = page.getByTestId('mailbox-send-approval-preview')
    await preview.waitFor()
    assert(await approve.isEnabled(), 'mail approval stayed disabled after its exact private preview loaded')
    for (const value of [
      'alex@example.com', 'recipient@example.com', 'team@example.com', 'audit@example.com',
      'Exact Gmail approval subject', 'Exact private Gmail body.',
    ]) await preview.getByText(value, { exact: true }).waitFor()
    await shot(page, 'approval-card-mail-send-preview')
  } finally {
    expectNoErrors(target.errors, fixture)
    await target.close()
  }
}

const responsiveMail = async ({ browser, fixture }) => {
  const tablet = await newPage(browser, fixture, { height: 1024, name: 'tablet', width: 768 })
  try {
    await tablet.page.goto(`${adminUrl}/mail/gmail/gmail-1/threads/thread-1`)
    await tablet.page.getByTestId('mailbox-workspace').waitFor()
    assert(await tablet.page.getByTestId('mailbox-workspace').getAttribute('data-layout') === 'split', 'tablet must keep list and reader split')
    const readerBounds = await tablet.page.getByTestId('connected-mail-conversation').boundingBox()
    const readerWidth = Math.round(readerBounds?.width ?? 0)
    assert(readerWidth >= 240, `tablet reader is too narrow to read email copy (${readerWidth}px)`)
    console.log(`connected-mail e2e: tablet reader ${readerWidth}px wide`)
    await shot(tablet.page, 'tablet-thread-split')
  } finally {
    expectNoErrors(tablet.errors, fixture)
    await tablet.close()
  }

  const phone = await newPage(browser, fixture, { height: 844, name: 'phone', width: 390 })
  try {
    await phone.page.emulateMedia({ reducedMotion: 'reduce' })
    await phone.page.goto(`${adminUrl}/mail/gmail/gmail-1`)
    await phone.page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()
    await phone.page.locator('body').evaluate((body) => { body.style.zoom = '200%' })
    await shot(phone.page, 'phone-list-200-percent-reduced-motion')
    await phone.page.locator('[role="option"]', { hasText: 'Launch checklist' }).click()
    await phone.page.waitForURL(/threads\/thread-1/)
    await phone.page.getByTestId('connected-mail-conversation').waitFor()
    assert(await phone.page.getByTestId('connected-mail-conversation').isVisible(), 'phone reader did not become the active nested flow')
    await phone.page.goBack()
    await phone.page.waitForURL(/\/mail\/gmail\/gmail-1$/)
    await phone.page.getByRole('listbox', { name: 'Mail conversations' }).waitFor()
    await shot(phone.page, 'phone-back-to-list')
  } finally {
    expectNoErrors(phone.errors, fixture)
    await phone.close()
  }
}

const phoneDoorway = async ({ browser, fixture }) => {
  const target = await newPage(browser, fixture, { height: 844, name: 'phone', width: 390 })
  const { page } = target
  try {
    fixture.showDoorway()
    await page.addInitScript(() => {
      sessionStorage.setItem('mail-doorway-offered:88888888-8888-4888-8888-888888888888', 'offered')
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`${adminUrl}/channels/${fixture.ids.channel}`)
    const card = page.getByTestId('email-chat-card')
    await card.getByRole('button', { name: /Casey.*Launch checklist/ }).click()
    await shot(page, 'phone-email-expanded')
    await card.getByRole('button', { name: 'Show whole email' }).click()
    await page.waitForURL(/\/mail\/gmail\/gmail-1\/threads\/thread-1$/)
    await page.getByTestId('connected-mail-conversation').waitFor()
    assert(await page.getByRole('dialog').count() === 0, 'phone email is not a full page')
    await shot(page, 'phone-email-full-page')
    await page.goBack()
    await card.waitFor()
  } finally {
    expectNoErrors(target.errors, fixture)
    await target.close()
  }
}

const main = async () => {
  await rm(screenshots, { force: true, recursive: true })
  await mkdir(screenshots, { recursive: true })
  const server = await startAdmin()
  const browser = await chromium.launch({ ...(chromiumPath ? { executablePath: chromiumPath } : {}), headless: true })
  const fixture = createMailFixtures()
  try {
    await warmAdmin(browser, '/mail')
    if (attachmentsOnly) {
      await attachmentSending({ adminUrl, assert, browser, createMailFixtures, expectNoErrors, newPage, shot })
      console.log(`connected-mail attachments: passed; screenshots in ${screenshots}`)
      return
    }
    if (!reviewOnly) {
      await attachmentSending({ adminUrl, assert, browser, createMailFixtures, expectNoErrors, newPage, shot })
      await mailBackJourneys({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot })
      await iCloudProvider({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot })
      await desktopMail({ browser, fixture })
      await mailboxProblems({ browser, fixture })
      await approvalsMailSendPreview({ browser, fixture })
      await responsiveMail({ browser, fixture })
      await readStateFailure({ adminUrl, assert, browser, expectNoErrors, createMailFixtures, newPage, shot })
      await chatDoorway({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot })
      await narrowComposeDoorway({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot })
      await gmailPreviewDirectSend({
        adminUrl,
        assert,
        browser,
        expectNoErrors,
        fixture: createMailFixtures(),
        newPage,
        shot,
      })
      await gmailPreviewRevocation({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot })
      await agentCardMailDraft({ adminUrl, assert, browser, expectNoErrors, fixture, newPage, shot })
      await clientsEmailApproval({
        adminUrl, assert, browser, expectNoErrors, fixture: createMailFixtures(), newPage, shot,
      })
      await agentCardMailCancel({
        adminUrl, assert, browser, expectNoErrors, fixture: createMailFixtures(), newPage, shot,
      })
    }
    await mailReviewJourneys({ adminUrl, assert, browser, createMailFixtures, expectNoErrors, newPage, shot })
    if (!reviewOnly) await phoneDoorway({ browser, fixture })
  } finally {
    await browser.close()
    await server.stop()
  }
  assert(fixture.unhandled.length === 0, `unhandled API requests: ${JSON.stringify(fixture.unhandled)}`)
  console.log(`connected-mail e2e: passed; screenshots in ${screenshots}`)
}

await main()
