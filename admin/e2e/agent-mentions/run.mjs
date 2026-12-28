import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidenceRoot = process.env.NESSIE_AGENT_MENTIONS_ARTIFACTS_DIR
  ?? '/private/tmp/nessie-agent-mentions'
const screenshots = resolve(evidenceRoot)
const fixtureUrl = `${ADMIN_URL}/e2e/agent-mentions/index.html`
const channelId = '50000000-0000-4000-8000-000000000001'
const threadId = '50000000-0000-4000-8000-000000000002'
const agentId = '50000000-0000-4000-8000-000000000003'
const triggerMessageId = '50000000-0000-4000-8000-000000000004'
const admin = await startAdmin({ reuseExisting: false })
let browser
let context
let page
const errors = []

const fixtureState = async () => page.evaluate(() => window.__agentMentionsFixture.readState())
const editor = () => page.locator('form.admin-compose [contenteditable="true"]').last()

const resetScenario = async (url = fixtureUrl) => {
  if (page.url() === 'about:blank') {
    await page.goto(fixtureUrl, { timeout: 120_000, waitUntil: 'domcontentloaded' })
  }
  await page.evaluate(() => localStorage.clear())
  await page.goto(url, { timeout: 120_000, waitUntil: 'domcontentloaded' })
  await page.locator('form.admin-compose [contenteditable="true"]').last().waitFor()
}

const enterMentionedMessage = async (text) => {
  const input = editor()
  await input.fill('@Project')
  await page.getByRole('button').filter({ hasText: 'Project Manager' }).click()
  await input.press('End')
  await input.pressSequentially(text)
  assert.match((await input.innerText()).trim(), /@Project Manager/)
}

const sendMentionedMessage = async (text) => {
  await enterMentionedMessage(text)
  await editor().press('Enter')
  await page.waitForFunction(() => window.__agentMentionsFixture.readState().messageRequests.length === 1)
}

