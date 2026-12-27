import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * Live sessions over the Dev fixture: what a session asks its owner, how each
 * answer travels, and changes arriving through the activity socket. Pictures
 * of each card are taken by `run.mjs` from `REQUEST_SCREENS`; this module pins
 * the behaviours behind them.
 */

const STUDIO = '11111111-0000-4000-8000-000000000001'
const OWN = 'cccc0001-0000-4000-8000-000000000001'
const SHARED = 'cccc0002-0000-4000-8000-000000000002'
const TENDER = 'cccc0003-0000-4000-8000-000000000003'

export const REQUEST_SCREENS = [
  { headline: 'Run the admin lint', name: 'request-command', query: 'page=watch&requests=command' },
  { headline: 'Edit 3 files', name: 'request-files', query: 'page=watch&requests=files' },
  { headline: 'Use WebFetch', name: 'request-permission', query: 'page=watch&requests=permission' },
  { headline: 'Question 1 of 3', name: 'request-question', query: 'page=watch&requests=question' },
  { headline: 'Add the OpenAI API key', name: 'request-secret', query: 'page=watch&requests=secret' },
  { headline: 'Answer it there', name: 'request-elsewhere', query: 'page=watch&requests=elsewhere&conversation=queue' },
  { headline: 'Studio Mac restarted', name: 'request-settled', open: '4 earlier requests',
    query: 'page=watch&requests=mixed' },
  { headline: 'Only the person who connected', name: 'request-readonly',
    query: 'page=watch&requests=two&conversation=readonly' },
  { headline: 'Input', name: 'list-pending', query: 'state=pending' },
]

