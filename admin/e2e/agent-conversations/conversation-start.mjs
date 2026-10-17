import assert from 'node:assert/strict'

import { clickChannelTab } from '../navigation/lib/page.mjs'
import { shot } from './viewports.mjs'

/**
 * Three things an agent DM does for the person talking in it
 * (docs/standards/reply-threads.md → "Titles", "The list rule", "Where the
 * agent's entry lands"):
 *
 * - a conversation's first message names it at once, clipped to eight words,
 *   and the model's short name replaces that with no reload;
 * - a conversation nothing has been said in is listed only while its opener
 *   stands in it, and the next "New conversation" hands the same one back;
 * - the home's "Start with the latest conversation" switch makes the agent's
 *   sidebar entry open the latest conversation, and pressing the entry again
 *   from inside the DM returns to the home.
 *
 * Run last: it opens conversations in the DM, so every count above stands.
 */

/** Nine words, so the interim title shows the eight-word cut. */
export const NAMING_QUESTION = 'Could you please go through every invoice we sent in March'
const NAMING_INTERIM = 'Could you please go through every invoice we…'
/** What the scripted model names it (`mock-server.mjs` → `conversationTitles`). */
export const NAMING_TITLE = 'March invoice review'

const START_WITH_LATEST = 'Start with the latest conversation'

const sidebarRows = (page) => page.locator('[data-testid="agent-session-sidebar-row"]:visible')

/**
 * The agent DM's own entry in the sidebar — the row a person presses to reach
 * the agent. It is the row that opens and closes; its conversations are not.
 */
const agentEntry = (page, agentName) => page
  .locator('.sidebar-menu-row[data-menu-expanded] > button[data-menu-part="link"]:visible', { hasText: agentName })
  .first()

const threadIdOf = (page) => new URL(page.url()).pathname.split('/threads/')[1] ?? null

