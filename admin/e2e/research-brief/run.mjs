import assert from 'node:assert/strict'
import { walkDissertation } from './steps-dissertation.mjs'
import { walkBriefPlans, walkPlanSuggestion } from './steps-plans.mjs'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import {
  assertBrief,
  assertThreadCards,
  walkBriefElsewhere,
  walkBriefToStart,
  walkDiscardBrief,
  walkFailedReply,
  walkLauncherResearch,
  walkNewBrief,
  walkOlderCard,
  walkReplyThreadBrief,
  walkResearchPages,
  walkStartAgain,
} from './steps.mjs'
import {
  walkAgentBriefSignIn, walkEndedResearchAuthority, walkLostNewBrief, walkLostSummaryStart,
  walkNotReadyNewBrief, walkOutdatedTeam,
} from './steps-recovery.mjs'
import { walkHeroCancelRefused, walkHeroCancelUnseen, walkReadinessUnread } from './steps-hero.mjs'
import {
  walkCancelEndsReplying,
  walkStreamingKnowledgeRow,
  walkStreamingResearch,
  walkTurnEventEndsReplying,
} from './steps-streaming.mjs'
import {
  INBOX_BRIEF,
  REPLY_THREAD_BRIEF,
  walkEmptyFirstPage,
  walkHandedQuestion,
  walkInbox,
  walkReplyThreadAddress,
} from './steps-routes.mjs'

/**
 * DeepWater research in the admin, rendered (Water plan nessie.md §7.7, §7.9;
 * amendments-fable F4, F8; amendments N8.5, N10).
 *
 * A pure fixture over a stubbed ApiClient — the real brief dialog, research
 * card, notice actions, Knowledge › Research and `/admin/apps/deep-water` hero, no
 * database. The runner plays the server: the planner answering, a launch
 * landing, a revision conflict. It walks the person's whole brief (a one-tap
 * answer carrying an unsent pillar and setting edit, the planner's answer, a
 * conflict rebased with "what changed", Start with the publish switch), a new
 * brief from the composer (and from a composer over another conversation), a
 * failed research started again under its reply thread, an older card's
 * action opening a brief under its own reply thread, an agent's read-only
 * brief discarded (the discard in flight, then done), a reply the planner
 * could not answer coming back and being sent again, the failed opening turn,
 * the sign-in state (a person's brief, and an agent's brief for its
 * requester), a new brief whose answer was lost resent under its key, every
 * artifact action including the clipboard fallback, the not-ready doorways for
 * a member, an admin and an owner (both offered team controls), a new
 * brief refused as not ready, an owner updating a team that needs it, a
 * readiness verdict the admin could not read, the owner's cancel of the
 * research that blocks turning DeepWater off (requested, still refusing, then
 * stopped; accepted and then refused by DeepWater, offered again; and unseen
 * by an owner who may not read the research), Knowledge › Research with a
 * research from before briefs, a second page and a first page the server's
 * bounded read answered empty with more to come, and the admin's own
 * addresses: a brief on a reply thread's and the Threads inbox's address, and
 * a question handed from a screen with no brief host, dropped from history
 * once taken. DeepWater's pushes stream in: a running research's card moves
 * with each progress frame, the brief dialog stops replying when its turn
 * lands, and nothing is requested between two frames.
 * Every state is screenshotted under e2e/screenshots/research-brief/.
 */

