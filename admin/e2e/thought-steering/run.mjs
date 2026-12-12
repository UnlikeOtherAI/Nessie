import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createMockApi, EARLY_STEER, EARLY_THOUGHT_STEER, ids } from './mock-api.mjs'

/**
 * Steering a working run, on screen (docs/standards/tech-and-run-budgets.md →
 * "A message reaches a working run"). A fixture suite: the real feed, bubble,
 * reply panel, thought-process dialog and composers over the real API client,
 * with `mock-api.mjs` answering `/api/**` and the runs driven the way the
 * thread stream drives them. It proves presentation; the worker and route
 * suites prove consumption. At 1280 px and at 390 px under a finger it pins:
 *
 * - the three composer shapes — "reads this at its next step" in a one-on-one
 *   room's main chat and in the viewer's run's thread, the slim "is answering
 *   in a thread · Open thread" row over a plain "Message" in a one-on-one
 *   room, the plain room placeholder in a shared room's main chat — and the
 *   thought composer's own, "Message Maxis" with its one line;
 * - a thought steer: its waiting row at the dialog's foot, then the person's
 *   row where the run read it, and nothing in the feed;
 * - a chat steer: its feed row, the line under it until 👀 lands, the bubble
 *   under it, and its row in the dialog whose jump finds it in the feed;
 * - a steer the run ended before reading: a row that says it was not read and
 *   offers nothing, still there after a reload, reopened from the pause notice
 *   the run left;
 * - a finished run reopened from its reply: the people's rows where it read
 *   them, the steer it never read, no composer — and the doorway only on what
 *   a run posted;
 * - a record the viewer may not read, which says so and nothing else;
 * - the bubble carrying Pause and Stop and nothing else.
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
  await page.goto(`${ADMIN_URL}/e2e/thought-steering/index.html?case=${caseName}`, {
    waitUntil: 'domcontentloaded', timeout: 120_000,
  })
  await page.locator('[data-message-feed]').waitFor({ timeout: 120_000 })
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

// The bubble keeps the run's Pause and Stop; the composer on screen is how to write.
const onlyPauseAndStop = async (bubble) => {
  const controls = await bubble.locator('button').evaluateAll((nodes) => nodes.map((node) => node.dataset.testid))
  assert.deepEqual(controls, ['run-pause-button', 'run-stop-button'])
}

const NOTE = 'Maxis reads this at its next step · kept in its thought process'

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


const fixture = (page, call, ...args) => page.evaluate(({ call: name, args: values }) => {
  window.__steeringFixture[name](...values)
}, { args, call })

const openDialog = async (page, bubble) => {
  await bubble.getByRole('button', { name: 'View Maxis’s thought process' }).click()
  await page.getByTestId('thought-process-dialog').waitFor()
}

// A press is a tap under a finger and a click under a mouse.
const press = (width, target) => (width === 'phone' ? target.tap() : target.click())

// A message's actions show under a hovering mouse, and after a tap on the
// message under a finger — on its words, clear of the name and the picture.
const revealActions = async (page, width, messageId, words) => {
  const row = at(page).row(messageId)
  if (width === 'phone') await row.getByText(words).tap({ position: { x: 2, y: 2 } })
  else await row.hover()
  const action = row.getByTestId('message-thought-process')
  await action.waitFor()
  assert.equal(await action.getAttribute('aria-label'), 'View Maxis’s thought process')
  return action
}

const openFromMessage = async (page, width, messageId, words) => {
  await press(width, await revealActions(page, width, messageId, words))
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

  await onlyPauseAndStop(bubble)

  // A thought steer waits at the foot of the record, and never enters the feed.
  await openDialog(page, bubble)
  assert.equal(await placeholder(at(page).steerEditor), 'Message Maxis')
  assert.equal(await dialog.getByTestId('thought-process-composer-note').textContent(), NOTE)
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

// The run ends before reading a steer: the row says so, offers nothing, and
// is the same row when the record is opened again.
const endedFirst = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm')
  const { bubble, dialog } = at(page)
  await openDialog(page, bubble)
  const words = 'Use the EUR totals, not CZK.'
  await steer(page, words)
  const [sent] = api.state.steers
  // Paused: the bubble goes, and the run's notice lands in the chat.
  api.endRun(ids.runMain, 'paused')
  await fixture(page, 'endRun', ids.runMain)
  await fixture(page, 'refresh')
  const unread = dialog.getByTestId('thought-person-row').filter({ hasText: words })
  await unread.getByText('Maxis didn’t read this').waitFor()
  assert.equal(await unread.getByRole('button').count(), 0, 'a row it never read only says so')
  assert.equal(await dialog.locator('form.admin-compose-bare').count(), 0, 'nothing to write to once it ended')
  assert.equal(await dialog.getByTestId('thought-process-composer-note').count(), 0, 'the line goes with the composer')
  assert.equal(api.state.steers[0].id, sent.id)
  await shot(page, '09-dm-paused-row', width)

  // Reloaded, with no run working: the pause notice the run left reopens its
  // record, which still says why.
  await page.goto(`${ADMIN_URL}/e2e/thought-steering/index.html?case=dm-ended`)
  await page.locator('[data-message-feed]').waitFor()
  const fromNotice = await revealActions(page, width, ids.pauseNotice, 'paused before it produced an answer')
  await shot(page, '11-dm-pause-notice-doorway', width)
  await press(width, fromNotice)
  await dialog.waitFor()
  const again = page.getByTestId('thought-person-row').filter({ hasText: words })
  await again.getByText('Maxis didn’t read this').waitFor()
  assert.equal(await again.getByRole('button').count(), 0)
  assert.equal(await dialog.locator('form.admin-compose-bare').count(), 0, 'no composer on a finished record')
  await shot(page, '11-dm-reopened', width)
  assert.equal(api.state.messagePosts.length, 0, 'a thought steer never becomes a chat message')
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
  assert.equal(await placeholder(editor), 'Message')
  await oneLineAtRest(editor, 'answering in a thread')
  const threadRow = page.getByTestId('steering-thread-row')
  assert.equal((await threadRow.textContent()).replace(/\s+/g, ' '), 'Maxis is answering in a thread·Open thread')
  const link = page.getByTestId('steering-thread-link')
  assert.equal(await link.textContent(), 'Open thread')
  assert.equal(await bubble.getAttribute('data-variant'), 'compact')
  assert.equal(await bubble.getAttribute('data-one-line'), 'true', 'a compact marker is one line at every width')
  await onlyPauseAndStop(bubble)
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
  await onlyPauseAndStop(panel.getByTestId('thinking-bubble'))
  await shot(page, '14-dm-thread-panel', width)
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

// A shared room: the main chat promises nothing, the compact bubble under its
// root is one line with Pause and Stop, and the record's composer carries the
// same one line it carries in a DM, nothing about who else can read it.
const sharedRoom = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'shared')
  const { bubble, dialog, editor } = at(page)
  assert.equal(await placeholder(editor), 'Message #sales or @mention an agent')
  assert.equal(await page.getByTestId('steering-sub-line').count(), 0)
  assert.ok(await before(at(page).row(ids.sharedAsk), bubble), 'the compact bubble under its root')
  assert.equal(await bubble.getAttribute('data-one-line'), 'true')
  await onlyPauseAndStop(bubble)
  await shot(page, '15-shared-room', width)

  await openDialog(page, bubble)
  assert.equal(await dialog.getByTestId('thought-process-composer-note').textContent(), NOTE)
  assert.equal(await dialog.getByText('can read this', { exact: false }).count(), 0, 'no audience note')
  await shot(page, '16-shared-dialog', width)
  await closeDialog(page)
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

// A run that finished long ago, reopened from the reply it posted: who
// directed it and where, the steer it never read, and nothing to write into.
const reopenedFromReply = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm-ended')
  const { dialog, row } = at(page)
  const doorway = (messageId) => row(messageId).getByTestId('message-thought-process')
  // Only what a run posted reopens it; the person's own words do not.
  assert.equal(await doorway(ids.earlyAsk).count(), 0)
  assert.equal(await doorway(ids.earlySteer).count(), 0)
  assert.equal(await doorway(ids.earlyReply).count(), 1)
  assert.equal(await page.getByTestId('thinking-bubble').count(), 0, 'nothing is working')

  await revealActions(page, width, ids.earlyReply, 'Done — they are in ~/Receipts/2026-09')
  await shot(page, '18-reply-doorway', width)
  await press(width, doorway(ids.earlyReply))
  await dialog.waitFor()
  await dialog.getByText('Maxis is no longer working on this — this is the complete record.').waitFor()
  assert.equal(await dialog.locator('form.admin-compose-bare').count(), 0, 'nothing to write to: the run is over')

  // The person's chat message, where the run read it, with their picture and name.
  const read = dialog.getByTestId('thought-person-row').filter({ hasText: EARLY_STEER })
  await read.waitFor()
  assert.ok(await read.getByText('Ondřej Rafaj').isVisible())
  assert.equal(await read.getAttribute('data-pending'), null)
  const tools = dialog.getByTestId('thought-process-tool')
  assert.equal(await tools.count(), 2)
  assert.ok(await before(tools.first(), read), 'after the line it interrupted')
  assert.ok(await before(read, dialog.getByText('Alza goes under Electronics, as asked')), 'before what it turned')
  // The thought steer the run ended before reading: it says so, and nothing more.
  const unread = dialog.getByTestId('thought-person-row').filter({ hasText: EARLY_THOUGHT_STEER })
  assert.equal(await unread.getByTestId('thought-steer-unread').textContent(), 'Maxis didn’t read this')
  assert.equal(await unread.getAttribute('data-pending'), 'true')
  assert.equal(await unread.getByRole('button').count(), 0)
  assert.ok(await before(dialog.getByText('Alza goes under Electronics, as asked'), unread), 'at the foot')
  await shot(page, '19-reopened-from-reply', width)

  // The record leads back to what the person wrote in the chat.
  await press(width, read.getByTestId('thought-person-jump'))
  await dialog.waitFor({ state: 'detached' })
  await page.locator(`article.admin-msg-highlight[data-message-id="${ids.earlySteer}"]`).waitFor()
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

// Anna's answer in the shared room drew on her own mail: the room reads the
// answer, and a reader the thinking is withheld from is told so and no more.
const withheldRecord = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'shared')
  const { dialog } = at(page)
  await openFromMessage(page, width, ids.annaReply, 'Q3 sales so far')
  const withheld = dialog.getByTestId('thought-process-withheld')
  await withheld.waitFor()
  assert.equal(await withheld.textContent(), 'This thought process isn’t available to you.')
  assert.equal(await dialog.getByTestId('thought-person-row').count(), 0)
  assert.equal(await dialog.getByTestId('thought-process-tool').count(), 0)
  assert.equal(await dialog.locator('footer').count(), 0, 'nothing else: no status, no composer')
  assert.equal(api.state.requests.filter((entry) => entry.endsWith(`/runs/${ids.runAnna}/thinking`)).length, 1,
    'a 404 is final: asked once')
  await shot(page, '21-withheld', width)
  await closeDialog(page)
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

const agentContext = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm')
  const content = 'The March invoice is 12,400 CZK. I checked it against the bank feed.'
  const messageId = api.readAgentMessage(ids.runMain, '5', content)
  await fixture(page, 'appendThinking', ids.runMain, { content: '', id: '5', kind: 'message', messageId })
  await openDialog(page, at(page).bubble)
  const row = at(page).dialog.getByTestId('thought-person-row').filter({ hasText: content })
  await row.getByText('Fin', { exact: true }).waitFor()
  const picture = row.getByRole('img', { name: 'Fin avatar', includeHidden: true })
  await picture.waitFor({ state: 'attached' })
  await page.waitForFunction((img) => img.complete && img.naturalWidth > 0, await picture.elementHandle())
  assert.ok(await picture.evaluate((img) => img.complete && img.naturalWidth > 0), 'the agent\'s own picture loads')
  assert.equal(await row.getByTestId('thought-person-jump').count(), 1)
  await shot(page, '22-agent-context', width)
  assert.deepEqual(api.state.unexpected, [])
  assert.deepEqual(errors, [])
  await context.close()
}

const cardPreview = async (browser, options, width) => {
  const api = createMockApi()
  const { context, errors, page } = await open(browser, options, api, 'dm')
  const { editor } = at(page)
  const draft = 'Please include delivery times'
  await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
  await editor.fill(draft)
  const cardId = '70000000-0000-4000-8000-000000000900'
  const preview = page.locator(`[data-card-preview="${cardId}"]`)
  const send = (state) => fixture(page, 'cardPreview', { runId: ids.runMain, cardId, preview: state, content: '' })
  await send({ phase: 'preparing' })
  await preview.getByRole('status').waitFor()
  assert.equal(await preview.locator('.chat-card').evaluate(node => getComputedStyle(node).backgroundColor),
    'rgb(255, 255, 255)')
  const original = await preview.elementHandle()
  const start = await page.evaluate(() => performance.now())
  await send({ phase: 'display', title: 'Compare delivery times', detail: 'Three suppliers responded.' })
  await preview.getByText('Three suppliers responded.').waitFor()
  console.log(`Card preview frame to readable copy at ${width}: ${Math.round(await page.evaluate(() => performance.now()) - start)} ms`)
  assert.equal(await preview.evaluate((node, previous) => node === previous, original), true)
  assert.equal(await preview.locator('a, button, input, select, textarea, [tabindex]').count(), 0)
  assert.equal(await editor.evaluate((node) => node === document.activeElement), true)
  await fixture(page, 'endRun', ids.runMain)
  await preview.waitFor({ state: 'detached' })
  assert.equal(await editor.innerText(), draft)
  assert.equal(await editor.evaluate((node) => node === document.activeElement), true)
  assert.deepEqual(errors, [])
  await context.close()
}

const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_THOUGHT_STEERING_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const [width, options] of WIDTHS) {
    const proofs = [
      oneOnOne, endedFirst, answeringInThread, sharedRoom, reopenedFromReply, withheldRecord, agentContext, cardPreview,
    ]
    for (const proof of proofs) {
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
