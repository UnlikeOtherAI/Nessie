import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createMockApi, ids } from './mock-api.mjs'

/**
 * Steering a working run, on screen (docs/standards/tech-and-run-budgets.md →
 * "A message reaches a working run"). A fixture suite: the real feed, bubble,
 * reply panel, thought-process dialog and composers over the real API client,
 * with `mock-api.mjs` answering `/api/**` and the runs driven the way the
 * thread stream drives them. It proves presentation; the worker and route
 * suites prove consumption. At 1280 px and at 390 px under a finger it pins:
 *
 * - the three composer shapes — "reads this at its next step" in a one-on-one
 *   room's main chat and in the viewer's run's thread, "is answering in a
 *   thread" with the link that opens it, the plain room placeholder in a shared
 *   room's main chat — and the thought composer's own;
 * - a thought steer: its waiting row at the dialog's foot, then the person's
 *   row where the run read it, and nothing in the feed;
 * - a chat steer: its feed row, the line under it until 👀 lands, the bubble
 *   under it, and its row in the dialog whose jump finds it in the feed;
 * - a steer the run ended before reading: the reason, "Send to the chat"
 *   posting it once with the steer's own key, and the row still there after a
 *   reload;
 * - who can read a thought process, said in a shared room and not in a DM;
 * - the bubble's reply control focusing the composer that reaches the run.
 */

const screenshots = process.env.NESSIE_THOUGHT_STEERING_SCREENS
  ?? resolve(REPO_ROOT, 'e2e/screenshots/thought-steering')

const WIDTHS = [
  ['desktop', { viewport: { height: 860, width: 1280 } }],
  ['phone', { hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } }],
]

// The API of the proof running now: what the page asked for is printed when it fails.
let current = null

const open = async (browser, contextOptions, api, caseName) => {
  current = api
  const context = await browser.newContext({ deviceScaleFactor: 2, ...contextOptions })
  await context.route('**/api/**', api.handle)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (entry) => {
    // A 404 the fixture answers on purpose (a picture nobody uploaded) is not news.
    if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) {
      console.log(`[browser] ${entry.text()}`)
    }
  })
  await page.goto(`${ADMIN_URL}/e2e/thought-steering/index.html?case=${caseName}`)
  await page.locator('[data-message-feed]').waitFor()
  return { context, errors, page }
}

const at = (page) => ({
  bubble: page.getByTestId('thinking-bubble'),
  dialog: page.getByTestId('thought-process-dialog'),
  editor: page.locator('section.admin-chat-surface form.admin-compose [role="textbox"]'),
  panel: page.locator('aside.thread-panel'),
  panelEditor: page.locator('aside.thread-panel form.admin-compose [role="textbox"]'),
  row: (messageId) => page.locator(`[data-message-feed] article[data-message-id="${messageId}"]`),
  steerEditor: page.locator('[data-testid="thought-process-dialog"] form.admin-compose-bare [role="textbox"]'),
})

const placeholder = async (editor) => editor.getAttribute('data-placeholder')

// At rest a composer is one line, its hint included: nothing wraps under it.
const oneLineAtRest = async (editor, label) => {
  const { client, scroll } = await editor.evaluate((node) => ({ client: node.clientHeight, scroll: node.scrollHeight }))
  assert.ok(scroll <= client + 1, `${label}: the hint stays on one line (${scroll} > ${client})`)
}

const noSideScroll = async (page, label) => {
  const { inner, scroll } = await page.evaluate(() => ({
    inner: window.innerWidth, scroll: document.documentElement.scrollWidth,
  }))
  assert.ok(scroll <= inner, `${label}: no sideways scroll (${scroll} > ${inner})`)
}

// A picture is taken once the screen has settled: a dialog's entrance, a
// composer opening. The thinking dots run for ever and are not waited on.
const settled = (page) => page.waitForFunction(() => document.getAnimations()
  .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))

const shot = async (page, name, width) => {
  await settled(page)
  await noSideScroll(page, name)
  await page.screenshot({ path: resolve(screenshots, `${name}-${width}.png`) })
}