export const exerciseConversationStart = async ({
  api,
  composer,
  expectTopHeading,
  fixture,
  gallery,
  goto,
  ownerToken,
  plan,
  prisma,
  screenshots,
  sendNamingMessage,
  sidebarNewConversation,
}) => {
  const desktop = gallery.pages.desktop
  const phone = gallery.pages.phone
  const home = `/channels/${fixture.dmRoom.id}`
  const elsewhere = `/channels/${fixture.privateRoom.id}`
  const inDm = new RegExp(`${fixture.dmRoom.id}/threads/[0-9a-f-]{36}$`, 'u')
  plan.conversationTitles = { ...(plan.conversationTitles ?? {}), [NAMING_QUESTION]: NAMING_TITLE }

  // ---- short title ------------------------------------------------------
  await goto(desktop, home)
  await desktop.getByTestId('agent-session-home').last().waitFor({ timeout: 60_000 })
  const beforeNaming = desktop.url()
  await desktop.getByTestId('agent-session-home')
    .getByRole('button', { exact: true, name: 'New conversation' }).click()
  await desktop.waitForURL((url) => url.href !== beforeNaming && inDm.test(url.pathname))
  const namingThreadId = threadIdOf(desktop)
  const interim = await sendNamingMessage(desktop, namingThreadId, NAMING_QUESTION)
  assert.equal(interim, NAMING_INTERIM, 'the first message names it at once, cut at eight words')
  await expectTopHeading(desktop, NAMING_TITLE,
    'the model’s short name replaces the interim one on the open header, with no reload')
  await sidebarRows(desktop).filter({ hasText: NAMING_TITLE }).first().waitFor({ timeout: 30_000 })
  const stored = await prisma.thread.findUniqueOrThrow({ where: { id: namingThreadId }, select: { title: true } })
  assert.equal(stored.title, NAMING_TITLE, 'and it is the stored title, not a cache write')
  await shot(desktop, screenshots, 'conversation-start', 'desktop-short-title')

  // ---- an empty conversation is nobody's row ----------------------------
  const beforeEmpty = desktop.url()
  await sidebarNewConversation(desktop, fixture.agent.name).click()
  await desktop.waitForURL((url) => url.href !== beforeEmpty && inDm.test(url.pathname))
  const emptyThreadId = threadIdOf(desktop)
  assert.notEqual(emptyThreadId, namingThreadId)
  const standing = sidebarRows(desktop).filter({ hasText: 'New conversation' })
  await standing.first().waitFor({ timeout: 30_000 })
  assert.equal(await standing.first().getAttribute('aria-current'), 'page',
    'the empty conversation is listed for the person standing in it, as the one on screen')
  await shot(desktop, screenshots, 'conversation-start', 'desktop-empty-standing')

  // Left the way a person leaves: another room, pressed in the same sidebar.
  await desktop.locator('button[data-menu-part="link"]:visible', { hasText: 'Pricing room' }).first().click()
  await desktop.waitForURL((url) => url.pathname.startsWith(elsewhere), { timeout: 30_000 })
  await composer(desktop).waitFor({ timeout: 60_000 })
  await sidebarRows(desktop).filter({ hasText: NAMING_TITLE }).first().waitFor({ timeout: 30_000 })
  await sidebarRows(desktop).filter({ hasText: 'New conversation' }).first()
    .waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
  assert.equal(await sidebarRows(desktop).filter({ hasText: 'New conversation' }).count(), 0,
    'leaving it takes it off the list')
  const listed = await api(
    `/api/agents/${fixture.agent.id}/conversations?channelId=${fixture.dmRoom.id}`, ownerToken,
  )
  assert.equal(listed.status, 200)
  assert.ok(listed.payload.data.every((row) => row.id !== emptyThreadId),
    'and the server lists it nowhere')
  assert.ok(await prisma.thread.findUnique({ where: { id: emptyThreadId } }),
    'without deleting it')
  await shot(desktop, screenshots, 'conversation-start', 'desktop-empty-left')

  const beforeReuse = desktop.url()
  await sidebarNewConversation(desktop, fixture.agent.name).click()
  await desktop.waitForURL((url) => url.href !== beforeReuse && inDm.test(url.pathname))
  assert.equal(threadIdOf(desktop), emptyThreadId,
    'the next New conversation hands the same empty one back rather than a second')

  // ---- start with the latest conversation -------------------------------
  await goto(desktop, home)
  const homePanel = desktop.getByTestId('agent-session-home').last()
  await homePanel.waitFor({ timeout: 60_000 })
  const toggle = homePanel.getByRole('switch', { name: START_WITH_LATEST })
  await toggle.waitFor({ timeout: 30_000 })
  assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'the home starts off')
  const panelBox = await homePanel.boundingBox()
  const toggleBox = await toggle.boundingBox()
  assert.ok(panelBox && toggleBox)
  assert.ok(toggleBox.x + toggleBox.width > panelBox.x + panelBox.width * 0.75
    && toggleBox.y + toggleBox.height > panelBox.y + panelBox.height * 0.75,
  'the switch sits in the home’s bottom-right corner')
  const saved = desktop.waitForResponse((response) => response.request().method() === 'PATCH'
    && response.url().endsWith(`/api/channels/${fixture.dmRoom.id}/conversation-start`))
  await toggle.click()
  assert.equal((await saved).status(), 200)
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  const membership = await prisma.channelMember.findFirstOrThrow({
    where: { channelId: fixture.dmRoom.id, userId: fixture.owner.id },
    select: { startWithLatestConversation: true },
  })
  assert.equal(membership.startWithLatestConversation, true, 'the choice is the reader’s own, stored')
  await shot(desktop, screenshots, 'conversation-start', 'desktop-home-switch-on')

  // A fresh load elsewhere: the DM, busy only inside its conversations, is
  // still in Direct messages, because a room's recency reads every thread.
  await goto(desktop, elsewhere)
  await composer(desktop).waitFor({ timeout: 60_000 })
  await agentEntry(desktop, fixture.agent.name).click()
  await desktop.waitForURL((url) => inDm.test(url.pathname), { timeout: 30_000 })
  assert.equal(threadIdOf(desktop), namingThreadId,
    'pressing the agent opens the latest conversation, never the empty one')
  await expectTopHeading(desktop, NAMING_TITLE, 'the latest conversation is on screen')
  await shot(desktop, screenshots, 'conversation-start', 'desktop-entry-latest')

  await agentEntry(desktop, fixture.agent.name).click()
  await desktop.waitForURL((url) => url.pathname === home, { timeout: 30_000 })
  await desktop.getByTestId('agent-session-home').last().waitFor({ timeout: 30_000 })
  // Pressed from inside the DM, the entry is the way back to the switch.

  // The phone's channel list is restored from its read cache from before the
  // switch was pressed and refreshed behind it; the choice is on the fresh one.
  const freshChannels = phone.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/channels', { timeout: 60_000 })
  await goto(phone, '/channels')
  // No request at all means the restored list was still fresh, and so right.
  await freshChannels.catch(() => {})
  await agentEntry(phone, fixture.agent.name).waitFor({ timeout: 60_000 })
  await agentEntry(phone, fixture.agent.name).click()
  await phone.waitForURL((url) => inDm.test(url.pathname), { timeout: 30_000 })
  assert.equal(threadIdOf(phone), namingThreadId, 'the phone’s list lands on it too')
  await expectTopHeading(phone, NAMING_TITLE, 'the phone shows the latest conversation')
  await phone.waitForFunction((needle) => document.body.innerText.includes(needle),
    NAMING_QUESTION, { timeout: 30_000 })
  await shot(phone, screenshots, 'conversation-start', 'phone-entry-latest')
  await phone.getByRole('button', { name: 'Back to Channels' }).last().click()
  await phone.waitForURL((url) => url.pathname === '/channels')
  await shot(phone, screenshots, 'conversation-start', 'phone-latest-back-to-menu')
  // A phone's home opens on the DM's Conversations section; the home itself,
  // switch and all, is its Messages section.
  await goto(phone, home)
  await clickChannelTab(phone, 'Messages')
  const phoneSwitch = phone.getByRole('switch', { name: START_WITH_LATEST }).last()
  await phoneSwitch.waitFor({ timeout: 30_000 })
  assert.equal(await phoneSwitch.getAttribute('aria-checked'), 'true', 'the same choice on every device')
  await shot(phone, screenshots, 'conversation-start', 'phone-home-switch')

  // Off again: the entry goes home, as it did before anyone chose.
  await goto(desktop, home)
  const off = desktop.getByTestId('agent-session-home').last()
    .getByRole('switch', { name: START_WITH_LATEST })
  await off.waitFor({ timeout: 30_000 })
  const unsaved = desktop.waitForResponse((response) => response.request().method() === 'PATCH'
    && response.url().endsWith(`/api/channels/${fixture.dmRoom.id}/conversation-start`))
  await off.click()
  assert.equal((await unsaved).status(), 200)
  await goto(desktop, elsewhere)
  await composer(desktop).waitFor({ timeout: 60_000 })
  await agentEntry(desktop, fixture.agent.name).click()
  await desktop.waitForURL((url) => url.pathname === home, { timeout: 30_000 })
  await desktop.getByTestId('agent-session-home').last().waitFor({ timeout: 30_000 })
}