const watch = (page, query) => page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=watch&${query}`, { timeout: 90_000 })
const card = (page, id) => page.getByTestId(`dev-request-${id}`)
const delivered = (page) => page.evaluate(() => window.devFixture.delivered)

const checkSessionRefresh = async (page) => {
  const main = page.locator('main')
  const connected = main.getByText('Connected to Studio Mac', { exact: true })
  const text = main.getByText('The focused checks pass.', { exact: false }).first()
  const composer = main.locator('[data-session-composer]')
  const retry = main.getByRole('button', { name: 'Retry', exact: true })
  for (const failure of ['retry', 'gone']) {
    await watch(page, `conversation=managed&viewFailure=${failure}`)
    await retry.waitFor()
    await main.getByText(failure === 'retry' ? 'Could not refresh this session.'
      : 'This session is unavailable or you no longer have permission to view it.').waitFor()
    assert.equal(await connected.count(), 0)
    assert.equal(await composer.count(), 0)
    assert.equal(await main.getByText('Only the person who connected', { exact: false }).count(), 0)
    assert.equal(await text.isVisible(), failure === 'retry')
    await retry.click()
    await connected.waitFor()
    await composer.waitFor()
    await text.waitFor()
    assert.equal(await retry.count(), 0)
    assert.deepEqual(await delivered(page), [])
  }
}

/** Every answer's delivery state, with its picture; a refusal brings the buttons back. */
const checkDelivery = async (page, output, width) => {
  const notices = {
    pending: 'Waiting for Studio Mac to confirm your answer', failed: 'Studio Mac refused your answer',
    outcome_unknown: 'couldn’t confirm that Studio Mac received', expired: 'Your answer expired',
  }
  for (const [state, notice] of Object.entries(notices)) {
    await watch(page, `requests=command&delivery=${state}`)
    await card(page, 'req-command').getByRole('button', { name: 'Approve', exact: true }).click()
    await card(page, 'req-command').getByText(notice, { exact: false }).waitFor()
    await page.screenshot({ fullPage: true, path: resolve(output, `request-delivery-${state}-${width}.png`) })
    const again = await card(page, 'req-command').getByRole('button', { name: 'Approve', exact: true }).count()
    assert.equal(again, state === 'pending' ? 0 : 1,
      `${state}: the buttons ${state === 'pending' ? 'wait for the computer' : 'come back while the request waits'}`)
  }
}

/**
 * Each way Nessie refuses an answer outright: what the card says, and what the
 * page finds once it reads the session again. None offers Retry — the same
 * answer would be refused again.
 */
const REFUSALS = [
  { code: 'EXECUTOR_SESSION_REQUEST_NOT_PENDING', name: 'not-pending', approve: 'gone',
    notice: 'This request had already been answered, cancelled or expired', then: 'Answered in Claude Code on Studio Mac.' },
  { code: 'EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE', name: 'not-answerable', approve: 'gone',
    notice: 'Only Claude Code on Studio Mac can answer this request',
    then: 'Waiting for approval in Claude Code on Studio Mac. Answer it there.' },
  { code: 'EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED', name: 'already-answered', approve: 'enabled',
    notice: 'Another answer to this request is already on its way to Studio Mac' },
  { code: 'EXECUTOR_SESSION_ANSWER_INVALID', name: 'invalid', approve: 'enabled',
    notice: 'That answer doesn’t fit what was asked' },
  { code: 'EXECUTOR_STATE_TRANSITION_INVALID', name: 'offline', approve: 'disabled',
    notice: 'Studio Mac isn’t answering right now', then: 'You can answer when Studio Mac reconnects.' },
]

const checkRefusals = async (page, output, width) => {
  for (const refusal of REFUSALS) {
    await watch(page, `requests=command&refuse=${refusal.code}`)
    const request = card(page, 'req-command')
    await request.getByRole('button', { name: 'Approve', exact: true }).click()
    await request.getByTestId('dev-refusal').getByText(refusal.notice, { exact: false }).waitFor()
    if (refusal.then) await request.getByText(refusal.then, { exact: true }).waitFor({ timeout: 5_000 })
    const approve = request.getByRole('button', { name: 'Approve', exact: true })
    if (refusal.approve === 'gone') assert.equal(await approve.count(), 0, `${refusal.name}: nothing left to press`)
    else await approve.waitFor()
    if (refusal.approve !== 'gone') {
      assert.equal(await approve.isDisabled(), refusal.approve === 'disabled', `${refusal.name}: Approve state`)
    }
    assert.equal(await request.getByRole('button', { name: 'Retry', exact: true }).count(), 0, `${refusal.name}: no Retry`)
    assert.equal(await request.getByText('You approved this.').count(), 0, `${refusal.name}: never claims the answer`)
    await page.screenshot({ fullPage: true, path: resolve(output, `request-refused-${refusal.name}-${width}.png`) })
    if (refusal.approve === 'disabled') {
      // Once the computer answers again, so do the buttons.
      await page.evaluate(() => window.devFixture.reconnectComputer())
      await page.waitForFunction(() => !document.querySelector('[data-testid="dev-request-accept"]')?.disabled)
    }
  }
  // Declining with a message is an answer too: refused, the message stays to send again.
  await watch(page, 'requests=command&refuse=EXECUTOR_SESSION_REQUEST_NOT_PENDING')
  await page.getByLabel('Message', { exact: true }).fill('Run the focused lint for boards instead.')
  await page.getByRole('button', { name: 'Decline and send', exact: true }).click()
  await page.getByTestId('dev-refusal').getByText('This request had already been answered', { exact: false }).waitFor()
  await card(page, 'req-command').getByText('Answered in Claude Code on Studio Mac.', { exact: true }).waitFor()
  assert.equal(await card(page, 'req-command').getByText('You declined this.').count(), 0)
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Run the focused lint for boards instead.')
}

/** Owner and viewer, answerable and held elsewhere: who gets buttons. */
const checkWhoAnswers = async (page) => {
  await watch(page, 'requests=two&conversation=readonly')
  await card(page, 'req-command').waitFor()
  assert.equal(await page.locator('[data-testid^="dev-request-req-"] button').count(), 0,
    'a shared viewer reads the cards without buttons')
  await page.getByText('Only the person who connected Studio Mac can answer requests or send input.',
    { exact: false }).waitFor()
  await watch(page, 'requests=elsewhere&conversation=queue')
  await card(page, 'req-command').getByText('Waiting for approval in Codex on Studio Mac. Answer it there.').waitFor()
  assert.equal(await card(page, 'req-command').locator('button').count(), 0,
    'a request held by its own client has nothing to press here')
  await watch(page, 'requests=command')
  await card(page, 'req-command').getByRole('button', { name: 'Approve', exact: true }).waitFor()
  assert.deepEqual(await card(page, 'req-command').locator('footer button').allInnerTexts(),
    ['Approve', 'Approve for this session', 'Decline', 'Stop the turn'], 'the provider’s own answers, in its order')
}

const checkApproveAndDecline = async (page) => {
  await watch(page, 'requests=command')
  await card(page, 'req-command').getByRole('button', { name: 'Approve', exact: true }).click()
  await card(page, 'req-command').getByText('You approved this.').waitFor({ timeout: 15_000 })
  assert.deepEqual((await delivered(page)).map(({ answer, kind }) => ({ answer, kind })),
    [{ answer: { decision: 'accept', requestId: 'req-command' }, kind: 'answer' }])
  // A message typed while an approval waits declines it, as its next instruction.
  await watch(page, 'requests=command')
  const message = page.getByLabel('Message', { exact: true })
  assert.equal(await message.getAttribute('placeholder'), 'Tell Claude Code what to do instead')
  await message.fill('Run the focused lint for boards instead.')
  await page.getByRole('button', { name: 'Decline and send', exact: true }).click()
  await card(page, 'req-command').getByText('You declined this.').waitFor({ timeout: 15_000 })
  assert.deepEqual((await delivered(page)).map(({ answer }) => answer), [{
    decision: 'decline', feedback: 'Run the focused lint for boards instead.', requestId: 'req-command',
  }])
  assert.equal(await message.inputValue(), '')
  await page.getByRole('button', { name: 'Send', exact: true }).waitFor()
}

const checkQuestions = async (page) => {
  await watch(page, 'requests=question')
  const question = card(page, 'req-question')
  await question.getByText('Question 1 of 3', { exact: false }).waitFor()
  const next = question.getByRole('button', { name: 'Next', exact: true })
  assert.equal(await next.isDisabled(), true, 'a question is answered before the next one')
  await question.getByRole('radio', { name: /Edit name/ }).click()
  await next.click()
  await question.getByText('Question 2 of 3', { exact: false }).waitFor()
  await question.getByRole('checkbox', { name: /Board settings/ }).click()
  await question.getByRole('checkbox', { name: /Agent tools/ }).click()
  await next.click()
  await question.getByText('Question 3 of 3', { exact: false }).waitFor()
  await question.getByRole('button', { name: 'Previous', exact: true }).click()
  assert.equal(await question.getByRole('checkbox', { name: /Agent tools/ }).getAttribute('aria-checked'), 'true',
    'going back keeps what was chosen')
  await next.click()
  const masked = question.locator('input[type="password"]')
  await masked.fill('lin_api_fixture_value')
  await question.getByRole('button', { name: 'Submit', exact: true }).click()
  await question.getByText('Answered.', { exact: true }).waitFor({ timeout: 15_000 })
  assert.deepEqual((await delivered(page))[0].answer, {
    answers: [
      { questionId: 'q-label', values: ['Edit name'] },
      { questionId: 'q-places', values: ['Board settings', 'Agent tools'] },
      { questionId: 'q-token', values: ['lin_api_fixture_value'] },
    ],
    requestId: 'req-question',
  })
  assert.equal((await page.content()).includes('lin_api_fixture_value'), false, 'a masked answer leaves the page')
}

const checkSecret = async (page) => {
  await watch(page, 'requests=secret')
  const secret = card(page, 'req-secret')
  const value = 'sk-fixture-not-a-real-key'
  await secret.locator('input[type="password"]').fill(value)
  await secret.getByRole('button', { name: 'Save to .env.local', exact: true }).click()
  assert.equal((await page.content()).includes(value), false, 'the value is cleared from the page as it is sent')
  await secret.getByText('Saved to .env.local.', { exact: true }).waitFor({ timeout: 15_000 })
  assert.equal((await delivered(page))[0].answer.secret, value, 'and reaches the computer')
  assert.equal((await page.content()).includes(value), false, 'and is never drawn again')
}

/** A lost response is retried as the same answer, never a second one. */
const checkRetry = async (page) => {
  await watch(page, 'requests=command')
  const attempts = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window)
    const ids = []
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      if (String(input).includes('/actions') && init?.method === 'POST') {
        ids.push(JSON.parse(String(init.body)).id)
        if (ids.length === 1) throw new TypeError('Fixture lost the response after dispatch')
      }
      return response
    }
    return ids
  })
  await card(page, 'req-command').getByRole('button', { name: 'Approve', exact: true }).click()
  await card(page, 'req-command').getByRole('alert').getByText('could not be confirmed', { exact: false }).waitFor()
  await card(page, 'req-command').getByRole('button', { name: 'Retry', exact: true }).click()
  await card(page, 'req-command').getByText('You approved this.').waitFor({ timeout: 15_000 })
  const ids = await attempts.jsonValue()
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1], 'retry repeats the same action id')
  await attempts.dispose()
}

/** Changes pushed through the activity socket: the column moves at once, and the owner is told. */
const checkRealtime = async (page, output) => {
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?state=some&live=1`, { timeout: 90_000 })
  const tender = page.getByTestId(`dev-task-claude-${STUDIO}-${TENDER}`)
  await tender.waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1_000)
  const emit = (sessionId, change) =>
    page.evaluate(([id, next]) => window.devFixture.emit(id, next), [sessionId, change])
  const reads = await page.evaluate(() => window.devFixture.listReads)
  await emit(OWN, { status: 'working' })
  await emit(OWN, { status: 'waiting_for_input' })
  await page.getByText('Claude Code is waiting for your next message', { exact: true }).waitFor()
  await emit(TENDER, { requests: 'question' })
  await tender.getByText('Input', { exact: true }).waitFor({ timeout: 5_000 })
  assert.ok(await page.evaluate(() => window.devFixture.listReads) > reads,
    'a live event re-admits the catalog before updating its source rows')
  await emit(SHARED, { requests: 'command' })
  await page.waitForTimeout(1_000)
  assert.equal(await page.getByText('Codex needs your approval').count(), 0, 'a shared session does not interrupt')
  await page.screenshot({ fullPage: true, path: resolve(output, 'live-toast-1280.png') })
  await page.getByRole('button', { name: /has a question for you/ }).click()
  await card(page, 'req-question').waitFor()
  assert.equal(await page.locator('main').getAttribute('data-fixture-path'), `/dev/${STUDIO}/${TENDER}`)
  await emit(TENDER, { requests: 'command' })
  await card(page, 'req-command').waitFor({ timeout: 5_000 })
  await page.waitForTimeout(500)
  assert.equal(await page.getByText('Claude Code needs your approval').count(), 0,
    'nothing is said about the session already on screen')
}