const before = async (first, second) => first.evaluate(
  (node, other) => Boolean(node.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING),
  await second.elementHandle(),
)

const focusedIn = async (page, selector) => page.evaluate(
  (scope) => Boolean(document.activeElement?.closest(scope)), selector,
)

const fixture = (page, call, ...args) => page.evaluate(({ call: name, args: values }) => {
  window.__steeringFixture[name](...values)
}, { args, call })

const openDialog = async (page, bubble) => {
  await bubble.getByRole('button', { name: 'View Maxis’s thought process' }).click()
  await page.getByTestId('thought-process-dialog').waitFor()
}

const closeDialog = async (page) => {
  await page.getByTestId('thought-process-dialog').getByRole('button', { name: 'Close thought process' }).click()
  await page.getByTestId('thought-process-dialog').waitFor({ state: 'detached' })
}

const steer = async (page, text) => {
  const { steerEditor } = at(page)
  await steerEditor.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector(
    '[data-testid="thought-process-dialog"] form.admin-compose-bare [role="textbox"]')?.textContent === '')
}

// A one-on-one room, Maxis working in its main chat: the shapes, a thought
// steer, a chat steer and a jump back to it.
const oneOnOne = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm')
  const { bubble, dialog, editor, row } = at(page)
  assert.equal(await placeholder(editor), 'Message Maxis — it reads this at its next step')
  await oneLineAtRest(editor, 'next step')
  assert.equal(await bubble.count(), 1)
  assert.equal(await bubble.getAttribute('data-variant'), 'full')
  // 👀 is already on the message it works from: that row says nothing more.
  assert.equal(await page.getByTestId('steering-sub-line').count(), 0)
  await shot(page, '01-dm-working', width)

  // The full bubble's reply control is the feed's composer.
  await bubble.getByRole('button', { name: 'Message Maxis' }).click()
  assert.ok(await focusedIn(page, 'section.admin-chat-surface form.admin-compose'), 'the feed composer has the caret')

  // A thought steer waits at the foot of the record, and never enters the feed.
  await openDialog(page, bubble)
  assert.equal(await placeholder(at(page).steerEditor), 'Steer Maxis — it reads this at its next step')
  assert.equal(await dialog.getByTestId('thought-process-audience').count(), 0, 'a DM has nobody else to tell')
  await shot(page, '02-dm-dialog', width)
  const words = 'Leave out the Makita receipt — that one is personal.'
  await steer(page, words)
  assert.equal(api.state.steers.length, 1)
  const [sent] = api.state.steers
  assert.deepEqual(Object.keys(sent).sort(), ['content', 'id'])
  assert.equal(sent.content, words)
  assert.match(sent.id, /^[0-9a-f-]{36}$/)
  assert.equal(api.state.messagePosts.length, 0, 'a thought steer is not a chat message')
  const waiting = dialog.getByTestId('thought-person-row').filter({ hasText: words })
  await waiting.getByTestId('thought-steer-waiting').waitFor()
  assert.equal(await waiting.getByTestId('thought-steer-waiting').textContent(), 'Maxis reads this at its next step')
  assert.equal(await waiting.getAttribute('data-pending'), 'true')
  await shot(page, '03-dm-steer-waiting', width)

  // Maxis reads it at its next step: one row, where it was read.
  api.takeSteer(ids.runMain, sent.id, '5')
  api.think(ids.runMain, '6', 'Leaving the Makita receipt out of the totals.')
  await fixture(page, 'appendThinking', ids.runMain, { content: '', id: '5', kind: 'message', messageId: null })
  await fixture(page, 'appendThinking', ids.runMain,
    { content: 'Leaving the Makita receipt out of the totals.', id: '6', kind: 'reasoning' })
  await dialog.getByTestId('thought-steer-waiting').waitFor({ state: 'detached' })
  const read = dialog.getByTestId('thought-person-row').filter({ hasText: words })
  assert.equal(await read.count(), 1, 'one row in the end')
  assert.equal(await read.getAttribute('data-pending'), null)
  assert.equal(await read.getByTestId('thought-person-jump').count(), 0, 'a thought steer lives only here')
  assert.ok(await read.getByText('Ondřej Rafaj').isVisible())
  const tools = dialog.getByTestId('thought-process-tool')
  assert.ok(await before(tools.last(), read), 'after the line it interrupted')
  assert.ok(await before(read, dialog.getByText('Leaving the Makita receipt out of the totals.')), 'before what it turned')
  assert.equal(await page.locator('[data-message-feed]').getByText(words).count(), 0, 'nothing in the feed')
  await shot(page, '04-dm-steer-read', width)
  await closeDialog(page)

  // A chat steer: the ordinary row, the line under it, the bubble under that.
  const chat = 'Add October as well, it closed yesterday.'
  await editor.click()
  await page.keyboard.type(chat)
  await page.keyboard.press('Enter')
  await page.locator('[data-message-feed] article', { hasText: chat }).waitFor()
  assert.equal(api.state.messagePosts.length, 1)
  const posted = api.messages().find((entry) => entry.content === chat)
  const chatRow = row(posted.id)
  assert.equal(await chatRow.getByTestId('steering-sub-line').textContent(), 'Maxis reads this at its next step')
  assert.ok(await before(chatRow, bubble), 'the bubble stays under the new message')
  await shot(page, '05-dm-chat-steer', width)

  // At its next step: 👀 on the row, the line gone, the run's record holds it.
  api.readMessage(ids.runMain, posted.id, '7')
  await fixture(page, 'appendThinking', ids.runMain, { content: '', id: '7', kind: 'message', messageId: posted.id })
  await fixture(page, 'refresh')
  await chatRow.getByTestId('steering-sub-line').waitFor({ state: 'detached' })
  await chatRow.getByText('👀').first().waitFor()
  assert.ok(await before(chatRow, bubble))
  assert.ok((await bubble.textContent()).includes('Reading new messages…'), 'the ticker carries the fixed line')
  assert.ok(!(await bubble.textContent()).includes(chat), 'never the words')
  await shot(page, '06-dm-chat-steer-read', width)
  await openDialog(page, bubble)
  const chatRead = dialog.getByTestId('thought-person-row').filter({ hasText: chat })
  await chatRead.getByTestId('thought-person-jump').waitFor()
  await shot(page, '07-dm-dialog-chat-row', width)
  await chatRead.getByTestId('thought-person-jump').click()
  await dialog.waitFor({ state: 'detached' })
  await page.locator(`article.admin-msg-highlight[data-message-id="${posted.id}"]`).waitFor()

  // Another exchange of the one-on-one room: Maxis reads it once this run ends.
  await row(ids.earlyAsk).getByTestId('reply-summary').click()
  await at(page).panel.waitFor()
  await at(page).panelEditor.waitFor()
  assert.equal(await placeholder(at(page).panelEditor), 'Message Maxis — it will see this after it finishes')
  await shot(page, '08-dm-other-thread', width)

  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

