// The Inbox for Facebook and Instagram conversations: provider marks and the
// agent slot, the reader header, the agent line in its eight states, the
// composer's reply window, counter and refusals, and the timeline.
import { assert } from './meta-harness.mjs'
import { metaIds } from './meta-fixtures.mjs'

const DANA = `/comms/conversations/${metaIds.dana}`

const sameJson = (actual, expected, message) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}\n  expected ${JSON.stringify(expected)}\n  received ${JSON.stringify(actual)}`)

const agentLine = (page) => page.getByTestId('agent-line')
// Found by what they are rather than their English names, so the German and
// Czech passes walk the same composer.
const replyBox = (page) => page.locator('textarea.comms-compose-editor')
const sendButton = (page) => page.locator('button.admin-compose-send')

export const walkInbox = async (h) => {
  const { page } = h
  // Clients opens on its Dashboard; the Inbox is its own address.
  await h.goto('/comms/inbox')
  await page.getByText('Dana Whitfield').first().waitFor()
  await page.getByText('Facebook customer').first().waitFor()
  await page.getByText('Juno asked for help').first().waitFor()
  assert(await page.getByTestId('queue-row-agent').count() >= 3, 'the agent slot is missing from agent-answered rows')
  assert(await page.locator('a[href^="/comms/conversations/"] [data-provider="instagram"]').count() >= 2,
    'the Instagram mark is missing from its rows')
  // The Clients menu's accounts are the Inbox's account filter: a Page's two
  // accounts share its name, so each row's mark names its network.
  if (h.viewport === 'desktop') {
    for (const network of ['Facebook', 'Instagram']) {
      assert(await page.getByRole('link', { name: new RegExp(`^${network}\\s*Harbour Books`) }).count() === 1,
        `the ${network} account's menu row does not name its network`)
    }
    assert(await page.getByRole('navigation', { name: 'Clients' }).locator('[data-provider="facebook"]').count() === 1,
      'the Facebook account has no Facebook mark in the menu')
  }
  await h.shot('inbox', 'providers')
}

