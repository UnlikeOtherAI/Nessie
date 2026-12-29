import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyReactionFeedback } from './reaction-proof.mjs'
import { verifyMessageActions } from './message-actions-proof.mjs'

/**
 * Stop, where a person watches a run.
 *
 * A pure fixture suite — the real thinking bubbles and the real agent header
 * over the real API client, with the runner answering `/api/**` — so it needs
 * the admin and nothing behind it. It pins:
 *
 * - the Stop icon on the channel bubble, the thread bubble and the agent
 *   page's status pill while their run is live — on the pill in the two
 *   suspended states too, where no bubble is left to carry it;
 * - the request: `POST /api/v1/agents/runs/<that run>/cancel`, once, and pressing Stop
 *   never also opens the thought process;
 * - the pending state: "Stopping…" holds after the API has answered, because
 *   Stop is cooperative, and ends only when the run leaves its live state
 *   (the bubble's `stream.done`, the header's `run.updated`);
 * - a refusal puts Stop back with the server's reason;
 * - the target is sized like the message actions — 26px under a mouse, 44px
 *   under a finger — and draws a 22px framed stop inside it at either size;
 * - on a bigger screen (`split`) every bubble is one line — name, the latest
 *   thought and Stop on one row — and only a phone gives the full bubble its
 *   second row.
 *
 * Reuse a shared admin only when the caller explicitly selects it.
 */

const RUN_CHANNEL = '00000000-0000-4000-8000-0000000000a1'
const RUN_THREAD = '00000000-0000-4000-8000-0000000000a2'
const RUN_AGENT = '00000000-0000-4000-8000-0000000000a3'
const RUN_AGENT_NEXT = '00000000-0000-4000-8000-0000000000a4'
const RUN_AGENT_APPROVAL = '00000000-0000-4000-8000-0000000000a5'
const RUN_AGENT_INPUT = '00000000-0000-4000-8000-0000000000a6'
const AGENT_PAGE_ID = '00000000-0000-4000-8000-0000000000b3'
const REVIEWER_ID = '00000000-0000-4000-8000-0000000000b5'
const RUN_REVIEWER = '00000000-0000-4000-8000-0000000000a8'
const rootAttachments = new Set([
  '/api/v1/knowledge/messages/00000000-0000-4000-8000-0000000000c1/attachments',
  '/api/v1/knowledge/messages/00000000-0000-4000-8000-0000000000c2/attachments',
])

const artifacts = process.env.NESSIE_RUN_STOP_ARTIFACTS_DIR ?? process.env.NESSIE_FINANCE_ARTIFACTS_DIR
  ?? resolve(REPO_ROOT, 'e2e/screenshots')
const screenshots = resolve(artifacts, 'run-stop')