// The run ends before reading a steer: its reason, the chat one press away,
// and the same row when the record is opened again.
const endedFirst = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm')
  const { bubble, dialog } = at(page)
  await openDialog(page, bubble)
  const words = 'Use the EUR totals, not CZK.'
  await steer(page, words)
  const [sent] = api.state.steers
  api.endRun(ids.runMain, 'paused')
  await fixture(page, 'endRun', ids.runMain)
  const unread = dialog.getByTestId('thought-person-row').filter({ hasText: words })
  await unread.getByText('Maxis was paused before reading this').waitFor()
  assert.equal(await dialog.locator('form.admin-compose-bare').count(), 0, 'nothing to write to once it ended')
  await shot(page, '09-dm-paused-row', width)

  await unread.getByRole('button', { name: 'Send to the chat' }).click()
  await unread.getByTestId('thought-steer-sent').waitFor()
  assert.deepEqual(api.state.messagePosts, [{ clientMessageId: sent.id, content: words }], 'posted once, with its key')
  await shot(page, '10-dm-sent-to-chat', width)

  // Reloaded: the record, opened again, still says why.
  await page.goto(`${ADMIN_URL}/e2e/thought-steering/index.html?case=dm-ended`)
  const again = page.getByTestId('thought-person-row').filter({ hasText: words })
  await again.getByText('Maxis was paused before reading this').waitFor()
  await shot(page, '11-dm-reopened', width)
  await again.getByRole('button', { name: 'Send to the chat' }).click()
  await again.getByTestId('thought-steer-sent').waitFor()
  assert.equal(api.state.messagePosts.at(-1).clientMessageId, sent.id, 'the same key')
  assert.equal(api.messages().filter((entry) => entry.content === words).length, 1, 'one message in the chat')
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

