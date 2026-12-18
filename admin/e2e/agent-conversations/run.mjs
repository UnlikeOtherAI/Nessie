#!/usr/bin/env node
//   DATABASE_URL=postgresql://… pnpm --filter @nessie/admin test:e2e:agent-conversations
//
// Many isolated conversations with one agent, proved against the real stack:
// the API with its embedded worker on 5454, the admin on 5455 (or the pair
// NAV_E2E_API_PORT / NAV_E2E_ADMIN_PORT names, beside a dev loop), and a scripted
// OpenAI-compatible endpoint standing in for inference. What it claims is
// structural — that two conversations with the same agent run at once, that
// neither model request ever saw the other's turns, that a reader who is not
// in the room is told nothing, and that the doorway card resolves per viewer.
// It deliberately claims nothing about a real model's judgement.
//
// Spec: docs/plans/2026-09-08-agent-conversations.md § "Verification system" 5.
import assert from 'node:assert/strict'
import { mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
// The servers this suite starts are on these, so the pages must be too.
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import {
  assertFreshServersAvailable,
  startAdmin,
  startApi,
  stopProcess,
} from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { exerciseAgentCommunicationHistory } from './communications-history.mjs'
import { seedCommunicationHistory } from './communications-seed.mjs'
import { exerciseConversationCard } from './conversation-card.mjs'
import { exerciseConversationStart } from './conversation-start.mjs'
import { exerciseDocumentsFold, seedDocumentReviewThread } from './documents-fold.mjs'
import { saveFailureEvidence } from './failure-evidence.mjs'
import {
  ALPHA_QUESTION,
  BETA_QUESTION,
  RENAMED_TITLE,
  seedFixture,
  seedTicketThreads,
  tokenFor,
  waitForRun,
} from './fixture.mjs'
import { exerciseHomeColumn } from './home-column.mjs'
import { exerciseMessageRef } from './message-ref.mjs'
import { startMockModelServer } from './mock-server.mjs'
import { exerciseOrganisation } from './organisation.mjs'
import { exercisePhoneColumn } from './phone-column.mjs'
import { openGallery, shot } from './viewports.mjs'
import { openVisitorThread } from './visitor-refresh.mjs'
import { exerciseTreeMenuReturn } from './tree-menu-return.mjs'

const SCREENSHOTS = process.env.NESSIE_COMMUNICATION_ARTIFACTS ?? resolve(
  import.meta.dirname, '..', '..', '..', 'e2e', 'screenshots', 'agent-conversations',
)

/**
 * Long enough for two real browser submissions to overlap before either mock
 * answer returns, with the second run still in flight when the live-dot case
 * reads the list. In a DM the column is a route of its own, so that read costs
 * a navigation after the second send, which 7.5s did not cover. Still short
 * enough for the suite's four-minute budget.
 */
const ECHO_LATENCY_MS = 15_000
const CONVERSATION_TITLE = 'Pricing page copy'
/** The rail's Conversations button, as `channels:child.toolRail.conversations` words it. */
const RAIL_CONVERSATIONS_LABEL = 'Chats'

const api = async (path, token, options = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
  })
  const text = await response.text()
  return { body: text, payload: text ? JSON.parse(text) : null, status: response.status }
}

const apiOk = async (path, token, options) => {
  const result = await api(path, token, options)
  assert.ok(
    result.status >= 200 && result.status < 300,
    `${options?.method ?? 'GET'} ${path} → ${result.status}: ${result.body.slice(0, 300)}`,
  )
  return result.payload?.data
}

const goto = (page, path) => page.goto(`${ADMIN_URL}${path}`, {
  // Never `networkidle`: the admin holds an SSE stream open, so it never idles.
  waitUntil: 'domcontentloaded',
})

const rowTitles = (page) =>
  page.locator('[data-testid="agent-conversation-row"]').allInnerTexts()

/**
 * The list, once it has settled on a number.
 *
 * The column renders three `Skeleton` rows while its query is in flight, so a
 * count read the instant the panel appears is a count of nothing. This waits
 * for the expected number and only then reports what is there — a wrong number
 * still fails, with the titles in the message.
 */
const settledRows = async (page, expected, label) => {
  await page.waitForFunction(
    (count) => document.querySelectorAll('[data-testid="agent-conversation-row"]').length === count,
    expected,
    { timeout: 30_000 },
  ).catch(() => {})
  const titles = await rowTitles(page)
  assert.equal(titles.length, expected, `${label}: ${JSON.stringify(titles)}`)
  return titles
}

/** The composer of the conversation on screen, ignoring any retained layer beneath. */
const composer = (page) => page.locator('form.admin-compose:visible [contenteditable="true"]').last()

/**
 * An agent DM's own "New conversation", under its row in the sidebar. A DM has
 * no Conversations column doorway (docs/standards/reply-threads.md): its
 * sessions are the sidebar's, and pressing this opens one without leaving it.
 */
const sidebarNewConversation = (page, agentName) =>
  page.getByRole('button', { exact: true, name: `New conversation with ${agentName}` })

/**
 * The start door's own answer to one press, armed before the press: whether it
 * opened a conversation or handed back the caller's still-empty one.
 */