const SHOTS = resolve(process.env.RESEARCH_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/research-brief'))
const shot = (name) => resolve(SHOTS, name)

const ORG = '10000000-0000-4000-8000-000000000001'
const TEAM = '10000000-0000-4000-8000-000000000002'
const ME = '20000000-0000-4000-8000-000000000001'
const RUN_DONE = '50000000-0000-4000-8000-000000000003'
const RUN_SUMMARY = '50000000-0000-4000-8000-000000000004'
const RUNS = '/api/integrations/products/deep-water/research-runs'

/** The session, with the role the page asked for (`?owner=1`, `?admin=1`); a member otherwise. */
const me = (pageUrl) => {
  const query = new URL(pageUrl).searchParams
  const role = query.get('owner') === '1' ? 'owner' : query.get('admin') === '1' ? 'admin' : 'member'
  return {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: { bootstrapMode: false, channelId: null, organizationId: ORG, projectId: null, teamId: TEAM },
    session: { issuedAt: '2026-09-23T09:00:00.000Z', sessionId: '90000000-0000-4000-8000-000000000001' },
    user: { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: ME, roleIds: [role] },
  }
}

const REPORT_BYTES = '# Heat pumps in Victorian terraced houses\n'
const SOURCES_BYTES = 'title,url,accessed_at\r\n"Field trial",https://example.org/trial,2026-09-23\r\n'

/** The session and the artifact bytes leave through fetch, not the ApiClient: answer them here. */
const routeServer = async (context) => {
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') {
      const data = me(route.request().frame().url())
      await route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status: 200 })
      return
    }
    const artifact = new RegExp(`^${RUNS}/([^/]+)/artifacts/(report\\.md|sources\\.csv)$`).exec(url.pathname)
    if (artifact && route.request().headers().authorization) {
      const report = artifact[2] === 'report.md'
      await route.fulfill({
        body: report ? REPORT_BYTES : SOURCES_BYTES,
        contentType: report ? 'text/markdown; charset=utf-8' : 'text/csv; charset=utf-8',
        status: 200,
      })
      return
    }
    await route.fulfill({ body: '{"error":{"message":"not in fixture"}}', contentType: 'application/json', status: 404 })
  })
}

/** Every uncaught error on any page fails the run at the end, with the page it came from. */
const pageErrors = []

const open = async (context, query = '') => {
  const page = await context.newPage()
  page.on('pageerror', (error) => { pageErrors.push(`${query || '(thread)'}: ${error.message}`) })
  await page.goto(`${ADMIN_URL}/e2e/research-brief/index.html?${query}`)
  await page.locator('[data-ready="true"]').waitFor()
  return page
}

const settled = (page) => page.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 250)))
}))