// Mutable per context: which run, in which agent status, the agent header's
// status read reports.
const openCase = async (browser, contextOptions) => {
  const state = {
    agentRunId: RUN_AGENT, agentStatus: 'thinking', cancels: [], pauses: [], continues: [], continueErrors: [],
  }
  // The copy asserted below is en-US; pin it so a host browser in another
  // English locale (en-GB says "Could not stop…") runs the same suite.
  const context = await browser.newContext({ locale: 'en-US', ...contextOptions })
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && (rootAttachments.has(path)
      || path === `/api/v1/agents/runs/${RUN_THREAD}/started-by`)) {
      return route.fulfill({ json: { data: [] } })
    }
    const cancel = /^\/api\/v1\/agents\/runs\/([^/]+)\/cancel$/.exec(path)
    if (cancel && request.method() === 'POST') {
      const runId = cancel[1]
      state.cancels.push(runId)
      if (runId === RUN_THREAD || runId === RUN_AGENT_NEXT) {
        return route.fulfill({
          json: { error: { code: 'RUN_ALREADY_FINISHED', message: 'Run already completed' } },
          status: 409,
        })
      }
      // Held briefly, so the pending state is visible before the answer too.
      await new Promise((done) => { setTimeout(done, 400) })
      return route.fulfill({ json: { data: { status: 'cancel_requested' } }, status: 202 })
    }
    const pause = /^\/api\/v1\/agents\/runs\/([^/]+)\/pause$/.exec(path)
    if (pause && request.method() === 'POST') {
      state.pauses.push(pause[1])
      // Held briefly, so the pending state is visible before the answer too.
      await new Promise((done) => { setTimeout(done, 400) })
      return route.fulfill({ json: { data: { status: 'pause_requested' } }, status: 202 })
    }
    const continuation = /^\/api\/v1\/agents\/runs\/([^/]+)\/continue$/.exec(path)
    if (continuation && request.method() === 'POST') {
      state.continues.push(continuation[1])
      const code = state.continueErrors.shift()
      if (code) return route.fulfill({ json: { error: { code, message: 'Conflict' } }, status: 409 })
      return route.fulfill({ json: { data: { runId: '00000000-0000-4000-8000-0000000000a9' } } })
    }
    if (path === `/api/v1/agents/${AGENT_PAGE_ID}/status` && request.method() === 'GET') {
      return route.fulfill({
        json: {
          data: {
            activeSubAgents: [],
            agentId: AGENT_PAGE_ID,
            lastActivityAt: '2026-09-23T09:00:00.000Z',
            since: '2026-09-23T09:00:00.000Z',
            status: state.agentRunId ? state.agentStatus : 'idle',
            ...(state.agentRunId ? { currentRunId: state.agentRunId } : {}),
          },
        },
      })
    }
    await route.abort()
    throw new Error(`Unexpected fixture request ${request.method()} ${path}`)
  })
  await context.addInitScript(() => { window.__runStopIntercepted = true })
  const page = await context.newPage()
  // The source server compiles a cold route before the page loads; on a busy
  // machine that outlasts Playwright's 30 s default.
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/run-stop/index.html`)
  await page.getByRole('button', { name: 'Stop Release manager', exact: true }).waitFor()
  return { context, errors, page, state }
}

const boxOf = async (locator) => {
  const box = await locator.boundingBox()
  assert.ok(box, 'Stop has a box')
  return box
}

const middleOf = (box) => box.y + box.height / 2

// The bubble's name, ticker and Stop, measured together.
const bubbleParts = async (bubble, name) => ({
  name: await boxOf(bubble.getByText(name, { exact: true })),
  stop: await boxOf(bubble.getByTestId('run-stop-frame')),
  ticker: await boxOf(bubble.locator('.thinking-ticker')),
})

const admin = await startAdmin({ reuseExisting: process.env.NESSIE_RUN_STOP_REUSE_SERVER === '1' })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  if (process.argv.includes('--composer-only')) {
    for (const [name, viewport] of [['desktop', { width: 1100, height: 900 }],
      ['phone', { width: 390, height: 844 }]]) {
      const fixture = await openCase(browser, { viewport })
      const composer = fixture.page.getByRole('region', { name: 'Working composer' })
      const editor = composer.getByRole('textbox')
      assert.equal(await editor.getAttribute('data-placeholder'),
        'Message CTO — it reads this at its next step')
      await composer.screenshot({ path: resolve(screenshots, `working-composer-${name}.png`) })
      await fixture.page.evaluate((id) => window.__runStopFixture.streamDone(id), RUN_CHANNEL)
      await composer.locator('[role="textbox"][data-placeholder="Message CTO"]').waitFor()
      assert.equal(await editor.getAttribute('data-placeholder'), 'Message CTO')
      assert.deepEqual(fixture.errors, [])
      await fixture.context.close()
    }
    console.log(`Working composer proofs passed; screenshots: ${screenshots}`)
  } else {
  await verifyReactionFeedback(browser, screenshots)
  await verifyMessageActions(browser, resolve(artifacts, 'message-actions'))

  const { context, errors, page, state } = await openCase(browser, {
    viewport: { height: 900, width: 1100 },
  })
  const stopCto = page.getByRole('region', { name: 'Channel', exact: true }).getByRole('button', { name: 'Stop CTO', exact: true })
  const stopResearcher = page.getByRole('button', { name: 'Stop Researcher', exact: true })
  const stopAgent = page.getByRole('button', { name: 'Stop Release manager', exact: true })
  const log = page.getByTestId('thought-process-log')
  const ctoBubble = page.getByRole('region', { name: 'Channel', exact: true }).getByTestId('thinking-bubble').filter({ hasText: 'CTO' })
  const agentPage = page.getByRole('region', { name: 'Agent page' })

  await stopCto.waitFor()
  await stopResearcher.waitFor()
  const channel = page.getByRole('region', { name: 'Channel' })
  const replyThread = page.getByRole('region', { name: 'Reply thread' })
  await replyThread.getByTestId('thinking-bubble').getByText('Thinking…').waitFor()
  assert.equal(await channel.locator('.admin-date-pill').count(), 0,
    'the channel thinking bubble has no Live separator')
  assert.equal(await replyThread.locator('.admin-date-pill').count(), 0,
    'the reply-thread thinking bubble has no Live separator')
  const desktopBox = await boxOf(stopCto)
  assert.ok(Math.round(desktopBox.width) === 26 && Math.round(desktopBox.height) === 26,
    `Stop is a 26px target under a mouse, got ${desktopBox.width}×${desktopBox.height}`)
  const desktopFrame = await boxOf(stopCto.getByTestId('run-stop-frame'))
  assert.ok(Math.round(desktopFrame.width) === 22 && Math.round(desktopFrame.height) === 22,
    `Stop draws a 22px frame under a mouse, got ${desktopFrame.width}×${desktopFrame.height}`)
  for (const [bubble, name] of [
    [ctoBubble, 'CTO'],
    [replyThread.getByTestId('thinking-bubble'), 'Agent Designer'],
    [channel.getByTestId('thinking-bubble').filter({ hasText: 'Researcher' }), 'Researcher'],
  ]) {
    assert.equal(await bubble.getAttribute('data-one-line'), 'true', `${name}: one line on a bigger screen`)
    const parts = await bubbleParts(bubble, name)
    for (const part of ['ticker', 'stop']) {
      assert.ok(Math.abs(middleOf(parts[part]) - middleOf(parts.name)) <= 2,
        `${name}: the ${part} shares the name's row, ${middleOf(parts[part])} vs ${middleOf(parts.name)}`)
    }
    assert.ok(parts.ticker.x >= parts.name.x + parts.name.width,
      `${name}: the ticker follows the name on its row`)
  }
  // Pause sits before Stop on a working run's bubble, is the same size of
  // target, shares the name's row — and the agent header, which also shows a
  // run that is only waiting, has none: only a working run can be paused.
  const researcherBubble = channel.getByTestId('thinking-bubble').filter({ hasText: 'Researcher' })
  assert.equal(await researcherBubble.getAttribute('data-variant'), 'compact')
  assert.equal(await ctoBubble.getAttribute('data-variant'), 'full')
  assert.equal(await replyThread.getByTestId('thinking-bubble').getAttribute('data-variant'), 'full')
  const pauseResearcher = researcherBubble.getByRole('button', { name: 'Pause Researcher', exact: true })
  const pauseBox = await boxOf(pauseResearcher)
  assert.ok(Math.round(pauseBox.width) === 26 && Math.round(pauseBox.height) === 26,
    `Pause is a 26px target under a mouse, got ${pauseBox.width}×${pauseBox.height}`)
  const stopBox = await boxOf(stopResearcher)
  assert.ok(pauseBox.x + pauseBox.width <= stopBox.x + 1, 'Pause comes before Stop')
  assert.ok(Math.abs(middleOf(pauseBox) - middleOf(stopBox)) <= 1, 'Pause and Stop share a row')
  assert.equal(await agentPage.getByRole('button', { name: /^Pause / }).count(), 0,
    'the agent header offers no Pause')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '01-live.png') })

  // The request, once, and "Pausing…" holding after the answer: Pause is
  // cooperative, as Stop is. It never opens the thought process, and Stop is
  // still there beside it.
  await pauseResearcher.click()
  await researcherBubble.getByText('Pausing…', { exact: true }).waitFor()
  assert.deepEqual(state.pauses, [RUN_THREAD])
  await page.waitForTimeout(900)
  const pausing = researcherBubble.getByRole('button', { name: 'Pausing Researcher…', exact: true })
  assert.equal(await pausing.getAttribute('aria-disabled'), 'true', 'Pausing… holds after the API answered')
  await pausing.click({ force: true })
  assert.deepEqual(state.pauses, [RUN_THREAD], 'a pending Pause sends nothing more')
  assert.equal(await log.count(), 0, 'Pause never opens the thought process')
  assert.equal(await stopResearcher.count(), 1, 'Stop stays beside a pending Pause')
  assert.deepEqual(state.cancels, [], 'Pause cancels nothing')
  await researcherBubble.screenshot({ path: resolve(screenshots, '01b-pausing.png') })

  const pausedNotice = page.getByRole('region', { name: 'Paused run' })
  await pausedNotice.getByTestId('run-stop-continue').click()
  await pausedNotice.getByRole('status').getByText('Run continued', { exact: true }).waitFor()
  assert.equal(await pausedNotice.getByTestId('run-stop-continue').count(), 0)
  assert.deepEqual(state.continues, [RUN_THREAD], 'Continue resumes the paused run on the wire')
  await pausedNotice.screenshot({ path: resolve(screenshots, '01c-paused-continue.png') })

  // Preserve post -> think -> post, with the active bubble under every update.
  for (const [runId, region] of [[RUN_CHANNEL, channel],
    ['00000000-0000-4000-8000-0000000000a7', replyThread]]) {
    for (const [step, text] of ['Here is the first result.', '\n\nHere is what I found next.'].entries()) {
      await page.evaluate(({ id, delta }) => window.__runStopFixture.streamText(id, delta), { id: runId, delta: text })
      await region.getByTestId('streaming-message').getByText(/Here is the first result/).waitFor()
      for (let frame = 0; frame < 2; frame += 1) {
        const row = await boxOf(region.getByTestId('streaming-message'))
        const bubble = await boxOf(region.getByTestId('thinking-bubble').last())
        assert.ok(bubble.y >= row.y + row.height, 'thinking stays below the latest post')
        await region.screenshot({ path: resolve(screenshots, `progress-${runId}-${step}-${frame}.png`) })
        await page.waitForTimeout(500)
      }
    }
    assert.match(await region.getByTestId('streaming-message').innerText(), /first result[\s\S]*found next/)
  }
  const feedback = page.getByRole('region', { name: 'Immediate feedback' })
  await page.clock.install()
  await feedback.getByRole('button', { name: 'Send message', exact: true }).click()
  await feedback.getByTestId('liveness-hint').waitFor()
  assert.match(await feedback.getByTestId('liveness-hint').innerText(), /Waiting for a reply/)
  await page.clock.fastForward(14_000)
  assert.equal(await feedback.getByTestId('liveness-hint').count(), 1, 'slow engagement still shows feedback')
  await feedback.getByRole('button', { name: 'Agent starts working' }).click()
  await page.clock.fastForward(65_000)
  assert.equal(await feedback.getByTestId('liveness-hint').count(), 1, 'eyes hold feedback through slow setup')
  await feedback.getByRole('button', { name: 'Run starts', exact: true }).click()
  await feedback.getByTestId('thinking-bubble').waitFor()
  assert.equal(await feedback.getByTestId('liveness-hint').count(), 0, 'handoff never shows two indicators')
  await feedback.screenshot({ path: resolve(screenshots, 'feedback-handoff.png') })
  await page.clock.resume()

  // The channel bubble: the request, and the pending state before and after
  // the answer. The bubble itself must not open.
  await stopCto.click()
  await ctoBubble.getByText('Stopping…', { exact: true }).waitFor()
  assert.deepEqual(state.cancels, [RUN_CHANNEL])
  await page.waitForTimeout(900)
  const pending = ctoBubble.getByRole('button', { name: 'Stopping CTO…', exact: true })
  assert.equal(await pending.count(), 1, 'Stopping… holds after the API answered')
  assert.equal(await pending.getAttribute('aria-disabled'), 'true')
  // `aria-disabled`, not `disabled`, so focus stays on the control; the
  // press still reaches it, and must send nothing.
  await pending.click({ force: true })
  assert.deepEqual(state.cancels, [RUN_CHANNEL], 'a pending Stop sends nothing more')
  assert.equal(await log.count(), 0, 'Stop never opens the thought process')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '02-stopping.png') })

  // The worker ends the run and publishes `stream.done`: the bubble goes, and
  // its "Stopping…" with it.
  await page.evaluate((runId) => { window.__runStopFixture.streamDone(runId) }, RUN_CHANNEL)
  await ctoBubble.waitFor({ state: 'detached' })

  // The thread bubble, by keyboard, against a run the server says has
  // already finished: Stop comes back and says why.
  await stopResearcher.focus()
  await page.keyboard.press('Enter')
  await researcherBubble.getByRole('alert').filter({ hasText: 'Couldn’t stop this run. Try again.' }).waitFor()
  assert.deepEqual(state.cancels, [RUN_CHANNEL, RUN_THREAD])
  assert.equal(await stopResearcher.count(), 1, 'a refused Stop is offered again')
  assert.equal(await log.count(), 0, 'Enter on Stop does not open the bubble')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '03-refused.png') })

  // The rest of the bubble is still the way into the thought process.
  await page.getByRole('button', { name: 'View Researcher’s thought process', exact: true }).click()
  await log.getByText('Searching for the release notes.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Close thought process', exact: true }).click()
  await log.waitFor({ state: 'detached' })

  // The agent page's status pill.
  await stopAgent.click()
  await agentPage.getByText('Stopping…', { exact: true }).waitFor()
  assert.deepEqual(state.cancels, [RUN_CHANNEL, RUN_THREAD, RUN_AGENT])
  await page.waitForTimeout(900)
  assert.equal(await agentPage.getByText('Stopping…', { exact: true }).count(), 1)
  await agentPage.screenshot({ path: resolve(screenshots, '04-agent-stopping.png') })
  assert.equal(await page.getByText('Something went wrong', { exact: true }).count(), 0,
    'the refused Stop already explained the failure beside the control')

  // `run.updated`: the status read names no current run, so Stop leaves.
  state.agentRunId = null
  await page.evaluate(() => { window.__runStopFixture.runUpdated('idle') })
  await agentPage.getByText('Idle', { exact: true }).waitFor()
  await agentPage.getByTestId('run-stop').waitFor({ state: 'detached' })

  // A later run is offered Stop afresh, never inherits the last "Stopping…".
  state.agentRunId = RUN_AGENT_NEXT
  await page.evaluate(() => { window.__runStopFixture.runUpdated('thinking') })
  await stopAgent.waitFor()
  assert.equal(await agentPage.getByText('Stopping…', { exact: true }).count(), 0)
  await agentPage.screenshot({ path: resolve(screenshots, '05-agent-next-run.png') })
  // The agent may begin another run before the header ever reads Idle.
  await stopAgent.click()
  const refusal = agentPage.getByRole('alert').filter({ hasText: 'Couldn’t stop this run. Try again.' })
  await refusal.waitFor()
  assert.equal(state.cancels.at(-1), RUN_AGENT_NEXT)
  await stopAgent.waitFor()

  // A run parked on a person's approval, then one waiting for their answer.
  // A suspension publishes `stream.done`, so the conversation's bubble is
  // gone; the status read still names the run, and the header is where
  // Stop is. The API cancels a suspended run at once, so the next read names
  // none and Stop leaves.
  for (const [agentStatus, runId, shot] of [
    ['waiting_approval', RUN_AGENT_APPROVAL, '06-agent-waiting-approval.png'],
    ['waiting_input', RUN_AGENT_INPUT, '07-agent-waiting-input.png'],
  ]) {
    state.agentRunId = runId
    state.agentStatus = agentStatus
    await page.evaluate((status) => { window.__runStopFixture.runUpdated(status) }, agentStatus)
    await agentPage.getByText(agentStatus === 'waiting_approval' ? 'Waiting for approval' : 'Waiting for your input', { exact: true }).waitFor()
    await refusal.waitFor({ state: 'detached' })
    await stopAgent.waitFor()
    assert.equal(await agentPage.getByText('Stopping…', { exact: true }).count(), 0,
      `${agentStatus}: a new run never inherits the last Stopping…`)
    await agentPage.screenshot({ path: resolve(screenshots, shot) })
    await stopAgent.click()
    await agentPage.getByText('Stopping…', { exact: true }).waitFor()
    assert.equal(state.cancels.at(-1), runId, `${agentStatus}: Stop cancels that run`)
    state.agentRunId = null
    await page.evaluate(() => { window.__runStopFixture.runUpdated('idle') })
    await agentPage.getByTestId('run-stop').waitFor({ state: 'detached' })
  }
  assert.deepEqual(state.cancels, [RUN_CHANNEL, RUN_THREAD, RUN_AGENT, RUN_AGENT_NEXT, RUN_AGENT_APPROVAL, RUN_AGENT_INPUT])
  assert.deepEqual(errors, [])
  await context.close()

  // Under a finger the same control is a 44px target.
  const phone = await openCase(browser, {
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  })
  for (const name of ['Stop CTO', 'Stop Researcher', 'Stop Release manager']) {
    const phoneStop = phone.page.getByRole('button', { name, exact: true })
    const phoneBox = await boxOf(phoneStop)
    assert.ok(phoneBox.width >= 44 && phoneBox.height >= 44,
      `${name} is a 44px target under a finger, got ${phoneBox.width}×${phoneBox.height}`)
    const phoneFrame = await boxOf(phoneStop.getByTestId('run-stop-frame'))
    assert.ok(Math.round(phoneFrame.width) === 22 && Math.round(phoneFrame.height) === 22,
      `${name} draws the same 22px frame under a finger, got ${phoneFrame.width}×${phoneFrame.height}`)
  }
  // A phone gives the full bubble a second row: the ticker under the name.
  const phoneCto = phone.page.getByRole('region', { name: 'Channel', exact: true })
    .getByTestId('thinking-bubble').filter({ hasText: 'CTO' })
  assert.equal(await phoneCto.getAttribute('data-one-line'), null, 'the full bubble has two rows on a phone')
  const phoneParts = await bubbleParts(phoneCto, 'CTO')
  assert.ok(phoneParts.ticker.y >= phoneParts.name.y + phoneParts.name.height,
    'on a phone the ticker sits under the name')
  await phone.page.screenshot({ fullPage: true, path: resolve(screenshots, '08-phone.png') })
  // Only the consumed checkpoint is final. A busy thread can be retried.
  phone.state.continueErrors.push('RUN_BUSY', 'RUN_CHECKPOINT_CONSUMED')
  const phoneNotice = phone.page.getByRole('region', { name: 'Paused run' })
  const phoneContinue = phoneNotice.getByTestId('run-stop-continue')
  const continueBox = await boxOf(phoneContinue)
  assert.ok(continueBox.width >= 44 && continueBox.height >= 44, 'Continue has a 44px touch target')
  await phoneContinue.click()
  await phoneNotice.getByRole('alert').waitFor()
  assert.equal(await phoneContinue.isEnabled(), true)
  assert.deepEqual(phone.state.continues, [RUN_THREAD])
  await phoneContinue.click()
  await phoneNotice.getByRole('status').getByText('Run continued', { exact: true }).waitFor()
  assert.equal(await phoneNotice.getByRole('alert').count(), 0)
  assert.equal(await phoneContinue.count(), 0)
  assert.deepEqual(phone.state.continues, [RUN_THREAD, RUN_THREAD])
  // Keep the header mounted as the selected agent changes. The first
  // agent's run must never appear under the second agent's name.
  const header = phone.page.getByRole('region', { name: 'Agent page' })
  const statusPath = `**/api/v1/agents/${REVIEWER_ID}/status`
  let releaseStatus
  const held = new Promise(done => { releaseStatus = done })
  await phone.page.route(statusPath, async route => {
    await held
    await route.fulfill({ json: { data: {
      agentId: REVIEWER_ID, status: 'thinking', currentRunId: RUN_REVIEWER, activeSubAgents: [],
      lastActivityAt: '2026-09-23T09:00:00.000Z', since: '2026-09-23T09:00:00.000Z',
    } } })
  })
  const reading = phone.page.waitForRequest(statusPath)
  await phone.page.evaluate(id => window.__runStopFixture.selectAgent(id), REVIEWER_ID)
  await reading
  await header.getByRole('heading', { name: 'Reviewer' }).waitFor()
  try {
    assert.equal(await header.getByTestId('run-stop').count(), 0, 'no stale Stop while the second agent loads')
  } finally { releaseStatus() }
  const cancelled = phone.page.waitForResponse(`**/api/v1/agents/runs/${RUN_REVIEWER}/cancel`)
  await header.getByRole('button', { name: 'Stop Reviewer', exact: true }).click()
  await cancelled
  await header.getByText('Stopping…', { exact: true }).waitFor()
  assert.deepEqual(phone.state.cancels, [RUN_REVIEWER], 'only the newly selected agent receives Stop')
  assert.equal(await phone.page.getByText('Something went wrong', { exact: true }).count(), 0,
    'neither a busy thread nor an already continued run raises a second failure toast')
  assert.deepEqual(phone.errors, [])
  await phone.context.close()

  console.log(`Run stop proofs passed; screenshots: ${screenshots}`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
