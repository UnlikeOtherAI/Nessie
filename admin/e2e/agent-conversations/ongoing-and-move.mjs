import assert from 'node:assert/strict'

import { openViewportContext } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { expectQuietMove, moveHistory, watchMoveNotifications } from './move-notifications.mjs'
import { openThreadSection, shot, VIEWPORT_NAMES } from './viewports.mjs'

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
 * project's conversation, another person's DM).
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
    seeded.push({ title: trigger.name, threadId: trigger.targetThreadId, triggerId: trigger.id })
  }
  assert.equal(new Set(seeded.map((row) => row.threadId)).size, ONGOING_COUNT, 'one conversation each')
  return seeded
}

/** The header's overflow menu, present only while an action has no room beside the title. */
const moreActions = (page) => page.getByRole('button', { name: /^More page actions/ }).last()

/** Presses the header's move: inline where the header has room, else under More. */
const pressMove = async (page) => {
  const inline = page.locator('[data-page-header-action="move-conversation-updates"]:visible')
  if (await inline.count() > 0) {
    await inline.last().click()
    return
  }
  await moreActions(page).click()
  await page.getByRole('menuitem', { name: MOVE_LABEL }).click()
}

/** Whether the header offers the move, read without pressing it. */
const moveOffered = async (page) => {
  if (await page.locator('[data-page-header-action="move-conversation-updates"]:visible').count() > 0) return true
  if (await moreActions(page).count() === 0) return false
  await moreActions(page).click()
  // Other actions may stand under More, so the open menu is waited for, not the move.
  await page.getByRole('menuitem').first().waitFor({ timeout: 10_000 })
  const offered = await page.getByRole('menuitem', { name: MOVE_LABEL }).count() > 0
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem').first().waitFor({ state: 'detached', timeout: 10_000 })
  return offered
}

/** Waits until the header offers the move: it is drawn from the conversation's record and its agent's. */
const expectMoveOffered = async (page, label) => {
  const deadline = Date.now() + 30_000
  let offered = await moveOffered(page)
  while (!offered && Date.now() < deadline) {
    await page.waitForTimeout(250)
    offered = await moveOffered(page)
  }
  assert.ok(offered, label)
}