/**
 * A change made while the socket was down is never replayed: the column reads
 * the list again as soon as the socket is back, long before its ten-second
 * fallback would.
 */
const checkReconnect = async (page) => {
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?state=some&live=1`, { timeout: 90_000 })
  const tender = page.getByTestId(`dev-task-claude-${STUDIO}-${TENDER}`)
  await tender.waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1_000)
  const reads = await page.evaluate(() => window.devFixture.listReads)
  await page.evaluate(() => window.devFixture.drop())
  await page.evaluate((id) => window.devFixture.emit(id, { requests: 'secret' }, true), TENDER)
  await tender.getByText('Input', { exact: true }).waitFor({ timeout: 5_000 })
  assert.ok(await page.evaluate(() => window.devFixture.listReads) > reads, 'the reconnect read the list again')
}

export const checkLiveSessions = async (browser, output) => {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await checkWhoAnswers(page)
    await checkApproveAndDecline(page)
    await checkQuestions(page)
    await checkSecret(page)
    await checkRetry(page)
    await checkRealtime(page, output)
    await checkReconnect(page)
    for (const width of [1280, 390]) {
      await page.setViewportSize({ height: 900, width })
      await checkSessionRefresh(page)
      await checkDelivery(page, output, width)
      await checkRefusals(page, output, width)
    }
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
