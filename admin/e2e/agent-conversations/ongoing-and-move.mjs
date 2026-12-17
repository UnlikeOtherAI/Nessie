import assert from 'node:assert/strict'

import { openViewportContext } from '../navigation/lib/browser.mjs'
import { shot } from './viewports.mjs'

/**
 * What reports into an agent DM, as the admin draws it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors):
 *
 * - **Ongoing** above the chats, five rows then "Show more", in Classic's
 *   column (and its phone tab) and in Tree's menu;
 * - **Move updates to a new conversation** in a bound conversation's header,
 *   with its pending, failed-then-retried and refused states, one request id
 *   per press;
 * - the trigger page's Target naming and linking the conversation;
 * - the editor saying where a new standing trigger reports, and "Post in this
 *   conversation instead" from inside one;
 * - a project conversation's **Tickets** tab;
 * - the Triggers tab for a DM's person who manages nothing, listing a source
 *   they may not read by its kind.
 *
 * Seeded through the API where a person would act (triggers made by the
 * owner) and through the writers the server uses where no screen does (a
 * project's conversation, another person's DM). Run last: it adds
 * conversations every count before it would see.
 */

const ONGOING_COUNT = 7
const MOVE_LABEL = 'Move updates to a new conversation'

/** Waits for a locator's count to settle on `expected`, then asserts it. */
const settleCount = async (locator, expected, label) => {
  const deadline = Date.now() + 30_000
  let count = await locator.count()
  while (count !== expected && Date.now() < deadline) {
    await new Promise((done) => { setTimeout(done, 200) })
    count = await locator.count()
  }
  assert.equal(count, expected, label)
}

/** Standing triggers in the owner's DM, each in a conversation of its own. */
export const seedOngoingConversations = async ({ apiOk, fixture, ownerToken, prisma }) => {
  const seeded = []
  for (let index = 0; index < ONGOING_COUNT; index += 1) {
    const trigger = await apiOk(`/api/v1/workflows/agents/${fixture.agent.id}/triggers`, ownerToken, {
      body: JSON.stringify({
        config: { interval_minutes: 1440 }, conversation: 'own', enabled: false,
        name: `Status check ${index + 1}`, targetChannelId: fixture.dmRoom.id, type: 'interval',
      }),
      method: 'POST',
    })
    assert.ok(trigger.targetThreadId, `trigger ${index + 1} reports into a conversation of its own`)
    // The server lists a conversation once something visible was said in it:
    // each gets the update its trigger would have posted.
    await prisma.message.create({ data: {
      agentId: fixture.agent.id, content: `Status check ${index + 1}: all clear.`, role: 'assistant',
      threadId: trigger.targetThreadId,
    } })
    seeded.push({ threadId: trigger.targetThreadId, triggerId: trigger.id })
  }
  assert.equal(new Set(seeded.map((row) => row.threadId)).size, ONGOING_COUNT, 'one conversation each')
  return seeded
}

/** Presses the header's move: inline where the header has room, else under More. */
const pressMove = async (page) => {
  const inline = page.locator('[data-page-header-action="move-conversation-updates"]:visible')
  if (await inline.count() > 0) {
    await inline.last().click()
    return
  }
  await page.getByRole('button', { name: 'More', exact: true }).last().click()
  await page.getByRole('menuitem', { name: MOVE_LABEL }).click()
}

/** Whether the header offers the move, read without pressing it. */
const moveOffered = async (page) => {
  if (await page.locator('[data-page-header-action="move-conversation-updates"]:visible').count() > 0) return true
  const more = page.getByRole('button', { name: 'More', exact: true }).last()
  if (await more.count() === 0) return false
  await more.click()
  const offered = await page.getByRole('menuitem', { name: MOVE_LABEL }).count() > 0
  await page.keyboard.press('Escape')
  return offered
}