/** Opens a conversation and waits for its record, which is what the header offers the move from. */
const openConversation = async ({ composer, goto, page, path, threadId }) => {
  const record = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/v1/agents/threads/${threadId}/conversation`
    && response.request().method() === 'GET', { timeout: 60_000 })
  const [response] = await Promise.all([
    record, goto(page, path).then(() => composer(page).waitFor({ timeout: 60_000 })),
  ])
  assert.equal(response.status(), 200)
  await waitForStackSettled(page)
}

// Each width moves different sources. The trigger editor still uses the third one.
const moveStart = { desktop: 0, tablet: 5, phone: 3 }

/** The list of chats must stay independent when Ongoing expands. */
const expandOngoing = async ({ chats, more, rows, seeded, snapshot }) => {
  await settleCount(rows, 5, 'Ongoing opens with five rows')
  await chats.first().waitFor()
  const expected = seeded.map((row) => row.title).reverse()
  const titles = async (list) => (await list.allInnerTexts()).map((text) => text.match(/Status check [0-9]+/u)?.[0])
  assert.deepEqual(await titles(rows), expected.slice(0, 5), 'most recent updates first')
  assert.equal((await more.innerText()).trim(), 'Show more')
  const count = await chats.count()
  assert.equal(await chats.filter({ hasText: 'Status check' }).count(), 0)
  await snapshot('folded')
  await more.click()
  await settleCount(rows, ONGOING_COUNT, 'Show more lists the rest')
  assert.deepEqual(await titles(rows), expected)
  assert.equal(await more.count(), 0)
  assert.equal(await chats.count(), count, 'expanding Ongoing leaves Chats alone')
  await snapshot('open')
}

export const exerciseOngoing = async ({ fixture, gallery, goto, screenshots, seeded, setNavigationStyle }) => {
  await setNavigationStyle('classic')
  await gallery.capture('ongoing-classic', async (page, viewport) => {
    await goto(page, `/channels/${fixture.dmRoom.id}`)
    const listId = viewport === 'desktop' ? 'agent-conversations-column' : 'agent-conversations-tab'
    const list = page.getByTestId(listId).last()
    const section = list.getByRole('region', { name: 'Ongoing' })
    const chats = list.getByRole('list', { name: 'Chats' }).getByTestId('agent-conversation-column-row')
    await list.getByTestId('agent-conversation-list-more').waitFor({ timeout: 60_000 })
    await expandOngoing({
      chats, more: section.getByTestId('agent-conversation-ongoing-more'),
      rows: section.getByTestId('agent-conversation-column-row'), seeded,
      snapshot: (step) => shot(page, screenshots, 'ongoing-classic', `${viewport}-${step}`),
    })
    const count = await chats.count()
    const [older] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url())
        return response.request().method() === 'GET' && url.pathname === `/api/v1/agents/${fixture.agent.id}/conversations`
          && url.searchParams.has('cursor')
      }, { timeout: 60_000 }),
      list.getByTestId('agent-conversation-list-more').click(),
    ])
    assert.equal(older.status(), 200)
    assert.ok((await older.json()).data.length > 0, 'Show more loads another page of chats')
    await chats.nth(count).waitFor({ timeout: 60_000 })
    assert.equal(await section.getByTestId('agent-conversation-column-row').count(), ONGOING_COUNT)
    assert.equal(await chats.filter({ hasText: 'Status check' }).count(), 0)
    for (const kind of ['tickets', 'documents']) {
      assert.equal(await list.getByTestId(`agent-conversation-${kind}`).count(), 0, `no ${kind} fold in a DM`)
    }
    await section.scrollIntoViewIfNeeded()
  })

  await setNavigationStyle('tree')
  for (const viewport of VIEWPORT_NAMES) {
    const page = gallery.pages[viewport]
    await goto(page, '/channels')
    const branchId = `sidebar-agent-sessions-${fixture.agent.id}`
    const toggle = page.locator(`button[aria-controls="${branchId}"]:visible`).last()
    await toggle.waitFor({ timeout: 60_000 })
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
    const branch = page.locator(`#${branchId}`).last()
    await branch.getByText('Ongoing', { exact: true }).waitFor()
    await branch.getByText('Chats', { exact: true }).waitFor()
    // Align the branch before shooting. The heading alone may already be
    // visible at the very bottom of the menu, with Show more off screen.
    await toggle.evaluate((button) => button.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await expandOngoing({
      chats: branch.getByTestId('agent-session-sidebar-row'),
      more: branch.getByTestId('agent-conversation-ongoing-more'),
      rows: branch.getByTestId('agent-session-sidebar-ongoing-row'), seeded,
      snapshot: (step) => shot(page, screenshots, 'ongoing-tree', `${viewport}-${step}`),
    })
  }
  await setNavigationStyle('classic')
}

export const exerciseMoveUpdates = async (flow) => {
  for (const viewport of VIEWPORT_NAMES) {
    const at = moveStart[viewport]
    await moveAtWidth(flow, viewport, flow.seeded.slice(at, at + 2))
  }
}