const nextStartAnswer = (page, agentId) => page.waitForResponse(
  (response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/agents/${agentId}/conversations`,
  { timeout: 30_000 },
).then((response) => response.json()).then((payload) => payload?.data ?? null)

/**
 * Type into the composer and send, confirming both.
 *
 * The composer is a contenteditable whose props change as the page's later
 * queries land — the placeholder alone is derived from the conversation's agent
 * — and a re-render mid-type drops what has been typed so far. On the Vite dev
 * server that race never showed; against the built bundle CI serves, it did,
 * and silently: `Enter` on an empty editor sends nothing and the suite then
 * waits for a run that was never asked for. So the text is verified before
 * Enter, and the message is verified after it.
 */
const sendMessage = async (page, text) => {
  const editor = composer(page)
  await editor.waitFor({ timeout: 60_000 })
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await editor.click()
    await editor.pressSequentially(text)
    if ((await editor.innerText()).includes(text)) break
    await editor.press('ControlOrMeta+A')
    await editor.press('Backspace')
  }
  assert.ok((await editor.innerText()).includes(text),
    `the composer would not take "${text}"`)
  await editor.press('Enter')
  await page.waitForFunction(
    (needle) => document.body.innerText.includes(needle),
    text,
    { timeout: 60_000 },
  )
}

/**
 * Open the column through this width's own doorway.
 *
 * Two different controls, one rule (`chatToolDoorway`): a rail button beside a
 * wide conversation, a header action on a phone — where pressing it navigates,
 * because the column is a real screen there. Every page starts from "no tool
 * open" (`viewports.mjs`), so a press always opens.
 */
let agentDmChannelId = null

const openConversationsColumn = async (page, viewport, agentName) => {
  const pathname = new URL(page.url()).pathname
  const inAgentDm = pathname === `/channels/${agentDmChannelId}`
    || pathname.startsWith(`/channels/${agentDmChannelId}/`)
  if (inAgentDm) {
    // Saved tool links still resolve, although the DM's visible doorway is the sidebar.
    await goto(page, `/channels/${agentDmChannelId}/tools/conversations`)
    await page.waitForURL(/\/tools\/conversations$/u)
  } else if (viewport === 'phone') {
    // The header renders a hidden measuring copy of every action beside the
    // real one — hence `:visible`. And `.last()`, not `.first()`: the room's
    // layer is retained beneath a pushed conversation, so its own still-visible
    // header sits earlier in the DOM and is covered by the top layer's title.
    const doorway = page.locator('[data-page-header-action="chat-tool-conversations"]:visible')
    await doorway.last().waitFor({ timeout: 30_000 })
    await doorway.last().click()
    await page.waitForURL(/\/tools\/conversations$/u)
  } else {
    const rail = page.locator('aside[aria-label="Agent tools"]')
    await rail.waitFor({ timeout: 30_000 })
    await rail.getByRole('button', { name: RAIL_CONVERSATIONS_LABEL }).click()
  }
  // A phone column is a pushed screen. Its width is not final until that
  // screen settles, and TabBar deliberately chooses its radio or listbox form
  // from that measured width.
  if (viewport === 'phone') await waitForStackSettled(page)
  await page.locator(`[aria-label="Conversations with ${agentName}"]`)
    .waitFor({ timeout: 30_000 })
  await page.locator('[data-testid="start-agent-conversation"]').waitFor({ timeout: 30_000 })
}

/** The conversations column, whichever width drew it. */
const conversationsPanel = (page) => page.locator('[aria-label^="Conversations with "]')

/**
 * Wait for TabBar's measured single-select shape and its actual agent controls.
 *
 * The strip mounts as radios before its ResizeObserver can decide whether a
 * narrow panel needs the listbox. Reading just one role during that hand-off
 * asserts a DOM implementation detail, not the choice a person can use. The
 * direct form must expose every expected radio; the compact form must expose
 * its labelled trigger before its options are opened below.
 */
const settledAgentStripPresentation = async (page, agents) => {
  const expectedTestIds = agents.map((agent) => `chat-tool-agent-${agent.id}`).sort()
  const state = await page.waitForFunction((expected) => {
    const visible = (element) => element.getClientRects().length > 0
    const panel = [...document.querySelectorAll('[aria-label^="Conversations with "]')]
      .filter(visible)
      .at(-1)
    if (!panel) return null

    const trigger = panel.querySelector('button.tabbar-trigger[aria-label="Agent"]')
    if (trigger && visible(trigger)) return 'collapsed'

    const radios = [...panel.querySelectorAll('[role="radio"]')]
    const radioTestIds = radios
      .map((radio) => radio.getAttribute('data-testid'))
      .filter((testId) => testId !== null)
      .sort()
    const hasEveryAgent = radioTestIds.length === expected.length
      && radioTestIds.every((testId, index) => testId === expected[index])
    return hasEveryAgent ? 'expanded' : null
  }, expectedTestIds, { polling: 'raf', timeout: 30_000 })
  return state.jsonValue()
}

/**
 * The heading of the screen actually on top.
 *
 * `h1:visible` is enough only because the header's measuring copy is
 * `visibility: hidden`; the *last* one is required because a phone retains the
 * layer being left underneath the layer arriving. The title itself lands with
 * `GET /api/v1/agents/threads/:id/conversation`, not with the navigation, so this waits
 * for it rather than reading once and calling it a verdict.
 */
const expectTopHeading = async (page, expected, message) => {
  await page.waitForFunction((needle) => {
    const nodes = [...document.querySelectorAll('h1')]
      .filter((node) => node.getClientRects().length > 0)
    return nodes.length > 0 && nodes[nodes.length - 1].textContent?.trim() === needle
  }, expected, { timeout: 30_000 }).catch(() => {})
  assert.equal(
    (await page.locator('h1:visible').last().innerText()).trim(), expected, message,
  )
}

/**
 * Send the first thing said in a conversation and read the send's own answer.
 *
 * The claim is the 201 body, not the screen: `POST /api/v1/messaging/threads/:id/messages`
 * reports `conversationTitle` on exactly the send that named a still-unnamed
 * conversation, and a client reading it must not have to guess. The listener is
 * armed before the composer is touched, because the request is in flight before
 * the sent text has finished rendering.
 */
const sendNamingMessage = async (page, threadId, text) => {
  const created = page.waitForResponse(
    (response) => response.request().method() === 'POST'
      && response.url().endsWith(`/api/v1/messaging/threads/${threadId}/messages`),
    { timeout: 90_000 },
  )
  await sendMessage(page, text)
  const response = await created
  assert.equal(response.status(), 201, `the send was accepted (${text})`)
  const payload = await response.json()
  return payload?.data?.conversationTitle ?? null
}

/**
 * Type into an agent home's message box and send: the first message of a
 * conversation that does not exist yet. Answers with the conversation it was
 * said in and the name that message gave it, both read from the thread's own
 * message route — the home opens the conversation through the start door and
 * then says the message exactly as any composer does.
 */
const sendFirstMessage = async (page, text) => {
  const created = page.waitForResponse(
    (response) => response.request().method() === 'POST'
      && /^\/api\/v1\/messaging\/threads\/[0-9a-f-]{36}\/messages$/u.test(new URL(response.url()).pathname),
    { timeout: 90_000 },
  )
  await sendMessage(page, text)
  const response = await created
  assert.equal(response.status(), 201, `the first message was accepted (${text})`)
  const threadId = new URL(response.url()).pathname.split('/')[5]
  await page.waitForURL((url) => url.pathname.endsWith(`/threads/${threadId}`), { timeout: 30_000 })
  const payload = await response.json()
  return { threadId, title: payload?.data?.conversationTitle ?? null }
}

/**
 * The agents the column is offering, through whichever control this width drew.
 *
 * `TabBar` lays the names out as a `radiogroup` when they fit and collapses to
 * one trigger plus a `listbox` when they do not — a real difference on a 390 px
 * phone, and one the case must read rather than assume either way.
 *
 * Read by accessible name, never by `innerText`: each item draws the agent's
 * avatar beside the name, and the avatar's fallback glyph is inside the text —
 * `aria-hidden`, so it is correctly absent from the name a screen reader is
 * given, and correctly present in the string the DOM holds.
 *
 * Where the panel sits at its 320 px minimum it is narrower than two agent
 * names, so what renders is the collapsed form; where it covers the screen the
 * names fit and the radiogroup is what renders. Both branches are real, so
 * this reads which one is there rather than assuming either.
 */
const expectStripAgents = async (page, agents, viewport) => {
  const panel = conversationsPanel(page)
  const presentation = await settledAgentStripPresentation(page, agents)
  const trigger = panel.locator('button.tabbar-trigger[aria-label="Agent"]')
  const collapsed = presentation === 'collapsed'
  if (collapsed) await trigger.first().click()
  // The collapsed menu is a popover at the document root, so its options are
  // not inside the panel the strip lives in.
  const scope = collapsed ? page : panel
  const role = collapsed ? 'option' : 'radio'
  assert.equal(await scope.getByRole(role).count(), agents.length,
    `the strip offers exactly the room's agents (${viewport})`)
  for (const agent of agents) {
    assert.equal(
      await scope.getByRole(role, { exact: true, name: agent.name }).count(), 1,
      `${agent.name} is on offer under its own name alone (${viewport})`,
    )
    assert.equal(
      await scope.locator(`[data-testid="chat-tool-agent-${agent.id}"]`).count(), 1,
      `and is addressable by its id (${viewport})`,
    )
  }
  if (collapsed) await page.keyboard.press('Escape')
  return collapsed
}

/** Point the column at one of the room's agents, through either control. */
const selectStripAgent = async (page, agent) => {
  const panel = conversationsPanel(page)
  const trigger = panel.locator('button.tabbar-trigger[aria-label="Agent"]')
  const collapsed = await trigger.count() > 0
  if (collapsed) {
    await trigger.first().click()
    await page.locator(`[role="option"][data-testid="chat-tool-agent-${agent.id}"]`).click()
  } else {
    // Clicked, which is what a person does. This is the path the shell's
    // sidebar separator used to swallow at the width where the strip lays its
    // names out — the panel is a full-screen layer there — so the click is the
    // assertion, not a convenience.
    await panel.getByRole('radio', { exact: true, name: agent.name }).first().click()
    await panel.getByRole('radio', { checked: true, exact: true, name: agent.name })
      .first().waitFor({ timeout: 30_000 })
    // And the same strip still roves from the keyboard: `TabBar` moves a
    // radiogroup with the arrow keys and wraps, so pressing right enough times
    // comes back to where it started. A control reachable only by pointer is
    // not reachable at all, so both paths are asserted rather than one.
    await panel.getByRole('radio', { checked: true }).first().focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(
      await panel.getByRole('radio', { checked: true, exact: true, name: agent.name }).count(),
      0,
      `an arrow key roves the strip off ${agent.name}`,
    )
    for (let step = 0; step <= 8; step += 1) {
      const landed = await panel
        .getByRole('radio', { checked: true, exact: true, name: agent.name }).count()
      if (landed === 1) break
      assert.notEqual(step, 8, `the strip would not rove back to ${agent.name}`)
      await page.keyboard.press('ArrowRight')
    }
  }
  await page.locator(`[aria-label="Conversations with ${agent.name}"]`)
    .waitFor({ timeout: 30_000 })
  // The control says which one it is, not only the panel it narrows: the
  // strip marks its `radiogroup` with `aria-checked`, and the collapsed form
  // names the selection on its own face.
  if (collapsed) {
    assert.ok(
      (await trigger.first().innerText()).includes(agent.name),
      `the collapsed strip names ${agent.name} on its trigger`,
    )
  } else {
    assert.equal(
      await panel.getByRole('radio', { checked: true, exact: true, name: agent.name }).count(),
      1,
      `the strip marks ${agent.name} as the one chosen`,
    )
  }
  return collapsed
}

/**
 * Start renaming from the header action a person can actually press: the
 * title becomes a field holding the name.
 *
 * The action is deliberately not `primary` (`rename-conversation.ts`), so a
 * narrow header sweeps it into "More" rather than dropping it — which is the
 * behaviour worth pinning: both routes reach the same field.
 */
const startRename = async (page) => {
  const direct = page.locator('[data-page-header-action="rename-conversation"]:visible')
  if (await direct.count() > 0) {
    await direct.last().click()
  } else {
    await page.getByRole('button', { name: 'More page actions' }).last().click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
  }
  const field = page.getByRole('textbox', { name: 'Rename this conversation' }).last()
  await field.waitFor({ timeout: 30_000 })
  return field
}

const main = async () => {
  process.env.DATABASE_URL ??= 'postgresql://nessie:nessie@127.0.0.1:55453/nessie'
  process.env.NESSIE_DB_URL ??= process.env.DATABASE_URL
  process.env.NESSIE_AUTH_SECRET ??= 'agent-conversations-browser-e2e-secret'
  process.env.NESSIE_MODEL_API_KEY ??= 'mock-token'
  process.env.NESSIE_MODEL_PROVIDER ??= 'openai'
  process.env.OPENAI_API_KEY ??= 'mock-token'

  await rm(SCREENSHOTS, { force: true, recursive: true })
  await mkdir(SCREENSHOTS, { recursive: true })
  await assertFreshServersAvailable()

  // The plan is read per request, so the agent's seeded name can be filled in
  // after the server is already listening — which it has to be, because its URL
  // has to exist before the worker module is imported.
  const plan = {
    conversationTitle: CONVERSATION_TITLE,
    echoLatencyMs: ECHO_LATENCY_MS,
    fallbackJob: 'Take a look at the pricing page copy.',
    targetAgentName: null,
  }
  const model = await startMockModelServer(plan)
  // `worker/src/run/agent-loop.ts` reads model configuration at import time.
  process.env.NESSIE_MODEL_BASE_URL = `${model.url}/v1`

  const { issueSessionToken } = await import('../../../api/src/auth/session.ts')
  const { ensurePersonalAssistantBootstrap } =
    await import('../../../api/src/services/personal-assistant.ts')
  const { cleanupScope, seedScope, startMockPipeline } =
    await import('../../../worker/test-harness/pipeline.ts')
  // Two subscribers beside the API's own embedded worker: one conversation
  // must be able to run while another is still running, and a single-consumer
  // queue would serialise the very thing this suite is here to disprove.
  const pipeline = await startMockPipeline({ workers: 2 })
  const fixture = await seedFixture(pipeline, seedScope, process.env.NESSIE_COMMUNICATION_ONLY === '1'
    ? async () => null : ensurePersonalAssistantBootstrap)
  agentDmChannelId = fixture.dmRoom.id
  plan.targetAgentName = fixture.agent.name
  const ownerToken = await tokenFor(issueSessionToken, fixture.owner, fixture.scope)
  const outsiderToken = await tokenFor(issueSessionToken, fixture.outsider, fixture.scope)
  const runIds = []
  // The reader starts on Classic, the default, which is what the first case
  // judges: a DM nobody has talked in draws no column or section. From the
  // assistant case on they prefer Tree, whose sidebar rows most cases read, and
  // the DM's own column is walked as Classic again by `home-column`. The
  // runner writes the account's choice through the real preferences route.
  /** Where the owner wants an agent's conversations, written as the account's own choice. */
  const setNavigationStyle = async (navigationStyle, token = ownerToken) => {
    const saved = await apiOk('/api/auth/me/preferences', token, {
      body: JSON.stringify({ navigationStyle }),
      method: 'PATCH',
    })
    assert.equal(saved.user.preferences.navigationStyle, navigationStyle)
  }

  let apiServer = null
  let adminServer = null
  let browser = null
  let gallery = null
  let outsiderContext = null
  let outsiderPage = null
  let visitorId = null
  try {
    // A conversation suite must never adopt another worktree's dev servers:
    // it would drive different source and leave this fixture unverified.
    apiServer = await startApi({ reuseExisting: false })
    // Use the chat fixture so Vite cannot replace the document during the refresh assertion.
    adminServer = await startAdmin({ reuseExisting: false, env: { NESSIE_CHAT_SURFACE_E2E_FIXTURE: '1' } })
    browser = await launchBrowser()
    gallery = await openGallery(browser, { screenshots: SCREENSHOTS, token: ownerToken })
    outsiderContext = await openViewportContext(browser, { name: 'desktop', token: outsiderToken })
    outsiderPage = (await outsiderContext.newPage()).page
    const desktop = gallery.pages.desktop
    const exerciseVisitor = async (ticketSeed, ticketThread) => {
      // Room access alone grants neither posting nor a link into the project.
      assert.equal(await pipeline.prisma.projectMember.count({
        where: { projectId: fixture.scope.projectId, userId: ticketSeed.visitor.id },
      }), 0, 'the visitor belongs to the room and team but not the project')
      const visitorToken = await tokenFor(issueSessionToken, ticketSeed.visitor, fixture.scope)
      const record = await api(`/api/v1/agents/threads/${ticketSeed.tickets[0].threadId}/conversation`, visitorToken)
      assert.equal(record.status, 404, 'a room member outside the project cannot read its ticket conversation record')
      const gate = await apiOk(`/api/v1/tasks/threads/${ticketSeed.tickets[0].threadId}/ticket-work`, visitorToken)
      assert.equal(gate?.viewerCanPost, false, 'the visitor can read the work thread but cannot steer the ticket')
      await mkdir(resolve(SCREENSHOTS, 'tickets-fold'), { recursive: true })
      const visitorContext = await openViewportContext(browser, { name: 'desktop', token: visitorToken })
      let visitorPage
      try {
        visitorPage = (await visitorContext.newPage()).page
        await openVisitorThread(visitorPage, ticketSeed.tickets[0].threadId, () => goto(visitorPage, ticketThread))
        await visitorPage.locator('[data-testid="ticket-work-event-row"]:visible').nth(2).waitFor({ timeout: 60_000 })
        const readOnly = visitorPage.locator('[data-testid="work-thread-read-only"]:visible')
        await readOnly.waitFor({ timeout: 60_000 })
        assert.equal(await readOnly.innerText(),
          'Only people who can edit this ticket’s board can write in its work thread.')
        assert.equal(await readOnly.getByRole('link').count(), 0)
        assert.equal(await visitorPage.locator('form.admin-compose:visible').count(), 0, 'and has no composer there')
        assert.equal(await visitorPage.locator('[data-testid="ticket-work-event-row"]:visible').count(), 3,
          'the wake rows are the room’s to read')
        await visitorPage.screenshot({ path: resolve(SCREENSHOTS, 'tickets-fold', 'visitor-read-only.png') })
        const root = await pipeline.prisma.message.create({ data: {
          userId: fixture.owner.id, role: 'user', content: 'Please check this release.',
          threadId: ticketSeed.tickets[0].threadId,
        } })
        await goto(visitorPage, `${ticketThread}/replies/${root.id}`)
        const panel = visitorPage.locator('aside.thread-panel:visible')
        await panel.getByText(root.content, { exact: true }).waitFor({ timeout: 60_000 })
        await panel.getByTestId('work-thread-read-only').waitFor()
        assert.equal(await visitorPage.locator('form.admin-compose:visible').count(), 0, 'replies are also read-only')
      } catch (error) {
        await saveFailureEvidence({ error, pages: { visitor: visitorPage }, screenshots: SCREENSHOTS })
        throw error
      } finally {
        await visitorContext.close().catch(() => {})
      }
    }
    if (process.env.NESSIE_VISITOR_ONLY === '1') {
      const seeded = await seedTicketThreads(pipeline.prisma, fixture)
      visitorId = seeded.visitor.id
      await exerciseVisitor(seeded, `/channels/${fixture.publicRoom.id}/threads/${seeded.tickets[0].threadId}`)
      console.log('[agent-conversations e2e] PASS: room visitor reads the ticket and replies without either composer')
      return
    }
    if (process.env.NESSIE_TREE_RETURN_ONLY === '1') {
      await setNavigationStyle('tree')
      const title = 'Tree menu return fixture'
      const conversation = await pipeline.prisma.thread.create({
        data: {
          agentId: fixture.agent.id,
          channelId: fixture.dmRoom.id,
          startedByUserId: fixture.owner.id,
          title,
          messages: { create: { content: title, role: 'user', userId: fixture.owner.id } },
        },
      })
      await exerciseTreeMenuReturn({
        composer, fixture, gallery, goto, screenshots: SCREENSHOTS, threadId: conversation.id, title,
      })
      console.log('[agent-conversations e2e] PASS: tree menu return at three widths and latest toggle')
      return
    }
    const exerciseCommunications = async () => {
      const seeded = await seedCommunicationHistory(pipeline.prisma, fixture)
      const listed = await apiOk(`/api/v1/agents/${fixture.agent.id}/communications`, ownerToken)
      assert.equal(listed.items.filter((row) => row.title === seeded.exchanges[0].title).length, 2)
      const forbiddenPath = `/api/v1/agents/${fixture.agent.id}/communications/${encodeURIComponent(seeded.exchanges[0].id)}`
      const forbidden = await api(forbiddenPath, outsiderToken)
      assert.ok([403, 404].includes(forbidden.status), 'outsider cannot read the private exchange')
      assert.ok(!forbidden.body.includes(seeded.exchanges[0].brief))
      assert.ok(!forbidden.body.includes(seeded.exchanges[0].correspondent))
      const outsiderList = await apiOk(`/api/v1/agents/${fixture.agent.id}/communications`, outsiderToken)
      assert.equal(outsiderList.items.length, 0, 'hidden correspondents and previews stay out of the list')
      await exerciseAgentCommunicationHistory({
        fixture, gallery, goto, setNavigationStyle, screenshots: SCREENSHOTS, ...seeded,
        openTreeMenu: async (page, agent) => {
          await goto(page, '/channels')
          const toggle = page.locator(`button[aria-controls="sidebar-agent-sessions-${agent.id}"]:visible`).last()
          await toggle.waitFor({ timeout: 30_000 })
          if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
        },
      })
    }
    if (process.env.NESSIE_COMMUNICATION_ONLY === '1') {
      await exerciseCommunications()
      console.log('[agent-conversations e2e] PASS: persisted communication browser and direct history')
      return
    }
    await exerciseOrganisation({
      apiOk, browser, cleanupScope, composer, expectTopHeading, goto, issueSessionToken, pipeline,
      screenshots: SCREENSHOTS, seedScope, setNavigationStyle,
    })

    // Agent X's own room with A: one agent, so the rail names it without a
    // strip. The ordinary rooms get their own cases at the end.
    const room = `/channels/${fixture.dmRoom.id}`
    const dmGeneral = `${room}/threads/${fixture.dmThread.id}`

    // Nobody has talked in the DM yet, so it has no list to show: no column
    // beside the home at 1280 px, no Conversations section on a phone, and the
    // home says to start one. Judged once the DM's own list has answered.
    for (const page of [desktop, gallery.pages.phone]) {
      const listed = page.waitForResponse((response) => {
        const url = new URL(response.url())
        return url.pathname === `/api/v1/agents/${fixture.agent.id}/conversations`
          && url.searchParams.get('channelId') === fixture.dmRoom.id
          && url.searchParams.get('limit') === '30'
      }, { timeout: 60_000 })
      await goto(page, room)
      await page.getByTestId('agent-session-home').last().waitFor({ timeout: 60_000 })
      await listed
      await page.waitForTimeout(500)
      assert.equal(await page.getByTestId('agent-conversations-column').count(), 0,
        'a DM nobody has talked in has no conversations column')
      assert.equal(await page.getByTestId('agent-conversations-tab').count(), 0,
        'nor a Conversations section')
      assert.match(await page.getByTestId('agent-session-home').last().innerText(),
        /Start a new conversation for each subject/u, 'and its home asks for the first one')
      assert.equal(await page.getByTestId('agent-session-home').getByRole('switch').count(), 0,
        'with no latest conversation to open, the home offers no switch for it')
    }
    // The home starts a conversation with a message box, not a button: the
    // one composer, in the middle of the page at 1280 px with the caret in it,
    // and under the page at the bottom edge on a phone, where nothing is
    // focused for the keyboard to cover the page.
    const desktopHome = desktop.getByTestId('agent-session-home')
    assert.equal(await desktopHome.getByRole('button', { name: 'New conversation' }).count(), 0,
      'the home has no New conversation button')
    assert.equal(await desktopHome.locator('form.admin-compose:visible').count(), 1,
      'the home’s message box stands inside it')
    await desktop.waitForFunction(
      () => document.activeElement?.getAttribute('contenteditable') === 'true', undefined, { timeout: 15_000 })
    const phoneHome = gallery.pages.phone.getByTestId('agent-session-home').last()
    assert.equal(await phoneHome.locator('form.admin-compose').count(), 0, 'a phone’s home holds no box of its own')
    assert.equal(await gallery.pages.phone.locator('form.admin-compose:visible').count(), 1,
      'its box is the surface’s, under the home')
    assert.equal(await gallery.pages.phone.evaluate(
      () => document.activeElement?.getAttribute('contenteditable') ?? null), null,
    'and a phone’s box is not focused on arrival')
    await shot(desktop, SCREENSHOTS, 'home-message-box', 'desktop')
    await shot(gallery.pages.phone, SCREENSHOTS, 'home-message-box', 'phone')

    // From here the reader prefers Tree: their DM's conversations are the rows
    // under its row in the sidebar, which the cases below read.
    await setNavigationStyle('tree')

    // The Personal Assistant's DM before anything is said in it has an empty
    // tree and a New conversation action. The assistant is system-managed, which the
    // agent entitlement refuses, so its own list must still find it here.
    const assistantListed = desktop.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === `/api/v1/agents/${fixture.assistant.agentId}/conversation-summaries`
        && url.searchParams.get('channelId') === fixture.assistant.channelId
        && url.searchParams.get('limit') === '15'
    }, { timeout: 60_000 })
    await goto(desktop, `/channels/${fixture.assistant.channelId}`)
    await desktop.getByTestId('agent-session-home').last().waitFor({ timeout: 60_000 })
    const assistantResponse = await assistantListed
    assert.equal(assistantResponse.status(), 200,
      'the assistant DM’s own list answers, empty, rather than not finding the assistant')
    assert.deepEqual((await assistantResponse.json()).data, [])
    const assistantTree = desktop.locator(`#sidebar-agent-sessions-${fixture.assistant.agentId}`)
    await assistantTree.getByText('No conversations yet', { exact: true }).waitFor()
    await assistantTree.getByRole('button', { name: /^New conversation with / }).waitFor({ timeout: 30_000 })
    assert.equal(await assistantTree.getByRole('alert').count(), 0, 'and its tree reports no failure')
    assert.equal(await assistantTree.getByTestId('agent-session-sidebar-row').count(), 0,
      'and lists nothing under it')
    await shot(desktop, SCREENSHOTS, 'assistant-empty', 'desktop')

    // ---- agent DM sidebar -------------------------------------------------
    // The visible session doorway is the sidebar. Existing direct tool links
    // continue to resolve the same list for saved URLs and old notifications.
    await gallery.capture('rail', async (page, viewport) => {
      await goto(page, dmGeneral)
      await composer(page).waitFor({ timeout: 60_000 })
      if (viewport === 'phone') {
        assert.equal(
          await page.locator('[data-page-header-action="chat-tool-conversations"]:visible').count(),
          0,
          'the phone header has no duplicate Conversations action',
        )
        assert.equal(
          await page.locator('aside[aria-label="Agent tools"]').count(), 0,
          'the rail stands down on a single-column layout',
        )
        assert.equal(
          await page.locator('[data-page-header-action="chat-tool-browser"]:visible').count(), 0,
          'an agent with no browser grant is offered no Browser doorway',
        )
      } else {
        const labels = await page.locator(
          'aside[aria-label="Agent tools"] .admin-rail-btn-label',
        ).allInnerTexts()
        assert.deepEqual(labels, [], `the agent DM has no duplicate tool rail (${viewport})`)
        // The DM's tree is open under its row, and lists the DM's own
        // conversations only: none yet, and its General thread not until
        // something has been said in it (docs/standards/reply-threads.md).
        await sidebarNewConversation(page, fixture.agent.name).waitFor({ timeout: 30_000 })
        await page.waitForLoadState('load')
        assert.equal(await page.getByTestId('agent-session-sidebar-row').count(), 0,
          `a DM with nothing said in it lists no conversations under it (${viewport})`)
      }
      await openConversationsColumn(page, viewport, fixture.agent.name)
      // Three General rows and no conversations yet: the list rule's second arm
      // is what puts a room the agent merely works in on the list, so both
      // ordinary rooms appear here beside this DM.
      const titles = await settledRows(page, 3,
        `every room the agent is bound to is listed (${viewport})`)
      assert.ok(titles.some((title) => title.includes(fixture.agent.name)),
        'this room’s own General row is named by the room')
      assert.ok(titles.some((title) => title.includes('Pricing room')),
        'and so is the private room the agent is also bound to')
      assert.ok(titles.some((title) => title.includes('Team desk')),
        'and the public room it shares with a second agent')
    })

    // ---- start-two --------------------------------------------------------
    // Two starts, two threads, two isolated jobs. While the DM holds nothing
    // its sidebar doorway leads home and opens nothing — the home is where a
    // first conversation starts — so the first is what is typed into the
    // home's message box and the second the sidebar's press, once the first is
    // listed under the DM.
    await goto(desktop, dmGeneral)
    await composer(desktop).waitFor({ timeout: 60_000 })
    const dmThreadCount = () => pipeline.prisma.thread.count({ where: { channelId: fixture.dmRoom.id } })
    const threadsBeforeHome = await dmThreadCount()
    await sidebarNewConversation(desktop, fixture.agent.name).click()
    await desktop.waitForURL((url) => url.pathname === room)
    await desktop.getByTestId('agent-session-home').last().waitFor({ timeout: 60_000 })
    assert.equal(await dmThreadCount(), threadsBeforeHome,
      'a DM with nothing in it: the sidebar’s New conversation leads home and opens no thread')
    await shot(desktop, SCREENSHOTS, 'empty-dm-leads-home', 'desktop')
    const started = []
    for (const question of [ALPHA_QUESTION, BETA_QUESTION]) {
      const before = desktop.url()
      // The home's box sends the question itself as the first message of a
      // conversation it opens; the sidebar opens an empty one to type into.
      const fromHome = started.length === 0 ? await sendFirstMessage(desktop, question) : null
      if (!fromHome) {
        await desktop.getByTestId('agent-session-sidebar-row').first().waitFor({ timeout: 30_000 })
        await sidebarNewConversation(desktop, fixture.agent.name).click()
      }
      // A *different* thread each time: matching the shape alone would accept
      // the URL the previous press already put there.
      await desktop.waitForURL((url) => url.href !== before
        && new RegExp(`${fixture.dmRoom.id}/threads/[0-9a-f-]{36}$`, 'u').test(url.pathname))
      const threadId = desktop.url().split('/threads/')[1]
      if (fromHome) {
        assert.equal(fromHome.threadId, threadId, 'the home opens the conversation its message was said in')
        assert.equal(await dmThreadCount(), threadsBeforeHome + 1, 'and opened exactly one')
      }
      assert.ok(!started.includes(threadId), 'the second press opens a second thread, not the first')
      // The reader is here to say the first thing; the caret has to be there.
      // The focus is applied on arrival rather than during the navigation, so
      // this waits for it rather than reading once and calling it a verdict.
      await desktop.waitForFunction(
        () => document.activeElement?.getAttribute('contenteditable') === 'true',
        undefined,
        { timeout: 15_000 },
      ).catch(async () => {
        const tag = await desktop.evaluate(() => document.activeElement?.tagName ?? 'none')
        assert.fail(`a newly started conversation must arrive focused; the caret was on ${tag}`)
      })
      assert.equal(
        await composer(desktop).getAttribute('data-placeholder'),
        `Message ${fixture.agent.name}`,
        'the composer names the one agent this conversation reaches',
      )
      // Nothing renames these: the first thing said in an empty conversation
      // is its name (`titleConversationFromFirstMessage`), which is what makes
      // two "New conversation" rows tellable apart without anybody typing a
      // title. Asserted three times over, because three different readers
      // depend on it — the send's own response, the header, and the list.
      const named = fromHome ? fromHome.title : await sendNamingMessage(desktop, threadId, question)
      assert.equal(named, question,
        'the send that named the conversation reports the name it chose')
      // The header takes the name from the send that gave it — no reload, no
      // waiting for the list's poll. `useSendMessage` writes the 201's
      // `conversationTitle` onto `threadKeys.conversation`, which is the key
      // `ChannelsPage` reads its title from
      // (`admin/src/facades/messages/hooks.ts`). Asserted once, on the first
      // conversation: not repeated for the second, because the settle it needs
      // would close the window the live-dot case wants a run to still be in.
      if (started.length === 0) {
        // A settle first, so this is the header having *learned* the name
        // rather than a read that happened to land in the same instant.
        await desktop.waitForTimeout(1_500)
        assert.equal(
          (await desktop.locator('h1:visible').last().innerText()).trim(),
          question,
          'the conversation header takes the name its first message just gave'
          + ' it, without a reload',
        )
      }
      started.push(threadId)
    }
    const [alphaThreadId, betaThreadId] = started


    // The same door, refusing the thread that may not be renamed.
    const generalRename = await api(`/api/v1/agents/threads/${fixture.privateThread.id}`, ownerToken, {
      body: JSON.stringify({ title: 'Not allowed' }), method: 'PATCH',
    })
    assert.equal(generalRename.status, 400, 'a room’s own thread takes the room’s name')
    assert.equal(generalRename.payload?.error?.code, 'THREAD_TITLE_FIXED',
      'the refusal names the rule rather than a generic validation failure')

    const alphaRun = await waitForRun(pipeline, {
      agentId: fixture.agent.id, threadId: alphaThreadId,
    })
    const betaRun = await waitForRun(pipeline, {
      agentId: fixture.agent.id, threadId: betaThreadId,
    })
    runIds.push(alphaRun.id, betaRun.id)

    // Both conversations are in the list by the name their first message gave
    // them, and neither wears a run dot while its run is in flight: a green
    // dot is the agent's own "its local model is online", never a
    // conversation's (`AgentConversationList`). Until 2026-11-10 this step
    // still waited for the "Running now" dot those rows lost on 2026-10-12.
    await goto(desktop, `${room}/threads/${alphaThreadId}`)
    await openConversationsColumn(desktop, 'desktop', fixture.agent.name)
    await desktop.waitForFunction((titles) => {
      const rows = [...document.querySelectorAll('[data-testid="agent-conversation-row"]')]
        .map((row) => row.textContent ?? '')
      return titles.every((title) => rows.some((row) => row.includes(title)))
    }, [ALPHA_QUESTION, BETA_QUESTION], { timeout: 30_000 })
    assert.equal(
      await desktop.locator('[data-testid="agent-conversation-row"]').filter({ hasText: 'Running now' }).count(), 0,
      'a conversation with a run in flight wears no run dot in the list',
    )

    const terminal = await pipeline.waitForTerminalRuns([alphaRun.id, betaRun.id], 90_000)
    assert.equal(terminal.get(alphaRun.id), 'completed', 'the first conversation’s run completes')
    assert.equal(terminal.get(betaRun.id), 'completed', 'the second conversation’s run completes')

    // And the name is durable, not only a cache write: a reader who arrives
    // afterwards is shown the same thing, from the server's own record.
    for (const [namedThreadId, question] of [
      [alphaThreadId, ALPHA_QUESTION], [betaThreadId, BETA_QUESTION],
    ]) {
      await goto(desktop, `${room}/threads/${namedThreadId}`)
      await expectTopHeading(desktop, question,
        'a conversation opened after its first message is named by it')
    }

    // Every message of the thread, replies included. `GET /api/v1/messaging/threads/:id/messages`
    // returns the top-level feed and summarises a reply thread as a count, and
    // where an answer lands depends on the room: under the opening message in a
    // shared room, in the main chat of a one-on-one one
    // (docs/standards/reply-threads.md → "One-on-one rooms"). Isolation is a
    // claim about the thread, so the read has to be the thread.
    const feedOf = async (threadId) => {
      const messages = await pipeline.prisma.message.findMany({
        orderBy: { createdAt: 'asc' }, select: { content: true }, where: { threadId },
      })
      return messages.map((message) => message.content).join('\n')
    }
    const alphaFeed = await feedOf(alphaThreadId)
    const betaFeed = await feedOf(betaThreadId)
    assert.ok(alphaFeed.includes(`Echo: ${ALPHA_QUESTION}`), 'the first conversation got its own reply')
    assert.ok(betaFeed.includes(`Echo: ${BETA_QUESTION}`), 'the second conversation got its own reply')
    assert.equal(alphaFeed.includes(BETA_QUESTION), false,
      'the first conversation holds nothing the second was told')
    assert.equal(betaFeed.includes(ALPHA_QUESTION), false,
      'the second conversation holds nothing the first was told')

    // Both rooms are readable. A deep link naming the wrong room must not
    // fetch the other room's messages or acknowledge them in the background.
    const wrongRoomReads = []
    const observeThread = (request) => {
      const path = new URL(request.url()).pathname
      if (['messages', 'read'].some(part => path === `/api/v1/messaging/threads/${alphaThreadId}/${part}`)) {
        wrongRoomReads.push(path)
      }
    }
    desktop.on('request', observeThread)
    try {
      await goto(desktop, `/channels/${fixture.privateRoom.id}/threads/${alphaThreadId}`)
      await desktop.getByText('Conversation unavailable', { exact: true }).last().waitFor({ timeout: 60_000 })
      assert.equal(await composer(desktop).count(), 0)
      assert.deepEqual(wrongRoomReads, [])
    } finally {
      desktop.off('request', observeThread)
    }

    await exerciseTreeMenuReturn({
      composer, fixture, gallery, goto, screenshots: SCREENSHOTS, threadId: betaThreadId, title: BETA_QUESTION,
    })

    await gallery.capture('start-two', async (page, viewport) => {
      await goto(page, `${room}/threads/${betaThreadId}`)
      await page.waitForFunction((needle) => document.body.innerText.includes(needle),
        BETA_QUESTION, { timeout: 60_000 })
      if (viewport !== 'phone') {
        // Only a layout that shows both at once can mark the one on screen,
        // and in a DM that list is the sidebar. On a phone the list *is* the
        // screen, so marking Beta there would be a lie.
        const open = page.locator('[data-testid="agent-session-sidebar-row"][aria-current="page"]')
        await open.waitFor({ timeout: 30_000 })
        assert.ok((await open.innerText()).includes(BETA_QUESTION),
          `the conversation on screen is the marked row (${viewport})`)
      }
      await openConversationsColumn(page, viewport, fixture.agent.name)
      const titles = await settledRows(page, 5,
        `two conversations and three General rows (${viewport})`)
      assert.ok(titles.some((title) => title.includes(ALPHA_QUESTION)),
        `the first is listed under the name its first message gave it (${viewport})`)
      assert.ok(titles.some((title) => title.includes(BETA_QUESTION)), 'and so is the second')
    })

    // ---- one-empty-at-a-time ----------------------------------------------
    // The button is not a thread factory. While a conversation opened here has
    // still had nothing said in it, pressing it again hands that one back
    // instead of stacking a second row that reads "No messages yet". The rule
    // is the server's (`startAgentConversation` → `reused`), so this is the
    // whole path, at both doorways: press, press again, read the start door's
    // own answer, and count what exists afterwards.
    const emptyConversations = (channelId) => pipeline.prisma.thread.findMany({
      select: { id: true },
      where: { agentId: fixture.agent.id, channelId, messages: { none: {} } },
    })

    // A DM's doorway is its sidebar row's "New conversation".
    await goto(desktop, dmGeneral)
    await composer(desktop).waitFor({ timeout: 60_000 })
    const beforeEmpty = desktop.url()
    await sidebarNewConversation(desktop, fixture.agent.name).click()
    await desktop.waitForURL((url) => url.href !== beforeEmpty
      && new RegExp(`${fixture.dmRoom.id}/threads/[0-9a-f-]{36}$`, 'u').test(url.pathname))
    const standingIn = desktop.url()
    const dmAgain = nextStartAnswer(desktop, fixture.agent.id)
    await sidebarNewConversation(desktop, fixture.agent.name).click()
    const dmAnswer = await dmAgain
    assert.equal(dmAnswer?.reused, true, 'the second press is handed the empty conversation back')
    assert.equal(dmAnswer?.conversation?.id, standingIn.split('/threads/')[1],
      'and it is the one already on screen')
    assert.equal(desktop.url(), standingIn,
      'the second press stays in the conversation that is already empty')
    const dmEmpty = await emptyConversations(fixture.dmRoom.id)
    assert.equal(dmEmpty.length, 1, 'and leaves exactly one empty conversation in the DM, not two')

    // A shared room's doorway is still the column, which also says why nothing
    // opened: the row it handed back blinks and a notice explains.
    await goto(desktop, `/channels/${fixture.privateRoom.id}`)
    await composer(desktop).waitFor({ timeout: 60_000 })
    await openConversationsColumn(desktop, 'desktop', fixture.agent.name)
    const beforeRoomEmpty = desktop.url()
    await desktop.locator('[data-testid="start-agent-conversation"]').click()
    await desktop.waitForURL((url) => url.href !== beforeRoomEmpty
      && new RegExp(`${fixture.privateRoom.id}/threads/[0-9a-f-]{36}$`, 'u').test(url.pathname))
    const standingInRoom = desktop.url()
    const roomAgain = nextStartAnswer(desktop, fixture.agent.id)
    await desktop.locator('[data-testid="start-agent-conversation"]').click()
    assert.equal((await roomAgain)?.reused, true, 'the column’s second press is handed it back too')
    await desktop.locator('[data-testid="empty-conversation-nudge"]').waitFor({ timeout: 30_000 })
    assert.equal(desktop.url(), standingInRoom,
      'the second press stays in the conversation that is already empty')
    // The blink first: it stands for as long as the notice does, and the
    // database read below is not worth spending that window on. The empty
    // conversation is listed to the reader standing in it once its own record
    // has been read (`standing-conversation.ts`), which can land a moment after
    // the answer that raised the notice, so the row is waited for inside the
    // notice's window rather than counted the instant the notice shows.
    const blinking = desktop.locator(
      '[data-testid="agent-conversation-row"].admin-attention-pulse',
    )
    await blinking.first().waitFor({ timeout: 5_000 })
    assert.equal(await blinking.count(), 1, 'the conversation it handed back is the row that blinks')
    await shot(desktop, SCREENSHOTS, 'empty-nudge', 'desktop')
    const roomEmpty = await emptyConversations(fixture.privateRoom.id)
    assert.equal(roomEmpty.length, 1, 'and leaves exactly one empty conversation in the room, not two')
    // The cases below count rows. An empty conversation nobody will ever say
    // anything in is not one of them, so these go rather than silently shifting
    // every count after them.
    await pipeline.prisma.thread.deleteMany({
      where: { id: { in: [...dmEmpty, ...roomEmpty].map((thread) => thread.id) } },
    })

    // ---- rename -----------------------------------------------------------
    // The doorway, not the endpoint. `PATCH /api/v1/agents/threads/:id` has always taken
    // a rename and `useRenameThread` has always been wired to it; until the
    // header action existed there was nothing a person could press that reached
    // either, which is exactly what Rule zero calls unfinished. So the case
    // presses the control, at every width — on a phone that means through
    // "More", because the action is deliberately not primary.
    await gallery.capture('rename', async (page, viewport) => {
      await goto(page, `${room}/threads/${alphaThreadId}`)
      await expectTopHeading(page, ALPHA_QUESTION, `the header shows the current name (${viewport})`)
      const field = await startRename(page)
      assert.equal(await field.inputValue(), ALPHA_QUESTION,
        `the title becomes a field holding the name being changed (${viewport})`)
      assert.equal(await field.getAttribute('maxlength'), '80',
        'and holds the server’s own bound rather than letting a refusal be typed')
      assert.equal(await page.getByRole('button', { name: /^Save/ }).count(), 0, 'there is no Save to press')
    })
    // Escape keeps the name on the desktop copy; the rename itself is done once, there.
    const leftAlone = desktop.getByRole('textbox', { name: 'Rename this conversation' }).last()
    await leftAlone.press('Escape')
    await expectTopHeading(desktop, ALPHA_QUESTION, 'Escape keeps the name it had')
    const renameField = await startRename(desktop)
    await renameField.press('ControlOrMeta+A')
    await renameField.pressSequentially(RENAMED_TITLE)
    // Enter is the save.
    await renameField.press('Enter')
    await renameField.waitFor({ state: 'detached', timeout: 30_000 })
    await expectTopHeading(desktop, RENAMED_TITLE, 'the header takes the new name')
    await openConversationsColumn(desktop, 'desktop', fixture.agent.name)
    await desktop.waitForFunction((needle) => [...document.querySelectorAll(
      '[data-testid="agent-conversation-row"]',
    )].some((row) => row.textContent?.includes(needle)), RENAMED_TITLE, { timeout: 30_000 })
    await desktop.screenshot({ path: resolve(SCREENSHOTS, 'rename', 'desktop-renamed.png') })
    const renamed = await apiOk(`/api/v1/agents/threads/${alphaThreadId}/conversation`, ownerToken)
    assert.equal(renamed.title, RENAMED_TITLE, 'and so does the record behind it')
    // The rule is the server's, not the header's: a reader who cannot see the
    // conversation cannot rename it either, however the request is made.
    const outsiderRename = await api(`/api/v1/agents/threads/${alphaThreadId}`, outsiderToken, {
      body: JSON.stringify({ title: 'Not yours' }), method: 'PATCH',
    })
    assert.ok([403, 404].includes(outsiderRename.status),
      `a reader outside the room may not rename it: ${outsiderRename.status}`)
    assert.equal(outsiderRename.body.includes(RENAMED_TITLE), false,
      'and the refusal leaks no title')

    // ---- isolation --------------------------------------------------------
    // The honest proof is on the inference side: not "the feeds differ", which
    // a UI filter could fake, but "no request that carried one question ever
    // carried the other".
    const requests = model.requests()
    const carrying = (needle) => requests.filter((request) =>
      request.messages.some((message) => message.content.includes(needle)))
    const alphaRequests = carrying(ALPHA_QUESTION)
    const betaRequests = carrying(BETA_QUESTION)
    assert.ok(alphaRequests.length > 0, 'the first conversation reached the model at all')
    assert.ok(betaRequests.length > 0, 'the second conversation reached the model at all')
    for (const request of alphaRequests) {
      assert.equal(
        request.messages.some((message) => message.content.includes(BETA_QUESTION)), false,
        'a request carrying the first question also carried the second — the contexts are shared',
      )
    }
    for (const request of betaRequests) {
      assert.equal(
        request.messages.some((message) => message.content.includes(ALPHA_QUESTION)), false,
        'a request carrying the second question also carried the first — the contexts are shared',
      )
    }

    // Concurrency, from the rows the runs themselves wrote: two runs for one
    // agent whose lifetimes overlap. This is the invariant the old one-thread
    // world could not satisfy at all.
    const [alphaRow, betaRow] = await Promise.all([
      pipeline.prisma.run.findUniqueOrThrow({
        where: { id: alphaRun.id }, select: { finishedAt: true, startedAt: true },
      }),
      pipeline.prisma.run.findUniqueOrThrow({
        where: { id: betaRun.id }, select: { finishedAt: true, startedAt: true },
      }),
    ])
    assert.ok(alphaRow.startedAt && betaRow.startedAt, 'both runs recorded a start')
    const overlaps = alphaRow.startedAt <= (betaRow.finishedAt ?? new Date(8.64e15))
      && betaRow.startedAt <= (alphaRow.finishedAt ?? new Date(8.64e15))
    assert.ok(overlaps,
      'two conversations with one agent ran at the same time'
      + ` (alpha ${alphaRow.startedAt?.toISOString()}–${alphaRow.finishedAt?.toISOString()},`
      + ` beta ${betaRow.startedAt?.toISOString()}–${betaRow.finishedAt?.toISOString()})`)

    // The feed of the screen on top, and nothing else: the sidebar, the DM's
    // own column and — on a phone — the Channels list and the DM home retained
    // beneath a pushed conversation all name every conversation with this agent
    // by its first message (asserted above).
    const topFeedIncludes = (needle) => {
      const current = document.querySelector(
        '[data-phone-navigation-layer="current"] [data-testid="channel-content-scroll"]',
      )
      const feeds = document.querySelectorAll('[data-testid="channel-content-scroll"]')
      return ((current ?? feeds[feeds.length - 1])?.textContent ?? '').includes(needle)
    }
    await gallery.capture('isolation', async (page, viewport) => {
      await goto(page, `${room}/threads/${alphaThreadId}`)
      await page.waitForFunction(topFeedIncludes, ALPHA_QUESTION, { timeout: 60_000 })
      assert.equal(await page.evaluate(topFeedIncludes, BETA_QUESTION), false,
        `the other conversation's turns are absent from this feed (${viewport})`)
    })

    // ---- visibility -------------------------------------------------------
    // The same agent, two readers, two lists. B can see X at all only because
    // X is bound to the public room, and what B gets is that room and nothing
    // else: a conversation's audience is its own room's.
    const outsiderList = await apiOk(
      `/api/v1/agents/${fixture.agent.id}/conversations`, outsiderToken,
    )
    assert.equal(outsiderList.length, 1,
      `B sees only the room B is in: ${JSON.stringify(outsiderList.map((row) => row.title))}`)
    assert.equal(outsiderList[0]?.isGeneral, true, 'and sees it as the room’s own thread')
    assert.equal(outsiderList[0]?.channel.id, fixture.publicRoom.id, 'the public room')
    // An agent B may not see at all is not confirmed to exist. A's Personal
    // Assistant is that agent: system-managed, and bound only to A's own DM.
    const outsiderAssistant = await api(
      `/api/v1/agents/${fixture.assistant.agentId}/conversations`, outsiderToken,
    )
    assert.equal(outsiderAssistant.status, 404,
      'another person’s assistant is not confirmed to exist')
    assert.equal(outsiderAssistant.payload?.error?.code, 'AGENT_NOT_FOUND',
      'the refusal is the ordinary not-found, not a forbidden')
    for (const threadId of [alphaThreadId, betaThreadId]) {
      const read = await api(`/api/v1/agents/threads/${threadId}/conversation`, outsiderToken)
      assert.equal(read.status, 404, 'a conversation in a private room reads as absent')
      assert.equal(read.payload?.error?.code, 'THREAD_NOT_FOUND', 'in the same words as every thread read')
      assert.equal(read.body.includes(RENAMED_TITLE) || read.body.includes(BETA_QUESTION), false,
        'the refusal leaks no title')
    }
    // A person-started conversation previews its newest message, which is the
    // control for the delegated path the card case reads.
    const started2 = await apiOk(`/api/v1/agents/threads/${alphaThreadId}/conversation`, ownerToken)
    assert.equal(started2.lastMessagePreview, `Echo: ${ALPHA_QUESTION}`,
      'a person-started conversation previews its newest message')
    assert.equal(started2.lastRunOutcome, 'completed', 'and carries how its last run ended')
    assert.equal(started2.activeRun, null, 'with nothing still in flight')

    const ownerConversations = await apiOk(
      `/api/v1/agents/${fixture.agent.id}/conversations`, ownerToken,
    )
    assert.equal(ownerConversations.length, 5,
      'the member sees both conversations and all three rooms the agent works in')
    assert.equal(
      ownerConversations.filter((record) => record.isGeneral).length, 3,
      'the three General rows arrive through the binding arm of the list rule',
    )
    for (const threadId of [alphaThreadId, betaThreadId]) {
      const record = await apiOk(`/api/v1/agents/threads/${threadId}/conversation`, ownerToken)
      assert.equal(record.id, threadId, 'the member reads the record behind the card')
      assert.equal(record.agentId, fixture.agent.id, 'the record names the agent it is with')
    }
    await gallery.capture('visibility', async (page, viewport) => {
      await goto(page, `${room}/threads/${alphaThreadId}`)
      // The feed and the header resolve independently. A title in the sidebar
      // cannot stand in for the conversation's own heading.
      await page.getByTestId('channel-content-scroll').last().getByText(ALPHA_QUESTION).first()
        .waitFor({ timeout: 60_000 })
      await expectTopHeading(page, RENAMED_TITLE, `the member can read it (${viewport})`)
    })
    await goto(outsiderPage, `${room}/threads/${alphaThreadId}`)
    await outsiderPage.waitForTimeout(2_500)
    const outsiderBody = await outsiderPage.locator('body').innerText()
    assert.equal(outsiderBody.includes(ALPHA_QUESTION), false,
      'a non-member’s browser is shown none of the conversation')
    assert.equal(outsiderBody.includes(RENAMED_TITLE), false,
      'a non-member’s browser is not even shown its title')
    await outsiderPage.screenshot({ path: resolve(SCREENSHOTS, 'visibility', 'outsider.png') })

    // ---- card -------------------------------------------------------------
    const card = await exerciseConversationCard({
      api,
      apiOk,
      fixture,
      gallery,
      goto,
      model,
      outsiderPage,
      outsiderToken,
      ownerToken,
      pipeline,
      runIds,
      screenshots: SCREENSHOTS,
      sendMessage,
      title: CONVERSATION_TITLE,
    })

    // ---- message-ref ------------------------------------------------------
    await exerciseMessageRef({ fixture, gallery, goto, pipeline })

    // ---- phone ------------------------------------------------------------
    await exercisePhoneColumn({
      fixture,
      goto,
      page: gallery.pages.phone,
      screenshots: SCREENSHOTS,
    })

    // ---- agent-page -------------------------------------------------------
    await gallery.capture('agent-page', async (page, viewport) => {
      await goto(page, `/admin/agents/${fixture.agent.id}?tab=activity`)
      await page.locator('[data-testid="agent-conversation-row"]').first().waitFor({ timeout: 60_000 })
      const titles = await settledRows(page, 6,
        `the agent's page lists every conversation the reader may see (${viewport})`)
      assert.ok(titles.some((title) => title.includes(RENAMED_TITLE)),
        `the agent's own page lists the same conversations (${viewport})`)
      assert.ok(titles.some((title) => title.includes(BETA_QUESTION)), 'both of them')
      const assistantStarted = titles.find((title) => title.includes(card.title))
      assert.ok(assistantStarted, 'including the one the assistant started')
      // The row and the card agree, because they read the same record: the
      // preview is the newest message *this viewer* may read, and the person
      // who asked for the work may read the answer to it.
      assert.ok(assistantStarted.includes(card.preview),
        `the row previews the target's reply (${viewport}): ${JSON.stringify(assistantStarted)}`)
    })

    // ---- room-rail --------------------------------------------------------
    // A room the agent merely works in, and its own way in.
    //
    // This case used to pin the opposite: an ordinary channel had no rail, no
    // header doorway and no "New conversation", because `resolveChatToolAgents`
    // did not exist and the rail insisted on the single subject only a DM has.
    // The rail's agents are now a set, so the room the API has always listed
    // (asserted in `rail`) is reachable from inside itself.
    await gallery.capture('room-rail', async (page, viewport) => {
      await goto(page, `/channels/${fixture.privateRoom.id}`)
      await composer(page).waitFor({ timeout: 60_000 })
      if (viewport !== 'phone') {
        // The rail here is derived from the room's *bindings*, so it lands with
        // `GET /api/v1/agents` rather than with the channel: a rendered composer
        // does not mean the rail has been decided. Reading it without this wait
        // passed on the dev server and failed against the built bundle.
        const labels = page.locator('aside[aria-label="Agent tools"] .admin-rail-btn-label')
        await labels.first().waitFor({ timeout: 30_000 })
        assert.deepEqual(await labels.allInnerTexts(), [RAIL_CONVERSATIONS_LABEL],
          `an ordinary room offers the tools its one bound agent has (${viewport})`)
      }
      // Presses this width's own doorway and waits for the panel, the list and
      // the start button — on a phone that press navigates, so the assertion
      // that `/channels/:id/tools/conversations` renders the list is the URL
      // wait inside it.
      await openConversationsColumn(page, viewport, fixture.agent.name)
      assert.equal(
        await conversationsPanel(page).getByRole('radiogroup').count(), 0,
        'a room with one bound agent needs no strip to say whose list this is',
      )
      const titles = await settledRows(page, 6,
        `the room's own doorway opens the agent's whole list (${viewport})`)
      assert.ok(titles.some((title) => title.includes('Pricing room')),
        'including this room’s own General row')
    })

    // ---- room-strip -------------------------------------------------------
    // Two agents in one room: the column is about one of them at a time, and
    // the strip is how a person says which.
    const publicRoom = `/channels/${fixture.publicRoom.id}`
    await gallery.capture('room-strip', async (page, viewport) => {
      await goto(page, publicRoom)
      await composer(page).waitFor({ timeout: 60_000 })
      // It opens on the first-bound agent, so the strip is a real change of
      // subject rather than a confirmation of one.
      await openConversationsColumn(page, viewport, fixture.agent.name)
      await expectStripAgents(page, [fixture.agent, fixture.secondAgent], viewport)
      // Nothing of the shell is painted over this panel. Where it opens as a
      // full-screen layer — the tablet band, `split` shell but layered panel —
      // the shell's sidebar resize separator stands down entirely
      // (`useFullScreenSidePanelOpen`), because it resizes a column the reader
      // can no longer see and, left up, it is a full-height rule down the
      // middle of the panel that takes the pointer events of everything under
      // its line: the strip's second agent and part of "New conversation".
      const handleOverPanel = await page.evaluate(() => {
        const panel = document.querySelector('[aria-label^="Conversations with "]')
        if (!panel) return null
        const panelBox = panel.getBoundingClientRect()
        const handle = document.querySelector('[aria-label="Resize sidebar"]')
        const handleBox = handle?.getBoundingClientRect() ?? null
        return {
          handle: handleBox
            ? { left: Math.round(handleBox.left), right: Math.round(handleBox.right) }
            : null,
          over: handleBox !== null
            && handleBox.left < panelBox.right && handleBox.right > panelBox.left
            && handleBox.top < panelBox.bottom && handleBox.bottom > panelBox.top,
          panel: { left: Math.round(panelBox.left), right: Math.round(panelBox.right) },
        }
      })
      assert.equal(handleOverPanel?.over, false,
        `no shell separator is drawn over the conversations panel (${viewport}):`
        + ` ${JSON.stringify(handleOverPanel)}`)
      // The click path, which is the one a person uses. It was the pointer
      // interception above that made this impossible; `selectStripAgent`
      // clicks, and roves the same strip from the keyboard afterwards.
      await selectStripAgent(page, fixture.secondAgent)
      // The panel's accessible name follows the selection, which is the whole
      // claim: everything below the strip is about the agent it names.
      assert.equal(
        await page.locator(
          `[aria-label="Conversations with ${fixture.agent.name}"]`,
        ).count(), 0,
        `the column stops being about the other agent (${viewport})`,
      )
      await page.locator('[data-testid="start-agent-conversation"]').waitFor({ timeout: 30_000 })
      // The strip's own mark is a pill that *slides*, so a shot taken the
      // instant it is clicked catches it between the two names. The DOM is
      // already correct by then (asserted above); this is for the photograph.
      await page.waitForTimeout(400)
    })

    // Starting one goes to the *selected* agent, not to the room's first.
    const beforeStart = desktop.url()
    await desktop.locator('[data-testid="start-agent-conversation"]').click()
    await desktop.waitForURL((url) => url.href !== beforeStart
      && new RegExp(`${fixture.publicRoom.id}/threads/[0-9a-f-]{36}$`, 'u').test(url.pathname))
    const stripThreadId = desktop.url().split('/threads/')[1]
    const stripThread = await pipeline.prisma.thread.findUniqueOrThrow({
      where: { id: stripThreadId }, select: { agentId: true, channelId: true },
    })
    assert.equal(stripThread.agentId, fixture.secondAgent.id,
      'the new conversation is with the agent the strip named, not the room’s first')
    assert.equal(stripThread.channelId, fixture.publicRoom.id, 'and lives in the room it started from')

    // The choice survives a reload: it is stored per room
    // (`nessie.chatToolAgent.<channelId>`), and the gallery clears only the
    // open-tool key, so reopening the column here reads the stored selection.
    await goto(desktop, publicRoom)
    await composer(desktop).waitFor({ timeout: 60_000 })
    await openConversationsColumn(desktop, 'desktop', fixture.secondAgent.name)

    // A message in a conversation engages that thread's agent structurally —
    // no mention, no judgement — even in a room several agents share.
    await goto(desktop, `${publicRoom}/threads/${stripThreadId}`)
    const STRIP_QUESTION = 'Gamma question three'
    const stripNamed = await sendNamingMessage(desktop, stripThreadId, STRIP_QUESTION)
    assert.equal(stripNamed, STRIP_QUESTION, 'the first message names this one too')
    const stripRun = await waitForRun(pipeline, {
      agentId: fixture.secondAgent.id, threadId: stripThreadId,
    })
    runIds.push(stripRun.id)
    const stripTerminal = await pipeline.waitForTerminalRuns([stripRun.id], 90_000)
    assert.equal(stripTerminal.get(stripRun.id), 'completed',
      'the second agent answered in a room it shares')
    await desktop.waitForFunction((needle) => document.body.innerText.includes(needle),
      `Echo: ${STRIP_QUESTION}`, { timeout: 60_000 })
    const stripReplies = await pipeline.prisma.message.findMany({
      select: { agentId: true, content: true, role: true },
      where: { threadId: stripThreadId, role: 'assistant' },
    })
    assert.ok(stripReplies.length > 0, 'the conversation holds an answer')
    for (const reply of stripReplies) {
      assert.equal(reply.agentId, fixture.secondAgent.id,
        'and only the conversation’s own agent wrote in it — the other bound agent stayed out')
    }
    await desktop.screenshot({ path: resolve(SCREENSHOTS, 'room-strip', 'desktop-answered.png') })

    // Visibility is the room's, not the starter's: B never touched this
    // conversation and is not its starter, and B is in the room.
    const outsiderStrip = await apiOk(
      `/api/v1/agents/${fixture.secondAgent.id}/conversations`, outsiderToken,
    )
    const outsiderStripRow = outsiderStrip.find((record) => record.id === stripThreadId)
    assert.ok(outsiderStripRow,
      `a member of the room reads a conversation somebody else started: ${
        JSON.stringify(outsiderStrip.map((row) => row.title))}`)
    assert.equal(outsiderStripRow.title, STRIP_QUESTION, 'under the name its first message gave it')
    assert.equal(outsiderStripRow.startedByUserId, fixture.owner.id, 'and says who opened it')

    // ---- tickets-fold -----------------------------------------------------
    // A ticket's work threads are the agent's conversations too, and twenty of
    // them would bury the ones people started: they fold under Tickets on the
    // agent's list, closed until asked for or until one is on screen
    // (docs/standards/ticket-work.md → "The work thread"). Seeded now, not with
    // the fixture, so every count asserted above is the one it always was.
    const ticketSeed = await seedTicketThreads(pipeline.prisma, fixture)
    visitorId = ticketSeed.visitor.id
    const ticketTitles = ticketSeed.tickets.map((ticket) => ticket.title)
    await gallery.capture('tickets-fold', async (page, viewport) => {
      await goto(page, dmGeneral)
      await composer(page).waitFor({ timeout: 60_000 })
      await openConversationsColumn(page, viewport, fixture.agent.name)
      const fold = conversationsPanel(page).last().getByTestId('agent-conversation-tickets')
      const toggle = fold.getByRole('button', { name: /Tickets/ })
      await toggle.waitFor({ timeout: 30_000 })
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', `the fold arrives closed (${viewport})`)
      assert.match((await toggle.innerText()).replace(/\s+/g, ' '), /Tickets 2/i, `it counts its tickets (${viewport})`)
      const listed = await rowTitles(page)
      for (const title of ticketTitles) {
        assert.ok(!listed.some((row) => row.includes(title)),
          `${title} is folded, not listed among the conversations (${viewport})`)
      }
      await toggle.click()
      await page.waitForFunction((count) => document.querySelectorAll(
        '[data-testid="agent-conversation-tickets"] [data-testid="agent-conversation-row"]',
      ).length === count, ticketTitles.length, { timeout: 30_000 })
      const folded = await fold.locator('[data-testid="agent-conversation-row"]').allInnerTexts()
      for (const title of ticketTitles) {
        assert.ok(folded.some((row) => row.includes(title)), `${title} opens under Tickets (${viewport}): ${folded}`)
      }
    })

    // A board editor's work thread: its wake rows, and the composer.
    const ticketThread = `/channels/${fixture.publicRoom.id}/threads/${ticketSeed.tickets[0].threadId}`
    await goto(desktop, ticketThread)
    await composer(desktop).waitFor({ timeout: 60_000 })
    const wakeRows = desktop.locator('[data-testid="ticket-work-event-row"]:visible')
    await wakeRows.first().waitFor({ timeout: 30_000 })
    const wakeTexts = (await wakeRows.allInnerTexts()).map((text) => text.replace(/\s+/g, ' '))
    assert.equal(wakeTexts.length, 3, `the thread shows its two wake rows and a cancelled reminder: ${wakeTexts}`)
    // The row's label is `triggers:ticket.workUi.eventKind`'s, in either English.
    assert.match(wakeTexts[0], /^Work resumed: work started — .+ moved the ticket into a start-work column/)
    assert.match(wakeTexts[1], /^Work resumed: .+ commented/)
    // T3: who cancelled the agent's reminder, so its quiet is never unexplained.
    assert.match(wakeTexts[2], /^Reminder cancell?ed: .+ cancell?ed the agent's reminder/)
    assert.equal(await desktop.locator('[data-testid="work-thread-read-only"]').count(), 0,
      'a board editor writes in the work thread')
    await desktop.screenshot({ path: resolve(SCREENSHOTS, 'tickets-fold', 'desktop-thread.png') })

    // ---- documents-fold ---------------------------------------------------
    // A document trigger's review threads fold under Documents, as ticket work
    // threads fold under Tickets. Seeded last, so every count above stands.
    const { ensureDocumentReviewThread } = await import('../../../worker/src/control/document-trigger-run.ts')
    const { writeTicketWorkThreadRow } = await import('../../../worker/src/control/ticket-work-run.ts')
    await exerciseDocumentsFold({
      conversationsPanel,
      desktop,
      fixture,
      gallery,
      goto,
      openConversationsColumn,
      room: dmGeneral,
      rowTitles,
      screenshots: SCREENSHOTS,
      seeded: await seedDocumentReviewThread(pipeline.prisma, fixture, {
        ensureDocumentReviewThread, writeTicketWorkThreadRow,
      }),
      waitForComposer: (page) => composer(page).waitFor({ timeout: 60_000 }),
    })

    // ---- home-column ------------------------------------------------------
    // The DM's own list, Classic's: a column at 1280 px, the home's first tab
    // below it, searched and paged on the server. Last, because it seeds a
    // history longer than a page and every count above would move.
    await setNavigationStyle('classic')
    await exerciseHomeColumn({
      fixture,
      gallery,
      goto,
      prisma: pipeline.prisma,
      screenshots: SCREENSHOTS,
    })

    // ---- the same history, as Tree -----------------------------------------
    // Tree draws neither the column nor the section: the sidebar lists the
    // conversations, opening on the recent ones (three to fifteen) with the
    // archive behind Load more, which shows ten more in place.
    await setNavigationStyle('tree')
    await goto(desktop, `/channels/${fixture.dmRoom.id}`)
    await desktop.getByTestId('agent-session-home').last().waitFor({ timeout: 60_000 })
    assert.equal(await desktop.getByTestId('agent-conversations-column').count(), 0,
      'Tree: the DM has no conversations column')
    assert.equal(await desktop.getByTestId('agent-conversations-tab').count(), 0,
      'and no Conversations section')
    await desktop.getByTestId('agent-conversation-load-more').waitFor({ timeout: 30_000 })
    const treeRows = await desktop.getByTestId('agent-session-sidebar-row').count()
    assert.ok(treeRows >= 3 && treeRows <= 15, `the tree opens with three to fifteen rows, not ${treeRows}`)
    await desktop.getByTestId('agent-conversation-load-more').click()
    await desktop.waitForFunction(
      (count) => document.querySelectorAll('[data-testid="agent-session-sidebar-row"]').length > count,
      treeRows,
      { timeout: 30_000 },
    )
    await shot(desktop, SCREENSHOTS, 'tree-load-more', 'desktop')

    // ---- conversation-start -----------------------------------------------
    // The model's short title, an empty conversation leaving the list, and
    // the home's "Start with the latest conversation". Last: it opens
    // conversations in the DM, and the archive above is older than all of them.
    await exerciseConversationStart({
      api,
      composer,
      expectTopHeading,
      fixture,
      gallery,
      goto,
      ownerToken,
      plan,
      prisma: pipeline.prisma,
      screenshots: SCREENSHOTS,
      sendFirstMessage,
      sidebarNewConversation,
    })

    await exerciseCommunications()

    await exerciseVisitor(ticketSeed, ticketThread)

    console.log(
      '[agent-conversations e2e] PASS: rail → two isolated conversations, named by their'
      + ' first message → one empty conversation at a time → rename → concurrent runs'
      + ' → scoped visibility → live card → phone column → agent page'
      + ' → an ordinary room’s own doorway → the agent strip → the Tickets fold and the work'
      + ' thread’s posting rule → the Documents fold → the DM’s own column and first tab (Classic)'
      + ' → the same history as Tree, with Load more'
      + ' → a short title, an empty conversation leaving, and starting with the latest'
      + ' → Ongoing and Show more, moving updates (pending, retried, refused), the trigger'
      + ' target and editor, a project conversation’s Tickets, a member’s Triggers tab',
    )
  } catch (error) {
    await saveFailureEvidence({
      error,
      model,
      pages: { ...(gallery?.pages ?? {}), outsider: outsiderPage },
      screenshots: SCREENSHOTS,
    })
    throw error
  } finally {
    if (outsiderContext) await outsiderContext.close().catch(() => {})
    if (gallery) await gallery.close()
    if (browser) await browser.close().catch(() => {})
    if (adminServer) await stopProcess(adminServer)
    if (apiServer) await stopProcess(apiServer)
    await cleanupScope(pipeline.prisma, pipeline.pool, fixture.scope, runIds).catch(() => {})
    await pipeline.prisma.user.deleteMany({
      where: { id: { in: [fixture.outsider.id, ...(visitorId ? [visitorId] : [])] } },
    }).catch(() => {})
    await pipeline.stop().catch(() => {})
    await model.close().catch(() => {})
  }
}

await main()