export const exerciseOngoing = async ({ desktop, fixture, gallery, goto, screenshots, setNavigationStyle }) => {
  // Classic: the column at 1280 px, the home's first tab below it.
  await setNavigationStyle('classic')
  await gallery.capture('ongoing-classic', async (page, viewport) => {
    await goto(page, `/channels/${fixture.dmRoom.id}`)
    const section = page.getByTestId('agent-conversation-ongoing').last()
    await section.waitFor({ timeout: 60_000 })
    const rows = section.locator('[data-testid="agent-conversation-column-row"]')
    await settleCount(rows, 5, `Ongoing opens with five rows (${viewport})`)
    const more = section.getByTestId('agent-conversation-ongoing-more')
    assert.equal((await more.innerText()).trim(), 'Show more', `then a quiet Show more (${viewport})`)
    await more.click()
    await settleCount(rows, ONGOING_COUNT, `Show more lists the rest (${viewport})`)
    assert.equal(await more.count(), 0, `and nothing is left to show (${viewport})`)
    // No workspace folds in a DM's own list: they live on the Activity page.
    assert.equal(await page.getByTestId('agent-conversation-tickets').count(), 0, `no Tickets fold (${viewport})`)
  })

  // Tree: the same section in the menu, under the agent's row.
  await setNavigationStyle('tree')
  await goto(desktop, `/channels/${fixture.dmRoom.id}`)
  const treeRows = desktop.getByTestId('agent-session-sidebar-ongoing-row')
  await settleCount(treeRows, 5, 'Tree: Ongoing opens with five rows')
  await shot(desktop, screenshots, 'ongoing-tree', 'desktop-folded')
  await desktop.getByTestId('agent-conversation-ongoing-more').click()
  await settleCount(treeRows, ONGOING_COUNT, 'Tree: Show more lists the rest')
  await shot(desktop, screenshots, 'ongoing-tree', 'desktop-open')
  await setNavigationStyle('classic')
}

export const exerciseMoveUpdates = async ({
  apiOk, composer, desktop, fixture, goto, ownerToken, screenshots, seeded,
}) => {
  const thread = (threadId) => `/channels/${fixture.dmRoom.id}/threads/${threadId}`
  const [first, second] = seeded

  // One press, its answer lost, Try again: the same request id twice, and one new conversation.
  const sent = []
  const onRequest = (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/move-updates')) sent.push(request.postDataJSON())
  }
  desktop.on('request', onRequest)
  let loseAnswer = true
  await desktop.route('**/move-updates', async (route) => {
    // Held long enough to photograph the pending line.
    await new Promise((done) => { setTimeout(done, 1_500) })
    if (!loseAnswer) return route.continue()
    loseAnswer = false
    await route.fetch()
    return route.abort('failed')
  })
  try {
    await goto(desktop, thread(first.threadId))
    await composer(desktop).waitFor({ timeout: 60_000 })
    await pressMove(desktop)
    await desktop.getByTestId('conversation-move-pending').waitFor({ timeout: 10_000 })
    await shot(desktop, screenshots, 'move-updates', 'desktop-pending')
    const failed = desktop.getByTestId('conversation-move-failed')
    await failed.waitFor({ timeout: 30_000 })
    await shot(desktop, screenshots, 'move-updates', 'desktop-failed')
    await failed.getByRole('button', { name: 'Try again' }).click()
    await desktop.waitForURL((url) => url.pathname.startsWith(`/channels/${fixture.dmRoom.id}/threads/`)
      && !url.pathname.endsWith(first.threadId), { timeout: 30_000 })
  } finally {
    await desktop.unroute('**/move-updates')
    desktop.off('request', onRequest)
  }
  assert.equal(sent.length, 2, 'the press and its retry')
  assert.equal(sent[0].to, 'new')
  assert.ok(sent[0].clientRequestId, 'the press names itself')
  assert.equal(sent[1].clientRequestId, sent[0].clientRequestId, 'the retry repeats the press, not a new one')
  const opened = new URL(desktop.url()).pathname.split('/').at(-1)
  const moved = await apiOk(`/api/v1/workflows/triggers/${first.triggerId}`, ownerToken)
  assert.equal(moved.targetThreadId, opened, 'the trigger reports where the move opened, so one conversation was made')
  await shot(desktop, screenshots, 'move-updates', 'desktop-opened')
  // Everything moved, so the new conversation says nothing about what stayed.
  assert.equal(await desktop.getByTestId('conversation-move-kept').count(), 0, 'nothing stayed behind')

  // The conversation left behind reports nothing now, so it no longer offers the move.
  await goto(desktop, thread(first.threadId))
  await composer(desktop).waitFor({ timeout: 60_000 })
  assert.equal(await moveOffered(desktop), false, 'a conversation nothing reports into offers no move')

  // Refused: the updates moved elsewhere between reading the page and pressing.
  await goto(desktop, thread(second.threadId))
  await composer(desktop).waitFor({ timeout: 60_000 })
  assert.equal(await moveOffered(desktop), true, 'a bound conversation offers the move')
  await desktop.route('**/move-updates', async (route) => {
    await apiOk(`/api/v1/agents/threads/${second.threadId}/move-updates`, ownerToken,
      { body: JSON.stringify({ to: 'new' }), method: 'POST' })
    return route.continue()
  })
  try {
    await pressMove(desktop)
    const refused = desktop.getByTestId('conversation-move-refused')
    await refused.waitFor({ timeout: 30_000 })
    assert.match(await refused.innerText(), /Nothing reports into this conversation now\./)
    assert.equal(await refused.getByRole('button', { name: 'Try again' }).count(), 0, 'a refusal offers no retry')
    await shot(desktop, screenshots, 'move-updates', 'desktop-refused')
    await refused.getByRole('button', { name: 'Dismiss' }).click()
    await refused.waitFor({ state: 'detached' })
    assert.ok(desktop.url().endsWith(second.threadId), 'a refusal stays where it was')
  } finally {
    await desktop.unroute('**/move-updates')
  }
}