const moveAtWidth = async ({ apiOk, composer, fixture, gallery, goto, ownerToken, prisma, screenshots }, viewport,
  [first, second]) => {
  const page = gallery.pages[viewport]
  const path = (id) => `/channels/${fixture.dmRoom.id}/threads/${id}`
  const open = ({ threadId }) => openConversation({ composer, goto, page, path: path(threadId), threadId })
  const history = moveHistory(page)
  const snapshot = (step) => shot(page, screenshots, 'move-updates', `${viewport}-${step}`)

  // A schedule reading this chat cannot follow a move. Exercise both the
  // empty and nonempty receipt on a retry whose first response was lost.
  const stays = viewport === 'desktop' ? null : await prisma.agentTrigger.create({ data: {
    agentId: fixture.agent.id, type: 'scheduled', name: 'Morning recap', enabled: false,
    config: { cron: '0 9 * * *', skipWhenEmpty: true, createdByUserId: fixture.owner.id },
    targetChannelId: fixture.dmRoom.id, targetThreadId: first.threadId,
  } })

  // Commit the first move on the real server, but lose its answer. Release the
  // request only after the pending state is captured, even on a slow worker.
  const sent = []
  const endpoint = `**/agents/threads/${first.threadId}/move-updates`
  let release
  const held = new Promise((done) => { release = done })
  let original
  await page.route(endpoint, async (route) => {
    sent.push(route.request().postDataJSON())
    if (sent.length !== 1) return route.continue()
    await held
    const response = await route.fetch()
    original = (await response.json()).data
    return route.abort('failed')
  })
  try {
    await open(first)
    await expectMoveOffered(page, 'a bound conversation offers the move')
    const notifications = await watchMoveNotifications(page)
    await pressMove(page)
    await page.getByTestId('conversation-move-pending').waitFor({ timeout: 10_000 })
    await snapshot('pending')
    release()
    const failed = page.getByTestId('conversation-move-failed')
    await failed.waitFor({ timeout: 30_000 })
    assert.match(await failed.innerText(), /We couldn’t confirm whether the updates moved\./)
    assert.equal(original.created, true)
    assert.equal(original.repeated, false)
    assert.deepEqual(original.moved.map((source) => source.id), [first.triggerId])
    await snapshot('failed')
    await expectQuietMove(notifications, history, original.threadId)
    const [retried] = await Promise.all([
      page.waitForResponse(endpoint),
      failed.getByRole('button', { name: 'Try again' }).click(),
    ])
    assert.equal(retried.status(), 200)
    const receipt = (await retried.json()).data
    assert.equal(receipt.repeated, true)
    assert.deepEqual(receipt.keptBehind.map(({ id, reason }) => [id, reason]),
      stays ? [[stays.id, 'skip_when_empty']] : [])
    assert.equal(receipt.threadId, original.threadId)
    await page.waitForURL((url) => url.pathname === path(original.threadId))
  } finally {
    release()
    await page.unroute(endpoint)
  }
  assert.equal(sent.length, 2, 'one press and one retry')
  assert.equal(sent[0].to, 'new')
  assert.ok(sent[0].clientRequestId, 'the press names itself')
  assert.deepEqual(sent[1], sent[0], 'the retry repeats the press')
  const receipts = await prisma.agentConversationMoveReceipt.findMany({
    where: { userId: fixture.owner.id, key: `rest:${sent[0].clientRequestId}` }, select: { threadId: true },
  })
  assert.deepEqual(receipts, [{ threadId: original.threadId }])
  const moved = await apiOk(`/api/v1/workflows/triggers/${first.triggerId}`, ownerToken)
  assert.equal(moved.targetThreadId, original.threadId)
  const back = page.getByTestId('conversation-card').locator(`a[href="${path(first.threadId)}"]`)
  await back.waitFor({ timeout: 30_000 })
  await waitForStackSettled(page)
  await snapshot('opened')
  const kept = page.getByTestId('conversation-move-kept')
  if (stays) {
    await settleCount(kept, 1, 'the first received result explains the partial move once')
    assert.match(await kept.innerText(), /Morning recap: Stays in the old conversation/)
    const unchanged = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: stays.id } })
    assert.equal(unchanged.targetThreadId, first.threadId)
    await kept.getByRole('button', { name: 'Dismiss' }).click()
    await kept.waitFor({ state: 'detached' })
  } else assert.equal(await kept.count(), 0, 'nothing stayed behind')
  await back.click()
  await page.waitForURL((url) => url.pathname === path(first.threadId))
  await page.getByText(`${first.title}: all clear.`, { exact: true }).last().waitFor()
  await waitForStackSettled(page)
  assert.equal(await moveOffered(page), false, 'the old conversation keeps history but no move')
  await snapshot('history')
  if (stays) {
    await page.goBack()
    await page.waitForURL((url) => url.pathname === path(original.threadId))
    await back.waitFor()
    await waitForStackSettled(page)
    assert.equal(await kept.count(), 0, 'Back never reopens the dismissed notice')
  }

  // Refused: the updates moved elsewhere between reading the page and pressing.
  await open(second)
  await expectMoveOffered(page, 'a bound conversation offers the move')
  const concurrent = `**/agents/threads/${second.threadId}/move-updates`
  let competingMove
  await page.route(concurrent, async (route) => {
    competingMove = await apiOk(`/api/v1/agents/threads/${second.threadId}/move-updates`, ownerToken,
      { body: JSON.stringify({ to: 'new' }), method: 'POST' })
    return route.continue()
  })
  try {
    const notifications = await watchMoveNotifications(page)
    await pressMove(page)
    const refused = page.getByTestId('conversation-move-refused')
    await refused.waitFor({ timeout: 30_000 })
    assert.match(await refused.innerText(), /Nothing reports into this conversation now\./)
    assert.equal(await refused.getByRole('button', { name: 'Try again' }).count(), 0, 'a refusal offers no retry')
    await snapshot('refused')
    await expectQuietMove(notifications, history, competingMove.threadId)
    await refused.getByRole('button', { name: 'Dismiss' }).click()
    await refused.waitFor({ state: 'detached' })
    assert.equal(new URL(page.url()).pathname, path(second.threadId))
  } finally {
    history.close()
    await page.unroute(concurrent)
  }
}