/** A dialog is fixed to the viewport, so a shot with one open is of the viewport; a page shot is the whole page. */
const snap = async (page, name) => {
  await settled(page)
  const dialogOpen = (await page.getByRole('dialog').count()) > 0
  await page.screenshot({ fullPage: !dialogOpen, path: shot(name) })
}

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  if (process.env.RESEARCH_AUTHORITY_ONLY === '1') {
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } })
      await routeServer(context)
      const ordinary = await open(context, 'create=lost-once')
      await ordinary.getByTestId('composer-research-button').click()
      await ordinary.getByTestId('research-brief-new').getByRole('textbox').first().fill('Keep my unsent research question.')
      await ordinary.getByTestId('research-brief-new').getByRole('button', { name: 'Plan with DeepWater' }).click()
      await ordinary.getByTestId('research-brief-new').getByRole('alert').waitFor()
      const held = await ordinary.evaluate(() => window.__research.calls.find(call =>
        call.method === 'POST' && call.path === '/api/integrations/products/deep-water/research-runs').body)
      await snap(ordinary, `ordinary-${width}-held.png`)
      await ordinary.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
      await ordinary.close()
      const person = await open(context,
        'preserveDraft=1&brief=sign-in&at=/channels/c?research=50000000-0000-4000-8000-000000000001')
      const personCreation = await walkEndedResearchAuthority(person, snap, `person-${width}`)
      assert.notEqual(personCreation.actionId, held.actionId, 'a withdrawn run cannot replay the uncertain ordinary creation')
      assert.deepEqual({ ...personCreation, actionId: null }, { ...held, actionId: null })
      await person.close()
      const agent = await open(context, 'preserveDraft=1&agent=sign-in')
      const agentCreation = await walkAgentBriefSignIn(agent, snap, `agent-${width}`)
      assert.notEqual(agentCreation.actionId, held.actionId)
      assert.notEqual(agentCreation.actionId, personCreation.actionId)
      await agent.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
      await agent.getByTestId('composer-research-button').click()
      await agent.waitForFunction(() => document.querySelector('[data-testid="research-brief-new"] textarea')?.value
        === 'Keep my unsent research question.')
      await snap(agent, `ordinary-${width}-restored.png`)
      await agent.getByTestId('research-brief-new').getByRole('button', { name: 'Plan with DeepWater' }).click()
      await agent.getByTestId('research-brief-replying').waitFor()
      const resumed = await agent.evaluate(() => window.__research.calls.filter(call =>
        call.method === 'POST' && call.path === '/api/integrations/products/deep-water/research-runs').at(-1).body)
      assert.equal(resumed.actionId, held.actionId, 'the ordinary pending creation keeps its own key')
      await snap(agent, `ordinary-${width}-resumed.png`)
      await context.close()
    }
  } else {
  const desktop = await browser.newContext({
    acceptDownloads: true,
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { height: 1100, width: 1440 },
  })
  await routeServer(desktop)

  // 01 — the thread: every research card for this viewer, and the result reply's actions.
  const thread = await open(desktop)
  await assertThreadCards(thread)
  await snap(thread, '01-thread-cards.png')

  // Artifacts: the exact report and sources, under the research's own name.
  const done = thread.locator(`[data-card="${RUN_DONE}"]`)
  const [report] = await Promise.all([
    thread.waitForEvent('download'),
    done.getByRole('button', { name: 'Download report (.md)' }).click(),
  ])
  assert.equal(report.suggestedFilename(), 'heat-pumps-in-victorian-terraced-houses.md')
  const [sources] = await Promise.all([
    thread.waitForEvent('download'),
    done.getByRole('button', { name: 'Download sources (.csv)' }).click(),
  ])
  assert.equal(sources.suggestedFilename(), 'heat-pumps-in-victorian-terraced-houses.csv')
  const [summary] = await Promise.all([
    thread.waitForEvent('download'),
    thread.locator(`[data-card="${RUN_SUMMARY}"]`).getByRole('button', { name: 'Download summary (.md)' }).click(),
  ])
  assert.equal(summary.suggestedFilename(), 'grants-for-heat-pumps-in-the-uk-summary.md')
  await done.getByRole('button', { name: 'Copy markdown' }).click()
  await done.getByRole('button', { name: 'Copied' }).waitFor()
  const copied = await thread.evaluate(() => navigator.clipboard.readText())
  assert.match(copied, /^# Heat pumps in Victorian terraced houses/)

  // 02–06 — the person's own brief, from the card's doorway to a started research.
  await thread.locator('[data-card="50000000-0000-4000-8000-000000000001"]')
    .getByRole('button', { name: 'Continue the brief' }).click()
  const dialog = await assertBrief(thread)
  await snap(thread, '02-brief-drafting.png')
  await walkBriefToStart(thread, dialog, snap)
  await thread.close()

  // 07–08 — a new brief from the composer, pre-filled with what was typed.
  const composer = await open(desktop)
  await walkNewBrief(composer, snap)
  await composer.close()
  // 07b — the answer to opening a brief is lost after the brief was opened: the same key opens the same brief.
  const lostAnswer = await open(desktop, 'create=lost-once')
  await walkLostNewBrief(lostAnswer, snap)
  const summaryStartQuery = 'at=' + encodeURIComponent('/channels/c?research=50000000-0000-4000-8000-000000000001')
    + '&start=lost-once&preserveDraft=1'
  for (const width of [390, 1280]) {
    const dissertationContext = await browser.newContext({ viewport: { width, height: 900 } })
    await routeServer(dissertationContext)
    const dissertation = await open(dissertationContext, summaryStartQuery.replace('&start=lost-once', ''))
    await walkDissertation(dissertation)
    await dissertationContext.close()
    const plansContext = await browser.newContext({ viewport: { width, height: 900 } })
    await routeServer(plansContext)
    await walkBriefPlans(await open(plansContext, summaryStartQuery))
    await walkPlanSuggestion(await open(plansContext, summaryStartQuery.replace('&preserveDraft=1', '')))
    await plansContext.close()
  }
  await walkLostSummaryStart(await open(desktop, summaryStartQuery), snap)
  await lostAnswer.close()
  const reply = await open(desktop)
  await walkReplyThreadBrief(reply)
  await reply.close()
  const elsewhere = await open(desktop)
  await walkBriefElsewhere(elsewhere)
  await elsewhere.close()
  const again = await open(desktop)
  await walkStartAgain(again)
  await again.close()
  const older = await open(desktop)
  await walkOlderCard(older)
  await older.close()

  // 23–24 — DeepWater's pushes: the running card streams, and a landed turn ends "replying".
  const streaming = await open(desktop)
  await walkStreamingResearch(streaming, snap)
  await walkTurnEventEndsReplying(streaming)
  await streaming.close()
  const streamingRow = await open(desktop, 'at=/knowledge-base/views/deep-water-research')
  await walkStreamingKnowledgeRow(streamingRow)
  await streamingRow.close()

  const cancelledPlanner = await open(desktop)
  await cancelledPlanner.setViewportSize({ height: 1000, width: 1280 })
  await walkCancelEndsReplying(cancelledPlanner, snap, 'desktop')
  await cancelledPlanner.close()

  // 09 — an agent's brief: read-only for its requester, who may only discard it.
  const agentPage = await open(desktop)
  await agentPage.locator('[data-card="50000000-0000-4000-8000-000000000002"]')
    .getByRole('button', { name: 'View brief' }).click()
  const agentDialog = agentPage.getByTestId('research-brief-dialog')
  await agentDialog.getByText('An agent is agreeing this brief with DeepWater.', { exact: false }).waitFor()
  assert.equal(await agentDialog.getByRole('button', { name: /^Start (full report|summary)$/ }).count(), 0)
  assert.equal(await agentDialog.getByRole('textbox').count(), 0, 'nobody types into an agent\'s brief')
  assert.equal(await agentDialog.getByRole('switch').count(), 0, 'an agent\'s research is never published')
  await agentDialog.getByText('An agent started this research, so it stays private', { exact: false }).waitFor()
  await agentDialog.getByRole('button', { name: 'Discard brief' }).waitFor()
  await snap(agentPage, '09-agent-brief.png')
  await walkDiscardBrief(agentPage, agentDialog, '50000000-0000-4000-8000-000000000002', snap)
  await agentPage.close()

  // 10 — the planner could not answer a reply: its words come back, and Send again sends them.
  const failed = await open(desktop, 'at=/channels/c?research=50000000-0000-4000-8000-000000000001')
  await walkFailedReply(failed, snap)
  await failed.close()

  // 10b — the planner could not answer the question that opened the brief: Send again sends the question.
  const opening = await open(desktop, 'brief=opening-failed&at=/channels/c?research=50000000-0000-4000-8000-000000000001')
  const openingDialog = opening.getByTestId('research-brief-dialog')
  await openingDialog.getByText('DeepWater’s research planner couldn’t answer.', { exact: true }).waitFor()
  await openingDialog.getByRole('button', { name: 'Send again' }).click()
  const resend = await opening.evaluate(() => window.__research.calls.filter((call) => call.method === 'POST').at(-1))
  assert.equal(resend.body.message, 'How well do heat pumps work in Victorian terraced houses?')
  await opening.close()

  // 11 — the sign-in the brief was opened with no longer works (F4).
  const signIn = await open(desktop, 'brief=sign-in&at=/channels/c?research=50000000-0000-4000-8000-000000000001')
  await walkEndedResearchAuthority(signIn, snap, '11-person-authority')
  await signIn.close()
  // 11b — the same for the requester of an agent's brief, who has the card's Retry in the brief too.
  const agentSignIn = await open(desktop, 'agent=sign-in')
  await walkAgentBriefSignIn(agentSignIn, snap)
  await agentSignIn.close()

  // 12 — Copy markdown where the browser will not copy: the report, selected.
  const noClipboard = await browser.newContext({ viewport: { height: 1000, width: 1440 } })
  await routeServer(noClipboard)
  await noClipboard.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
  })
  const fallback = await open(noClipboard)
  await fallback.locator(`[data-card="${RUN_DONE}"]`).getByRole('button', { name: 'Copy markdown' }).click()
  const manual = fallback.getByTestId('research-manual-copy')
  await manual.waitFor()
  const selected = await fallback.evaluate(() => {
    const field = document.querySelector('[aria-label="Report markdown"]')
    return field ? field.value.slice(field.selectionStart, field.selectionEnd) : ''
  })
  assert.match(selected, /^# Heat pumps in Victorian terraced houses/)
  await snap(fallback, '12-copy-fallback.png')
  await noClipboard.close()

  // 13 — not ready, a member: the button is there and says why.
  const member = await open(desktop, 'readiness=team_off')
  const memberButton = member.locator(
    '[data-testid="composer-research-button"][title="Research with DeepWater — it’s off for this team"]',
  )
  await memberButton.waitFor()
  await memberButton.click()
  const memberReady = member.getByTestId('research-readiness')
  await memberReady.getByText('Ask a team owner or admin to turn it on.', { exact: false }).waitFor()
  assert.equal(await memberReady.getByRole('link').count(), 0)
  await snap(member, '13-not-ready-member.png')
  await member.close()

  // 13b — an admin has the same management doorway and team controls as an owner.
  const adminPage = await open(desktop, 'readiness=team_off&admin=1')
  await adminPage.getByTestId('composer-research-button').click()
  const adminReady = adminPage.getByTestId('research-readiness')
  await adminReady.getByText('DeepWater is off for this team. Turn it on', { exact: false }).waitFor()
  await adminReady.getByRole('link', { name: 'Turn on DeepWater' }).waitFor()
  await adminPage.close()
  const adminHero = await open(desktop, 'readiness=team_off&admin=1&at=/admin/apps/deep-water')
  const adminControls = adminHero.getByTestId('deep-water-team-controls')
  await adminControls.getByRole('button', { name: 'Turn on DeepWater' }).click()
  await adminControls.getByRole('button', { name: 'Turn off DeepWater' }).waitFor()
  await snap(adminHero, '13b-not-ready-admin-hero.png')
  await adminHero.close()

  // 13c — DeepWater turned off after the form was opened: an owner is refused as an owner, and shown the way back.
  const refused = await open(desktop, 'create=not-ready&owner=1')
  await walkNotReadyNewBrief(refused, snap)
  await refused.close()

  // 14 — not ready, an owner: the doorway to the DeepWater page, and turning it on there.
  const ownerPage = await open(desktop, 'readiness=team_off&owner=1')
  await ownerPage.getByTestId('composer-research-button').click()
  await ownerPage.getByTestId('research-readiness').getByRole('link', { name: 'Turn on DeepWater' }).click()
  const controls = ownerPage.getByTestId('deep-water-team-controls')
  await controls.getByText('DeepWater is off for this team.', { exact: false }).waitFor()
  await controls.getByRole('button', { name: 'Turn on DeepWater' }).click()
  await controls.getByRole('button', { name: 'Turn off DeepWater' }).waitFor()
  await snap(ownerPage, '14-owner-turned-on.png')
  await ownerPage.close()
  // 14b — a team that needs updating: update it, or turn it off without updating first.
  const outdated = await open(desktop, 'readiness=contract_outdated&owner=1&at=/admin/apps/deep-water')
  await walkOutdatedTeam(outdated, snap)
  await outdated.close()

  // 14c — a verdict the admin cannot read: said as that, on the hero and behind the composer's button.
  const unreadHero = await open(desktop, 'readiness=unreadable&owner=1&at=/admin/apps/deep-water')
  const unreadThread = await open(desktop, 'readiness=unreadable')
  await walkReadinessUnread(unreadHero, unreadThread, snap)
  await unreadHero.close()
  await unreadThread.close()

  // 15–17 — turning it off is refused by an open research, which the owner cancels here.
  const hero = await open(desktop, 'owner=1&at=/admin/apps/deep-water')
  const heroControls = hero.getByTestId('deep-water-team-controls')
  await heroControls.getByRole('button', { name: 'Turn off DeepWater' }).click()
  const confirm = hero.getByRole('dialog', { name: 'Turn off DeepWater for this team?' })
  await confirm.waitFor()
  await snap(hero, '15-hero-confirm-off.png')
  await confirm.getByRole('button', { name: 'Turn off' }).click()
  const blocking = heroControls.getByTestId('deep-water-open-research')
  await blocking.getByText('A research started by an agent is being researched.', { exact: false }).waitFor()
  assert.doesNotMatch(await blocking.innerText(), /installers/i, 'the refusal never shows the research question')
  await snap(hero, '16-hero-open-research.png')
  // The cancel is accepted before DeepWater has stopped the research: the
  // block stays, says so, and offers no second cancel.
  await blocking.getByRole('button', { name: 'Cancel this research' }).click()
  await blocking.getByText('Cancel requested for the research started by an agent.', { exact: false }).waitFor()
  assert.equal(await blocking.getByRole('button').count(), 0, 'no second cancel')
  await snap(hero, '16b-hero-cancel-requested.png')
  // Trying again meanwhile is refused by the same research, still stopping.
  await heroControls.getByRole('button', { name: 'Turn off DeepWater' }).click()
  await confirm.getByRole('button', { name: 'Turn off' }).click()
  await confirm.waitFor({ state: 'detached' })
  await blocking.getByText('Cancel requested', { exact: false }).waitFor()
  assert.equal(await blocking.getByRole('button').count(), 0, 'still no second cancel')
  // DeepWater stops it; the owner sees that here, and the change goes through.
  await hero.evaluate((id) => window.__research.cancelSettles(id), '50000000-0000-4000-8000-000000000006')
  await blocking.getByText('The research started by an agent has stopped. You can try again now.').waitFor()
  await heroControls.getByRole('button', { name: 'Turn off DeepWater' }).click()
  await confirm.getByRole('button', { name: 'Turn off' }).click()
  await heroControls.getByRole('button', { name: 'Turn on DeepWater' }).waitFor()
  await snap(hero, '17-hero-turned-off.png')
  await hero.close()
  // 16c — accepted, then refused by DeepWater: said, and Cancel offered again; 16d — an owner who can't read it.
  const refusedCancel = await open(desktop, 'owner=1&at=/admin/apps/deep-water')
  await walkHeroCancelRefused(refusedCancel, snap)
  await refusedCancel.close()
  const unseenCancel = await open(desktop, 'owner=1&block=hidden&at=/admin/apps/deep-water')
  await walkHeroCancelUnseen(unseenCancel, snap)
  await unseenCancel.close()

  // 18 — Knowledge › Research: the viewer's research, and a new brief to their Personal Assistant.
  const knowledge = await open(desktop, 'at=/knowledge-base/views/deep-water-research')
  const list = knowledge.getByTestId('research-list')
  await list.getByText('Heat pumps in Victorian terraced houses', { exact: true }).waitFor()
  assert.equal(await list.locator('[data-research-run]').count(), 7)
  await list.getByText('Research summary (the full report could not be written).').waitFor()
  // Knowledge › Research is no conversation: "this conversation" would name the wrong place.
  await list.locator('[data-research-run="50000000-0000-4000-8000-000000000006"]')
    .getByText('The result will come back to the conversation it was asked in.', { exact: false }).waitFor()
  await snap(knowledge, '18-knowledge-research.png')
  await knowledge.getByRole('button', { name: 'New research' }).first().click()
  const personal = knowledge.getByTestId('research-brief-new')
  await personal.getByRole('textbox').first().fill('What does a heat pump cost to run in a flat?')
  await personal.getByRole('button', { name: 'Plan with DeepWater' }).click()
  await knowledge.getByTestId('research-brief-replying').waitFor()
  const created = await knowledge.evaluate((path) =>
    window.__research.calls.find((call) => call.method === 'POST' && call.path === path), RUNS)
  assert.deepEqual(created.body.origin, { kind: 'personal' })
  await knowledge.close()

  // 18b — a research from before briefs opens where it stands; 18c — a second page, and back.
  const launcher = await open(desktop, 'at=/knowledge-base/views/deep-water-research')
  await walkLauncherResearch(launcher)
  await snap(launcher, '18b-knowledge-launcher-research.png')
  await launcher.close()
  const pages = await open(desktop, 'many=1&at=/knowledge-base/views/deep-water-research?limit=10')
  await walkResearchPages(pages)
  await pages.close()
  // 18d — the first page came back empty with more further back: not "No research yet".
  const sparse = await open(desktop, 'many=1&sparse=1&at=/knowledge-base/views/deep-water-research?limit=10')
  await walkEmptyFirstPage(sparse, snap)
  await sparse.close()

  // 20–22 — the admin's own addresses: a reply thread's, the Threads inbox's, and a question handed over.
  const replyAddress = await open(desktop, REPLY_THREAD_BRIEF)
  await walkReplyThreadAddress(replyAddress)
  await replyAddress.close()
  const inbox = await open(desktop, INBOX_BRIEF)
  await walkInbox(inbox)
  await inbox.close()
  const handed = await open(desktop, 'at=/elsewhere')
  await walkHandedQuestion(handed, snap)
  await handed.close()

  // 19 — the brief on a phone.
  const phone = await browser.newContext({ viewport: { height: 844, width: 390 } })
  await routeServer(phone)
  const phonePage = await open(phone, 'at=/channels/c?research=50000000-0000-4000-8000-000000000001')
  await phonePage.getByTestId('research-brief-workspace').waitFor()
  await snap(phonePage, '19-brief-phone.png')
  await walkLostSummaryStart(await open(phone, summaryStartQuery), snap, 'phone')
  const cancelledPhone = await open(phone)
  await walkCancelEndsReplying(cancelledPhone, snap, 'phone')
  await cancelledPhone.close()
  await phone.close()

  await desktop.close()
  }
  assert.deepEqual(pageErrors, [], 'no page threw')
  console.log(`Research brief proofs passed: ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