export const exerciseTriggerTarget = async ({ composer, desktop, fixture, goto, screenshots, seeded }) => {
  const third = seeded[2]
  // The trigger page names the conversation and opens it.
  await goto(desktop, `/admin/automations/triggers/${third.triggerId}`)
  const link = desktop.getByTestId('trigger-target-conversation')
  await link.waitFor({ timeout: 60_000 })
  await shot(desktop, screenshots, 'trigger-target', 'desktop-page')
  await link.click()
  await desktop.waitForURL((url) => url.pathname === `/channels/${fixture.dmRoom.id}/threads/${third.threadId}`)

  // The editor, from that conversation's Triggers tab: a standing trigger gets a
  // conversation of its own, unless the person asks to post here.
  await goto(desktop, `/channels/${fixture.dmRoom.id}/threads/${third.threadId}?tab=triggers`)
  await desktop.getByTestId('agent-trigger-create').click()
  const dialog = desktop.getByRole('dialog')
  await dialog.getByRole('radio', { name: /^Interval/ }).check()
  const placement = dialog.getByTestId('trigger-report-conversation')
  await placement.waitFor({ timeout: 10_000 })
  assert.match(await placement.innerText(), /Its updates will appear in a conversation of their own\./)
  await shot(desktop, screenshots, 'trigger-editor', 'desktop-own')
  await placement.getByRole('switch', { name: 'Post in this conversation instead' }).click()
  assert.match(await placement.innerText(), /Its updates will appear in this conversation\./)
  await shot(desktop, screenshots, 'trigger-editor', 'desktop-here')
  await dialog.locator('#trigger-name').fill('Posts here')
  const created = desktop.waitForRequest((request) => request.method() === 'POST'
    && request.url().endsWith(`/api/v1/workflows/agents/${fixture.agent.id}/triggers`))
  await dialog.getByRole('button', { name: 'Create trigger' }).click()
  const body = (await created).postDataJSON()
  assert.equal(body.conversation, 'here', 'the create says where it reports')
  assert.equal(body.targetThreadId, third.threadId, 'and names the conversation it was set up in')
  await dialog.waitFor({ state: 'detached', timeout: 30_000 })
  await composer(desktop).waitFor({ timeout: 60_000 }).catch(() => {})
}

/**
 * A project's ticket updates in the owner's DM: its conversation has a
 * Tickets tab listing the agent's ticket work in that project, wherever it lives.
 */