export const exerciseTriggerTarget = async ({ desktop, fixture, goto, screenshots, seeded }) => {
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
  await desktop.getByTestId('agent-trigger-row').filter({ hasText: 'Posts here' }).waitFor()
}

/**
 * A project's ticket updates in the owner's DM: its conversation has a
 * Tickets tab listing the agent's ticket work in that project, wherever it lives.
 */
export const exerciseConversationTickets = async ({
  ensureBoundConversation, fixture, gallery, goto, prisma, ticketTitles,
}) => {
  const bound = await prisma.$transaction((tx) => ensureBoundConversation(tx, {
    agentId: fixture.agent.id, channelId: fixture.dmRoom.id, kind: 'project',
    personUserId: fixture.owner.id, projectId: fixture.scope.projectId,
  }))
  assert.notEqual(bound.outcome, 'refused', 'the project reports into the owner\'s DM')
  await prisma.message.create({ data: {
    agentId: fixture.agent.id, content: 'Project update', role: 'assistant', threadId: bound.threadId,
  } })
  await gallery.capture('conversation-tickets', async (page) => {
    await goto(page, `/channels/${fixture.dmRoom.id}/threads/${bound.threadId}`)
    await page.getByText('Project update', { exact: true }).last().waitFor({ timeout: 60_000 })
    await waitForStackSettled(page)
    const [answer] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url())
        return url.pathname === `/api/v1/agents/${fixture.agent.id}/conversations`
          && url.searchParams.get('work') === 'ticket' && url.searchParams.get('projectId') === fixture.scope.projectId
      }),
      openThreadSection(page, 'tickets'),
    ])
    assert.equal(answer.status(), 200)
    const rows = page.getByTestId('channel-tickets-panel').last().getByTestId('agent-conversation-row')
    await settleCount(rows, ticketTitles.length, 'the project tab lists its ticket work')
    const listed = await rows.allInnerTexts()
    for (const title of ticketTitles) assert.ok(listed.some((row) => row.includes(title)), `${title}: ${listed}`)
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'tickets')
  })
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

  // DM readers can reach their own trigger and its history with Admin closed.
  await prisma.teamSectionRule.create({ data: {
    teamId: fixture.scope.teamId, subject: member.id, section: 'admin', allowed: false,
  } })
  const context = await openViewportContext(browser, {
    name: 'desktop', token: await tokenFor(issueSessionToken, member, fixture.scope),
  })
  try {
    const page = (await context.newPage()).page
    await goto(page, `/channels/${room.id}/threads/${threadId}`)
    await openThreadSection(page, 'triggers')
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
    const read = (suffix) => page.waitForResponse(response => response.request().method() === 'GET'
      && new URL(response.url()).pathname === `/api/v1/workflows/triggers/${own.id}${suffix}`)
    const [detail, history] = await Promise.all([read(''), read('/history'), row.getByRole('link').first().click()])
    assert.equal(detail.status(), 200)
    assert.equal(history.status(), 200)
    await page.waitForURL((url) => url.pathname.endsWith(own.id), { timeout: 30_000 })
    await page.getByTestId('trigger-read-only').waitFor()
    await page.locator('[data-sidebar-menu="channels"]:visible').waitFor()
    assert.equal(await page.locator('[data-sidebar-menu="admin"]:visible').count(), 0)
    await shot(page, screenshots, 'member-triggers-tab', 'desktop-detail')
    await goto(page, '/admin/automations')
    await page.getByText('You do not have access to this section in this team.', { exact: false }).waitFor()
  } finally {
    await context.close().catch(() => {})
  }
}