/** A person replies once they have taken the conversation, as with email. */
const takeOver = (meta) => {
  meta.setConversation(metaIds.dana, { assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example' })
  meta.setAutomation(metaIds.dana, 'paused_by_person')
}

export const walkReader = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  meta.setConversation(metaIds.dana, { assignedUserId: null, assignedUserLabel: null })
  meta.setAutomation(metaIds.dana, 'on')
  meta.setReplyWindow(metaIds.dana, 'open')
  await h.goto(DANA)
  await page.getByRole('heading', { name: 'Dana Whitfield' }).waitFor()
  const via = page.getByTestId('reader-via')
  assert((await via.textContent()).startsWith('via Facebook · Harbour Books'), `reader header: ${await via.textContent()}`)
  // Unclaimed, the agent answers and a person can write a note.
  assert(await page.getByRole('tablist').count() === 0, 'an unclaimed conversation offers Reply')
  await h.shot('conversation-facebook', 'reader')
  await page.getByTestId('agent-line').getByRole('button', { name: 'Take over' }).click()
  // The composer's sender line names the customer, never their Page-scoped id.
  await page.getByText('From Harbour Books → Dana Whitfield').waitFor()
  const windowLine = page.getByTestId('reply-window')
  assert(await windowLine.textContent() === 'Reply by 14:32 tomorrow', `window line: ${await windowLine.textContent()}`)
  assert(/29 September 2026.*14:32/.test(await windowLine.locator('[title]').getAttribute('title')),
    'the window line has no full date')
  await h.shot('conversation-facebook', 'reader-taken-over')

  // The timeline: attachments by name, an unsent message, one sent outside Nessie, an agent's, a failed one.
  await page.getByText('Open Facebook to view').waitFor()
  assert(await page.locator('article').getByText('Photo', { exact: true }).count() === 2, 'two photos are not two pills')
  await page.getByText('Voice message', { exact: true }).waitFor()
  await page.getByText('This message was unsent.').waitFor()
  await page.getByText('Sent from Facebook').waitFor()
  await page.locator('[data-author-kind="agent"]').getByText('Agent', { exact: true }).waitFor()
  await page.getByText("This person can't receive messages from the account right now.").first().waitFor()
  await page.evaluate(() => {
    const scroller = document.querySelector('main [class*="overflow-y-auto"][class*="space-y-3"]')
    if (scroller) scroller.scrollTop = 0
  })
  await h.shot('timeline-facebook', 'top')

  await h.goto(`/comms/conversations/${metaIds.nameless}`)
  await page.getByRole('heading', { name: 'Facebook customer' }).waitFor()
  await page.getByText('Story mention', { exact: true }).waitFor()
  // The author is named above the group's bubbles, never by a Page-scoped id.
  await page.locator('.comms-message-meta').getByText('Facebook customer', { exact: true }).waitFor()
  await h.shot('conversation-facebook', 'unnamed-customer')
}

const LINE = {
  on: 'Auto replies on · Juno',
  on_draft: 'Juno drafts replies for approval',
  working: 'Juno is replying…',
  awaiting_approval: 'Juno drafted a reply',
  paused_by_person: 'Auto replies paused',
  paused_by_agent: 'Juno asked for help: “Customer wants a refund for order 1182 and asked for a manager”',
  paused_limit: 'Auto replies paused: reply limit reached',
  paused_authority: 'Auto replies paused: nobody who manages this channel has authorized them',
}

/** Whether the reader's assignee menu offers Assign to me, the Inbox's own name for a claim. */
const offersAssignToMe = async (page) => {
  await page.getByRole('button', { name: /^Assignee: / }).click()
  const menu = page.getByRole('menu')
  await menu.waitFor()
  const offered = await menu.getByRole('menuitem', { name: 'Assign to me' }).count() > 0
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  return offered
}

export const walkAgentLine = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  meta.setConversation(metaIds.dana, { assignedUserId: null, assignedUserLabel: null })
  meta.setAutomation(metaIds.dana, 'off')
  await h.goto(DANA)
  await page.getByRole('heading', { name: 'Dana Whitfield' }).waitFor()
  assert(await agentLine(page).count() === 0, 'an agent line shows while no agent answers')
  assert(await offersAssignToMe(page), 'no agent answers, and the assignee menu does not offer Assign to me')
  await h.shot('agent-line', 'off')

  for (const [state, sentence] of Object.entries(LINE)) {
    meta.setConversation(metaIds.dana, { assignedUserId: null, assignedUserLabel: null })
    meta.setAutomation(metaIds.dana, state)
    await h.reload()
    await agentLine(page).waitFor()
    const text = await agentLine(page).locator('[title]').first().textContent()
    assert(text === sentence, `${state}: ${text}`)
    const buttons = await agentLine(page).getByRole('button').allTextContents()
    const links = await agentLine(page).getByRole('link').allTextContents()
    const expected = {
      on: [['Take over'], ['Agent activity']],
      on_draft: [['Take over'], ['Agent activity']],
      working: [['Take over'], ['Agent activity']],
      awaiting_approval: [[], ['Review']],
      paused_by_person: [['Resume auto replies'], ['Agent activity']],
      paused_by_agent: [['Take over', 'Resume auto replies'], ['Agent activity']],
      paused_limit: [['Take over', 'Resume auto replies'], ['Agent activity']],
      paused_authority: [[], ['Open channel', 'Agent activity']],
    }[state]
    sameJson([buttons, links], expected, `${state} actions`)
    if (expected[0].includes('Take over')) {
      assert(!await offersAssignToMe(page), `${state}: Assign to me beside Take over`)
    }
    await h.shot('agent-line', state.replaceAll('_', '-'))
  }
  assert(await agentLine(page).getByRole('link', { name: 'Open channel' }).getAttribute('href')
    === `/comms/accounts/${metaIds.facebook}`, 'paused authority does not open the channel')

  meta.setAutomation(metaIds.dana, 'awaiting_approval')
  await h.reload()
  assert(await agentLine(page).getByRole('link', { name: 'Review' }).getAttribute('href')
    === `/channels/${metaIds.room}/threads/${metaIds.thread}`, 'Review does not open the activity thread')

  // Take over is the claim; Resume posts the revision it was read at.
  meta.setAutomation(metaIds.dana, 'on')
  await h.reload()
  const before = meta.detail(metaIds.dana).conversation.revision
  await agentLine(page).getByRole('button', { name: 'Take over' }).click()
  await agentLine(page).getByText('Auto replies paused').waitFor()
  sameJson(h.posted('POST', `/conversations/${metaIds.dana}/claim`).at(-1), { expectedRevision: before }, 'take over body')
  await agentLine(page).getByRole('button', { name: 'Resume auto replies' }).click()
  await agentLine(page).getByText('Auto replies on · Juno').waitFor()
  sameJson(h.posted('POST', `/conversations/${metaIds.dana}/automation/resume`).at(-1),
    { expectedRevision: before + 1 }, 'resume posts the revision')
}