export const exerciseConversationTickets = async ({
  desktop, ensureBoundConversation, fixture, goto, prisma, screenshots, ticketTitles,
}) => {
  const bound = await prisma.$transaction((tx) => ensureBoundConversation(tx, {
    agentId: fixture.agent.id, channelId: fixture.dmRoom.id, kind: 'project',
    personUserId: fixture.owner.id, projectId: fixture.scope.projectId,
  }))
  assert.notEqual(bound.outcome, 'refused', 'the project reports into the owner\'s DM')
  await goto(desktop, `/channels/${fixture.dmRoom.id}/threads/${bound.threadId}`)
  const tab = desktop.getByTestId('channel-tab-tickets')
  await tab.waitFor({ timeout: 60_000 })
  await tab.click()
  const panel = desktop.getByTestId('channel-tickets-panel')
  const rows = panel.locator('[data-testid="agent-conversation-row"]')
  await settleCount(rows, ticketTitles.length, 'the tab lists the agent\'s ticket work in the project')
  const listed = await rows.allInnerTexts()
  for (const title of ticketTitles) assert.ok(listed.some((row) => row.includes(title)), `${title}: ${listed}`)
  assert.match(desktop.url(), /[?&]tab=tickets\b/, 'the section is in the address')
  await shot(desktop, screenshots, 'conversation-tickets', 'desktop')
}

/**
 * A member who manages nothing, in their own DM with the agent: a conversation
 * something reports into has a Triggers tab, read-only, naming a source they
 * may not read by its kind, and listing the triggers they set up themselves
 * with a link to each one's page and nothing that changes it.
 */
export const exerciseMemberTriggersTab = async ({
  browser, fixture, goto, issueSessionToken, openTriggerConversation, prisma, screenshots, tokenFor,
}) => {
  const member = fixture.outsider
  const room = await prisma.channel.create({ data: {
    dmKey: `agent:${fixture.scope.organizationId}:${member.id}:${fixture.agent.id}`,
    label: fixture.agent.name, organizationId: fixture.scope.organizationId, projectId: fixture.scope.projectId,
    teamId: fixture.scope.teamId, type: 'dm', visibility: 'private',
  } })
  await prisma.thread.create({ data: { channelId: room.id, title: fixture.agent.name } })
  await prisma.agentBinding.create({ data: { agentId: fixture.agent.id, channelId: room.id } })
  await prisma.channelMember.create({ data: { channelId: room.id, role: 'member', userId: member.id } })
  // A trigger the member did not set up, reporting into their DM.
  const trigger = await prisma.agentTrigger.create({ data: {
    agentId: fixture.agent.id, config: { interval_minutes: 1440 }, enabled: false, name: 'Owner-only check',
    targetChannelId: room.id, type: 'interval',
  } })
  const { threadId } = await prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId: trigger.id }))

  const context = await openViewportContext(browser, {
    name: 'desktop', token: await tokenFor(issueSessionToken, member, fixture.scope),
  })
  try {
    const page = (await context.newPage()).page
    await goto(page, `/channels/${room.id}/threads/${threadId}`)
    const tab = page.getByTestId('channel-tab-triggers')
    await tab.waitFor({ timeout: 60_000 })
    await tab.click()
    const sources = page.getByTestId('conversation-source-row')
    await settleCount(sources, 1, 'the source the member may not read is listed')
    assert.match(await sources.first().innerText(), /Scheduled updates/, 'by its kind, not its name')
    assert.doesNotMatch(await page.getByTestId('agent-trigger-panel').innerText(), /Owner-only check/)
    assert.equal(await page.getByTestId('agent-trigger-create').count(), 0, 'nothing to add by hand')
    await shot(page, screenshots, 'member-triggers-tab', 'desktop')

    // A trigger the member set up themselves: listed by name, opening its own
    // page, with nothing on the row that changes it.
    const own = await prisma.agentTrigger.create({ data: {
      agentId: fixture.agent.id, config: { createdByUserId: member.id, interval_minutes: 1440 }, enabled: false,
      name: 'My morning check', targetChannelId: room.id, type: 'interval',
    } })
    const ownConversation = await prisma.$transaction((tx) => openTriggerConversation(tx, { triggerId: own.id }))
    await goto(page, `/channels/${room.id}/threads/${ownConversation.threadId}?tab=triggers`)
    const row = page.getByTestId('agent-trigger-row').filter({ hasText: 'My morning check' })
    await row.waitFor({ timeout: 60_000 })
    assert.equal(await row.getByRole('button').count(), 0, 'reading is not managing: no Run, Pause or Edit')
    assert.equal(await page.getByTestId('agent-trigger-create').count(), 0, 'still nothing to add by hand')
    await shot(page, screenshots, 'member-triggers-tab', 'desktop-own')
    await row.getByRole('link').first().click()
    await page.waitForURL((url) => url.pathname.endsWith(own.id), { timeout: 30_000 })
  } finally {
    await context.close().catch(() => {})
  }
}