// Maxis answers under an earlier message of the one-on-one room: the main
// composer points there, and a top-level message waits for the run to end.
const answeringInThread = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm-thread')
  const { bubble, editor, panel, panelEditor } = at(page)
  assert.equal(await placeholder(editor), 'Maxis is answering in a thread. Reply there to change what it is doing')
  await oneLineAtRest(editor, 'answering in a thread')
  const link = page.getByTestId('steering-thread-link')
  assert.equal(await link.textContent(), 'Reply in Maxis’s thread')
  assert.equal(await bubble.getAttribute('data-variant'), 'compact')
  await shot(page, '12-dm-thread-composer', width)

  const later = 'Also flag anything over 500 EUR.'
  await editor.click()
  await page.keyboard.type(later)
  await page.keyboard.press('Enter')
  const posted = page.locator('[data-message-feed] article', { hasText: later })
  await posted.waitFor()
  assert.equal(await posted.getByTestId('steering-sub-line').textContent(), 'Maxis will see this after it finishes')
  await shot(page, '13-dm-thread-sub-line', width)

  await link.click()
  await panel.waitFor()
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('aside.thread-panel form.admin-compose')))
  assert.equal(await placeholder(panelEditor), 'Message Maxis — it reads this at its next step')
  assert.equal(await panel.getByTestId('run-reply-button').getAttribute('aria-label'), 'Message Maxis')
  await shot(page, '14-dm-thread-panel', width)
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

// A shared room: the main chat promises nothing, the compact bubble's reply
// control opens its thread ready to write, and the record says who can read it.
const sharedRoom = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'shared')
  const { bubble, dialog, editor, panel, panelEditor } = at(page)
  assert.equal(await placeholder(editor), 'Message #sales or @mention an agent')
  assert.equal(await page.getByTestId('steering-sub-line').count(), 0)
  assert.ok(await before(at(page).row(ids.sharedAsk), bubble), 'the compact bubble under its root')
  // A phone has no room for the ticker beside three finger-sized controls.
  assert.equal(await bubble.getAttribute('data-one-line'), width === 'phone' ? null : 'true')
  await shot(page, '15-shared-room', width)

  await openDialog(page, bubble)
  assert.equal(await dialog.getByTestId('thought-process-audience').textContent(),
    'Everyone who can open Maxis’s thought process can read this')
  await shot(page, '16-shared-dialog', width)
  await closeDialog(page)

  await bubble.getByRole('button', { name: 'Reply to Maxis’s thread' }).click()
  await panel.waitFor()
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('aside.thread-panel form.admin-compose')))
  assert.equal(await placeholder(panelEditor), 'Message Maxis — it reads this at its next step')
  await shot(page, '17-shared-thread-focused', width)
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const [width, options] of WIDTHS) {
    for (const proof of [oneOnOne, endedFirst, answeringInThread, sharedRoom]) {
      try {
        await proof(browser, options, width)
      } catch (error) {
        console.log(`${proof.name} at ${width} failed; the page asked for:\n  ${current?.state.requests.join('\n  ')}`)
        throw error
      }
    }
  }
  console.log(`Thought steering proofs passed; screenshots: ${screenshots}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