export const walkComposer = async (h, { refusals = true } = {}) => {
  const { fixture, page } = h
  const meta = fixture.meta
  // The typing bubble Dana sees while the person writes: up on the first
  // keystroke, down when the draft is cleared or sent, and never in the
  // Human Agent days, which Meta grants to messages only.
  const typed = () => h.posted('POST', `/conversations/${metaIds.dana}/typing`)
  const typedSince = async (before, count) => {
    for (let tries = 0; tries < 50 && typed().length < before + count; tries += 1) await page.waitForTimeout(100)
    return typed().slice(before)
  }
  const bubble = (typing) => ({ streamId: metaIds.danaStream, typing })
  takeOver(meta)
  const windows = [
    ['closing', 'Reply within 40 minutes'],
    ['extended', "Reply by Friday 09:30 · Only a person can reply now — agents can't."],
  ]
  for (const [key, line] of windows) {
    meta.setReplyWindow(metaIds.dana, key)
    await h.goto(DANA)
    await page.getByTestId('reply-window').waitFor()
    const text = (await page.getByTestId('reply-window').textContent()).replace(/\s+/g, ' ')
    if (h.locale === 'en-GB') assert(text === line, `${key} window: ${text}`)
    await h.shot('composer', `window-${key}`)
    if (key === 'extended') {
      const before = typed().length
      await replyBox(page).fill('Te lo guardamos hasta el sábado')
      await replyBox(page).fill('')
      sameJson(await typedSince(before, 1), [], 'the Human Agent days showed Dana a typing bubble')
    }
  }
  meta.setReplyWindow(metaIds.dana, 'closed')
  await h.goto(DANA)
  await page.getByTestId('reply-window-closed').waitFor()
  assert(await page.getByRole('tablist').count() === 0, 'a closed window still offers Reply')
  if (h.locale === 'en-GB') {
    await page.getByText("Meta only allows a reply within 24 hours of the customer's last message. You can answer when Dana Whitfield writes again.").waitFor()
    await page.getByRole('textbox', { name: 'Note', exact: true }).waitFor()
  }
  await h.shot('composer', 'window-closed')

  meta.setReplyWindow(metaIds.dana, 'open')
  await h.goto(DANA)
  const typingBefore = typed().length
  await replyBox(page).fill('a'.repeat(1640))
  await page.getByTestId('reply-counter').waitFor()
  if (h.locale === 'en-GB') {
    assert(await page.getByTestId('reply-counter').textContent() === '1,640 / 2,000', 'the counter at 80%')
  }
  await h.shot('composer', 'counter-80')
  await replyBox(page).fill('a'.repeat(2050))
  assert(await sendButton(page).isDisabled(), 'Send is enabled over the limit')
  await h.shot('composer', 'counter-over')
  await replyBox(page).fill('')
  sameJson(await typedSince(typingBefore, 2), [bubble(true), bubble(false)],
    'typing did not put the bubble up once and take it down with the draft')
  if (!refusals) return

  const cases = [
    ['REPLY_WINDOW_CLOSED', 409, 'Meta no longer allows a reply here.', 'editable'],
    ['MESSAGE_TOO_LONG', 422, 'This reply is too long for the channel.', 'editable'],
    ['REPLY_UNAVAILABLE', 409, "Nessie can't send replies from this channel right now.", 'editable'],
    ['CHANNEL_NEEDS_RECONNECTING', 422, "Facebook stopped accepting Nessie's access to this channel", 'failed'],
    ['RECIPIENT_UNAVAILABLE', 422, "This person can't receive messages from the account right now. They may have blocked it", 'failed'],
    ['SEND_KEY_REUSED', 409, 'The conversation changed. Review the latest message before sending again.', 'editable'],
  ]
  for (const [code, status, sentence, outcome] of cases) {
    meta.setReplyRefusal({ code, status })
    await replyBox(page).fill(`Thanks, Dana — ${code}`)
    await sendButton(page).click()
    const alert = page.getByRole('alert').filter({ hasText: sentence })
    await alert.waitFor()
    if (code === 'CHANNEL_NEEDS_RECONNECTING' || code === 'REPLY_UNAVAILABLE') {
      assert(await alert.getByRole('link', { name: 'Open channel' }).getAttribute('href') === `/comms/accounts/${metaIds.facebook}`,
        `${code}: no link to the channel`)
    }
    if (outcome === 'editable') {
      assert(await replyBox(page).isEditable(), `${code}: the draft is not editable`)
      assert(await replyBox(page).inputValue() === `Thanks, Dana — ${code}`, `${code}: the words were lost`)
    } else {
      await page.getByRole('button', { name: 'Edit and try again' }).waitFor()
    }
    await h.shot('composer', `refused-${code.toLowerCase().replaceAll('_', '-')}`)
    if (outcome === 'failed') await page.getByRole('button', { name: 'Edit and try again' }).click()
    await replyBox(page).fill('')
  }

  await replyBox(page).fill('Yes, we will hold it until Saturday.')
  await sendButton(page).click()
  await page.getByText('Reply sent.').waitFor()
  for (let tries = 0; tries < 50 && typed().at(-1)?.typing !== false; tries += 1) await page.waitForTimeout(100)
  sameJson(typed().slice(-2), [bubble(true), bubble(false)], 'sending did not take the typing bubble down')
  const sent = h.posted('POST', `/conversations/${metaIds.dana}/replies`).at(-1)
  assert(sent.body === 'Yes, we will hold it until Saturday.' && sent.streamId === metaIds.danaStream,
    `the reply body: ${JSON.stringify(sent)}`)

  // Instagram counts bytes: 450 ü are 900 of its 1,000.
  meta.setConversation(metaIds.zoe, { assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example' })
  await h.goto(`/comms/conversations/${metaIds.zoe}`)
  await replyBox(page).fill('ü'.repeat(450))
  assert(await page.getByTestId('reply-counter').textContent() === '900 / 1,000', 'Instagram does not count bytes')
}
