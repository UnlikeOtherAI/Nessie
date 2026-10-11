// Delivery and read receipts (docs/standards/clients-meta-channels.md,
// "Receipts"): a reply's ticks in the reader and before an Inbox row's
// preview, their words and times, an email reply's missing receipt, and the
// reader telling the customer their newest message was seen — only for the
// person who may reply. Photographed light, dark and in a forced-colors palette.
import { assert } from './meta-harness.mjs'
import { metaIds } from './meta-fixtures.mjs'

const DANA = `/comms/conversations/${metaIds.dana}`
const DANA_NEWEST_INBOUND = 'b0000000-0000-4000-8000-000000000007'

/** Every reply's ticks on screen: the state, the title and the words a screen reader hears. */
const ticksOnScreen = (page, scope = '.comms-bubble') => page.locator(`${scope} [data-delivery]`)
  .evaluateAll((nodes) => nodes.map((node) => ({
    state: node.getAttribute('data-delivery'),
    title: node.getAttribute('title'),
    spoken: node.querySelector('.sr-only')?.textContent ?? node.textContent,
    colour: getComputedStyle(node).color,
  })))

const seenBodies = (h) => h.posted('POST', `/conversations/${metaIds.dana}/seen`)

export const walkReceipts = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  // Nobody holds the conversation: the reader shows the ticks and tells the customer nothing.
  meta.setConversation(metaIds.dana, { assignedUserId: null, assignedUserLabel: null })
  meta.setAutomation(metaIds.dana, 'on')
  meta.setReplyWindow(metaIds.dana, 'open')
  const before = seenBodies(h).length
  await h.goto(DANA)
  await page.getByRole('heading', { name: 'Dana Whitfield' }).waitFor()
  await page.locator('.comms-bubble [data-delivery="read"]').first().waitFor()
  const ticks = await ticksOnScreen(page)
  const byState = (state) => ticks.filter((tick) => tick.state === state)
  // Times are the fixture clock's in London: 10:30 UTC is 11:30 BST.
  const expected = [
    ['read', 'Seen 08:50'], ['read', 'Seen 09:54'], ['failed', null],
    ['delivered', 'Delivered 10:11'], ['sent', 'Sent 10:20'],
  ]
  assert(JSON.stringify(ticks.map((tick) => [tick.state, tick.title])) === JSON.stringify(expected),
    `the reader's ticks: ${JSON.stringify(ticks.map((tick) => [tick.state, tick.title]))}`)
  for (const tick of ticks.filter((item) => item.title)) {
    assert(tick.spoken === tick.title, `${tick.state}: the screen reader hears "${tick.spoken}", not "${tick.title}"`)
  }
  assert(byState('failed')[0].spoken === 'Not sent', 'a failed reply does not say so in words')
  assert(byState('read')[0].colour !== byState('delivered')[0].colour, 'seen ticks look like delivered ticks')
  assert(byState('delivered')[0].colour === byState('sent')[0].colour, 'delivered and sent ticks differ in colour')
  await page.waitForTimeout(500)
  assert(seenBodies(h).length === before, 'a reader who may not reply told the customer their message was seen')
  await h.shot('receipts', 'timeline', {
    scrollTo: page.locator('.comms-bubble [data-delivery="delivered"]').first(),
  })

  // Taken over, the reader tells the customer once, naming the newest message it shows.
  meta.setConversation(metaIds.dana, { assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example' })
  meta.setAutomation(metaIds.dana, 'paused_by_person')
  await h.reload()
  await page.getByRole('heading', { name: 'Dana Whitfield' }).waitFor()
  const deadline = Date.now() + 10_000
  while (seenBodies(h).length === before && Date.now() < deadline) await page.waitForTimeout(100)
  const told = seenBodies(h).slice(before)
  assert(JSON.stringify(told) === JSON.stringify([{ messageId: DANA_NEWEST_INBOUND }]),
    `the seen posts: ${JSON.stringify(told)}`)

  // The Inbox row: the reply's ticks before its preview, only on the row answered last.
  await h.goto('/comms/inbox')
  const marta = page.locator(`a[href^="/comms/conversations/${metaIds.marta}"]`).first()
  await marta.waitFor()
  const rowTicks = await ticksOnScreen(page, `a[href^="/comms/conversations/${metaIds.marta}"]`)
  assert(rowTicks.length === 1 && rowTicks[0].state === 'read' && rowTicks[0].title === 'Seen 11:28',
    `the answered row's ticks: ${JSON.stringify(rowTicks)}`)
  assert(await page.locator(`a[href^="/comms/conversations/${metaIds.zoe}"] [data-delivery]`).count() === 0,
    'a row the customer wrote last draws ticks')
  await h.shot('receipts', 'inbox-row')

  // Email gives no receipt, and says so.
  await h.goto(`/comms/conversations/${fixture.ids.conversation}`)
  await page.locator('.comms-bubble [data-delivery="sent"]').first().waitFor()
  const email = await ticksOnScreen(page)
  assert(email.filter((tick) => tick.state === 'sent')
    .every((tick) => /^Sent .+ · email gives no delivery receipt$/.test(tick.title)),
  `email ticks: ${JSON.stringify(email.map((tick) => tick.title))}`)
  assert(email.some((tick) => tick.state === 'clock') && email.some((tick) => tick.state === 'unknown'),
    'the email history lost its sending and uncertain replies')

  if (h.viewport !== 'desktop') return
  // Dark, and a forced-colors palette where seen keeps the system highlight.
  await page.evaluate(() => localStorage.setItem('nessie.theme.choice', 'midnight'))
  await h.goto(DANA)
  await page.locator('.comms-bubble [data-delivery="read"]').first().waitFor()
  await h.shot('receipts', 'timeline-dark', {
    scrollTo: page.locator('.comms-bubble [data-delivery="delivered"]').first(),
  })
  await page.evaluate(() => localStorage.setItem('nessie.theme.choice', 'nessie'))
  await page.emulateMedia({ forcedColors: 'active' })
  await h.reload()
  await page.locator('.comms-bubble [data-delivery="read"]').first().waitFor()
  const forced = await ticksOnScreen(page)
  const forcedColour = (state) => forced.find((tick) => tick.state === state).colour
  assert(forcedColour('read') !== forcedColour('delivered'), 'forced colours flatten seen into delivered')
  await h.shot('receipts', 'timeline-forced-colors', {
    scrollTo: page.locator('.comms-bubble [data-delivery="delivered"]').first(),
  })
  await page.emulateMedia({ forcedColors: 'none' })
}