const capture = async (name) => {
  await page.setViewportSize({ height: 900, width: 1280 })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  await page.screenshot({ fullPage: false, path: join(screenshots, `${name}-desktop.png`), scale: 'css' })
  await page.setViewportSize({ height: 844, width: 390 })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  await page.screenshot({ fullPage: false, path: join(screenshots, `${name}-phone.png`), scale: 'css' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `${name} layout overflows at phone width`)
}

try {
  await mkdir(screenshots, { recursive: true })
  browser = await launchBrowser()
  context = await browser.newContext({
    deviceScaleFactor: 1,
    hasTouch: true,
    locale: 'en-GB',
    viewport: { height: 900, width: 1280 },
  })
  page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(120_000)
  page.on('pageerror', (error) => errors.push(String(error)))
  await resetScenario()

  // A draft saved before any attempt has only the editor's picked tags to identify its audience.
  await enterMentionedMessage(' Děkuju za kontrolu')
  await page.waitForFunction(() => Object.entries(localStorage).some(([key, value]) =>
    key.includes(':draft:composer:') && value.includes('Děkuju za kontrolu')))
  await page.reload()
  await editor().locator('[data-mention-type="agent"]').waitFor()
  await editor().press('Enter')
  await page.getByText(/@Project Manager isn’t in #sales/).waitFor()
  const reopened = await fixtureState()
  assert.deepEqual(reopened.messageRequests[0]?.body.agentMentions, [{ type: 'agent', agentId }])
  assert.equal(reopened.agentBindingRequests.length, 0)
  await resetScenario()

  // A structured @mention is posted first. The server's accepted response
  // surfaces the unbound agent as an invitation; no channel binding is sent
  // until the person chooses the explicit action.
  await sendMentionedMessage(' Please review this sales forecast')
  const firstSend = await fixtureState()
  assert.equal(firstSend.acceptedCount, 1)
  assert.equal(firstSend.messageRequests[0]?.path, `/api/v1/messaging/threads/${threadId}/messages`)
  assert.deepEqual(firstSend.messageRequests[0]?.body.agentMentions, [{ type: 'agent', agentId }])
  assert.equal(firstSend.agentBindingRequests.length, 0, 'mentioning does not bind the agent')
  assert.match(String(firstSend.messageRequests[0]?.body.content), /Please review this sales forecast/)
  const prompt = page.getByText(/@Project Manager isn’t in #sales/)
  await prompt.waitFor()
  await page.waitForFunction(() =>
    document.querySelector('form.admin-compose [contenteditable="true"]')?.textContent?.trim() === '')
  assert.equal((await editor().innerText()).trim(), '', 'the accepted message clears its draft')
  await capture('pending-invitation')

  // Dismissal is a real choice to leave the channel as it is.
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await prompt.waitFor({ state: 'detached' })
  assert.equal((await fixtureState()).agentBindingRequests.length, 0,
    'dismissing an invitation sends no binding request')

  // The explicit invitation uses the exact accepted message as its trigger.
  await resetScenario()
  await sendMentionedMessage(' Please check this customer note')
  const acceptancePrompt = page.getByText(/@Project Manager isn’t in #sales/)
  await acceptancePrompt.waitFor()
  assert.equal((await fixtureState()).agentBindingRequests.length, 0)
  await page.getByRole('button', { name: /Add to #sales/ }).click()
  await page.waitForFunction(() => window.__agentMentionsFixture.readState().agentBindingRequests.length === 1)
  const accepted = await fixtureState()
  assert.equal(accepted.agentBindingRequests[0]?.path, `/api/v1/agents/${agentId}/bindings`)
  assert.deepEqual(accepted.agentBindingRequests[0]?.body, { channelId, triggerMessageId })
  await acceptancePrompt.waitFor({ state: 'detached' })
  assert.equal(accepted.messageRequests.length, 1, 'inviting does not send a duplicate message')

  // Two prompts must share one pending action, and read the room's current permission.
  await resetScenario(fixtureUrl + '?pair=1')
  await enterMentionedMessage(' @Review')
  await page.getByRole('button').filter({ hasText: 'Review Helper' }).click()
  await editor().press('End')
  await editor().pressSequentially(' Please check both drafts')
  await editor().press('Enter')
  const salesActions = page.getByRole('button', { name: /Add to #sales/ })
  await salesActions.nth(1).waitFor()
  await page.evaluate(() => window.__agentMentionsFixture.setCanManageAgents(false))
  await page.getByText(/Ask an organisation admin to add Review Helper/).waitFor()
  assert.equal(await salesActions.count(), 0)
  await page.evaluate(() => {
    window.__agentMentionsFixture.setCanManageAgents(true)
    window.__agentMentionsFixture.setNextBindingRefusal({ code: 'POLICY_DENIED', status: 403 })
  })
  await salesActions.first().click()
  const inviting = page.getByRole('button', { name: 'Inviting…', exact: true })
  await inviting.waitFor()
  assert.equal(await salesActions.isDisabled(), true, 'the second invitation waits for the first')
  assert.equal((await fixtureState()).agentBindingRequests.length, 1)

  // The old room's refusal must not fail or unlock a later invitation to the same agent.
  await page.evaluate(() => window.__agentMentionsFixture.openOtherChannel())
  await page.getByRole('heading', { name: 'Review channel' }).waitFor()
  await inviting.waitFor({ state: 'detached' })
  await enterMentionedMessage(' Check this one too')
  await editor().press('Enter')
  await page.getByRole('button', { name: /Add to #review/ }).click()
  await inviting.waitFor()
  await page.waitForFunction(() => window.__agentMentionsFixture.readState().agentBindingRequests.length === 2)
  await page.evaluate(() => window.__agentMentionsFixture.releaseBinding())
  await page.waitForFunction(() => window.__agentMentionsFixture.pendingWrites() === 1)
  assert.equal(await inviting.isDisabled(), true)
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.evaluate(() => window.__agentMentionsFixture.releaseBinding())
  await inviting.waitFor({ state: 'detached' })
  await page.getByText(/@Project Manager isn’t in #review/).waitFor({ state: 'detached' })
  const switched = await fixtureState()
  assert.equal(switched.messageRequests.length, 2)
  assert.deepEqual(switched.agentBindingRequests.map(request => request.body), [
    { channelId, triggerMessageId },
    { channelId: '50000000-0000-4000-8000-000000000010', triggerMessageId: '50000000-0000-4000-8000-000000000013' },
  ])

  // A definitive API refusal shows the specific mention guidance and keeps
  // the structured draft editable for a correction and retry.
  await resetScenario()
  await page.evaluate(() => window.__agentMentionsFixture.setNextMessageRefusal({
    code: 'INVALID_AGENT_MENTION', status: 400,
  }))
  const refusedText = ' Please check this restricted channel'
  await enterMentionedMessage(refusedText)
  const refusedDraft = (await editor().innerText()).trim()
  await editor().press('Enter')
  await page.waitForFunction(() => window.__agentMentionsFixture.readState().messageRequests.length === 1)
  await page.getByRole('alert').filter({
    hasText: 'Message not sent. This agent isn’t available in this channel. Remove the mention or choose another agent.',
  }).waitFor()
  assert.equal((await editor().innerText()).trim(), refusedDraft, 'the refused draft remains in the composer')
  assert.equal((await fixtureState()).agentBindingRequests.length, 0)
  await capture('mention-refusal-draft-preserved')
  await editor().press('Enter')
  await page.waitForFunction(() => window.__agentMentionsFixture.readState().messageRequests.length === 2)
  const retriedState = await fixtureState()
  assert.deepEqual(retriedState.messageRequests[1]?.body.agentMentions, [{ type: 'agent', agentId }],
    'retry keeps the structured agent address, not just the visible name')
  assert.equal(retriedState.messageRequests[1]?.body.content, retriedState.messageRequests[0]?.body.content)
  await page.getByText(/@Project Manager isn’t in #sales/).waitFor()
  assert.equal((await editor().innerText()).trim(), '', 'a successful retry clears the restored draft')

  // A channel binding refusal names why. The invitation stays available and
  // no successful state is shown until policy permits the action.
  await resetScenario()
  await sendMentionedMessage(' Please add the sales forecast agent')
  const failurePrompt = page.getByText(/@Project Manager isn’t in #sales/)
  await failurePrompt.waitFor()
  await page.evaluate(() => window.__agentMentionsFixture.setNextBindingRefusal({
    code: 'POLICY_DENIED', status: 403,
  }))
  await page.getByRole('button', { name: /Add to #sales/ }).click()
  await page.getByRole('alert').filter({
    hasText: 'Nessie’s policy does not allow this agent in this channel.',
  }).waitFor()
  assert.equal((await fixtureState()).agentBindingRequests.length, 1)
  await failurePrompt.waitFor()
  await capture('binding-refusal-reason')

  // A channel member without organisation-admin standing gets the required
  // next step, and cannot be offered a button that would return 403.
  await resetScenario()
  await page.evaluate(() => window.__agentMentionsFixture.setCanManageAgents(false))
  await sendMentionedMessage(' Please invite the sales forecast agent')
  const askAdmin = page.getByText('Ask an organisation admin to add Project Manager to #sales.', { exact: true })
  await askAdmin.waitFor()
  assert.equal(await page.getByRole('button', { name: /Add to #sales/ }).count(), 0)
  assert.equal((await fixtureState()).agentBindingRequests.length, 0)
  await capture('non-admin-ask-admin')
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  assert.equal((await fixtureState()).agentBindingRequests.length, 0)

  await resetScenario(fixtureUrl + '?dm=1')
  await sendMentionedMessage(' Prosím zkontroluj rozpočet')
  const sent = (await fixtureState()).messageRequests[0]?.body
  assert.deepEqual(sent.agentMentions, [{ type: 'agent', agentId }])
  assert.deepEqual(sent.channelMentionUserIds, [], 'only the picked agent receives the mention in a group DM')
  assert.equal((await fixtureState()).agentBindingRequests.length, 0)

  assert.deepEqual(errors, [])
  console.log(`Agent mention browser checks passed. Screenshots: ${screenshots}`)
} catch (error) {
  await page?.screenshot({
    fullPage: false,
    path: join(screenshots, 'failure.png'),
    scale: 'css',
  }).catch(() => undefined)
  console.error('Agent mention browser errors:', errors)
  console.error(admin.output())
  throw error
} finally {
  await context?.close()
  await browser?.close()
  await stopProcess(admin)
}
