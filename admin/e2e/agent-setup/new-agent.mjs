import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import {
  PREFERENCES,
  SETTLE_MS,
  checkedLevel,
  chooseCreationMode,
  creationMode,
  expectEventually,
  fixtureState,
  levelCards,
  pressHeaderAction,
  settle,
  waitForWrites,
  webSwitch,
  writesTo,
} from './harness.mjs'

/**
 * New agent (docs/plans/2026-10-05-agent-setup-modes.md → "New agent", "The
 * level cards" and Verification cases 1–5) as it has been since New agent
 * became two modes over one draft: Create, a conversation with the Agent
 * Designer beside the draft it fills, and Advanced, the same draft as grouped
 * fields. Which mode it lands on and when the choice is remembered, the level
 * cards and what they say credits buy, what Create agent posts, the Designer
 * drafting the whole agent from the first message (and Stop, and a refusal),
 * and Advanced without usable levels.
 */

const DESCRIPTION = 'Answer customers\' questions about delivery times, and hand over to a person when an order has gone missing.'
const FOOTNOTE = 'Estimates for typical work at today\'s model prices. What an agent actually uses depends on the work.'
const WEB_TOOLS_OFF = { http_fetch: false, web_fetch: false, web_search: false }

const chatInput = (page) => page.getByPlaceholder('Describe your agent…')
const draftSummary = (page) => page.getByTestId('agent-draft-summary')
// The draft sits beside the conversation on a wide layout only; on a phone
// the conversation has the screen, and Advanced is where the draft is read.
const draftShown = async (page) => draftSummary(page).isVisible()

/** Advanced, with the description written. */
const describe = async (page) => {
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  await page.locator('#agent-system-prompt').fill(DESCRIPTION)
}

/** The first message to the Agent Designer, from Create. */
const tellDesigner = async (page) => {
  await chatInput(page).waitFor({ timeout: SETTLE_MS })
  await chatInput(page).fill(DESCRIPTION)
  await page.getByRole('button', { exact: true, name: 'Send' }).click()
}

/** The described agent opens in chat; a failed open retries that same saved agent. */
export const createdConversationCases = async (harness) => {
  for (const fail of [false, true]) {
    const page = await harness.open(`scenario=new&navigation=1&mode=create${fail ? '&conversation=fail' : ''}`)
    await tellDesigner(page)
    await page.getByText(/^I chose Medium/).waitFor({ timeout: SETTLE_MS })
    await pressHeaderAction(page, 'Create agent')
    await waitForWrites(page, '/api/v1/agents', 1)
    if (fail) {
      await page.getByRole('alert').filter({ hasText: 'Delivery Helper was created' }).waitFor()
      assert.equal(await page.getByTestId('navigation-created-agent').count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Create agent', exact: true }).count(), 0)
      assert.equal(await page.evaluate(() => window.__agentSetupRouter.state.location.pathname), '/admin/agents/new')
      await harness.shoot(page, 'created-conversation-retry')
      await page.evaluate(() => { window.__modelAccountFixture.failConversation = false })
      await pressHeaderAction(page, 'Open conversation')
    }
    await page.getByTestId('agent-session-home').waitFor({ timeout: SETTLE_MS })
    assert.match(await page.evaluate(() => window.__agentSetupRouter.state.location.pathname), /^\/channels\/[^/]+$/)
    assert.equal((await writesTo(page, '/api/v1/agents', 'POST')).length, 1, 'retry never creates another agent')
    assert.equal(await page.evaluate(() => window.__modelAccountFixture.conversationAttempts), fail ? 2 : 1)
    assert.equal(await page.getByTestId('navigation-created-agent').count(), 0)
    await harness.shoot(page, fail ? 'created-conversation-recovered' : 'created-conversation')
    await harness.close(page)
  }
}

/** Case 1: the landing mode, the preference written once per change, and one draft under both. */
const landing = async (harness) => {
  const page = await harness.open('scenario=new')
  await chatInput(page).waitFor({ timeout: SETTLE_MS })
  assert.equal(await creationMode(page), 'create', 'New agent lands on Create')
  if (await draftShown(page)) {
    await draftSummary(page).getByText('Describe the agent and its draft fills in here.', { exact: true }).waitFor()
  }
  await harness.shoot(page, 'new-create')

  await chooseCreationMode(page, 'configure')
  await page.locator('#agent-name').waitFor({ timeout: SETTLE_MS })
  let writes = await waitForWrites(page, PREFERENCES, 1)
  assert.deepEqual(writes.map((write) => write.body), [{ agentSetupMode: 'advanced' }])
  await harness.shoot(page, 'new-advanced')

  // The draft is one form under both: what was typed in Advanced is the draft
  // Create shows, and it is still there on the way back.
  await page.locator('#agent-system-prompt').fill(DESCRIPTION)
  await chooseCreationMode(page, 'create')
  writes = await waitForWrites(page, PREFERENCES, 2)
  assert.deepEqual(writes.at(-1)?.body, { agentSetupMode: 'simple' })
  if (await draftShown(page)) await draftSummary(page).getByText('Untitled agent', { exact: true }).first().waitFor()
  await chooseCreationMode(page, 'create')
  await settle(page)
  assert.equal((await writesTo(page, PREFERENCES)).length, 2, 'the mode already chosen writes nothing')
  await chooseCreationMode(page, 'configure')
  assert.equal(await page.locator('#agent-system-prompt').inputValue(), DESCRIPTION)
  await harness.close(page)

  const remembered = await harness.open('scenario=new&pref=advanced')
  await remembered.locator('#agent-name').waitFor({ timeout: SETTLE_MS })
  assert.equal(await creationMode(remembered), 'configure', 'Advanced, for a person who last used it')
  assert.equal((await writesTo(remembered, PREFERENCES)).length, 0, 'landing writes nothing')
  await harness.close(remembered)

  const addressed = await harness.open('scenario=new&pref=advanced&mode=create')
  await expectEventually(() => creationMode(addressed), 'create',
    '?mode=create is the conversation, whatever was last used')
  await harness.close(addressed)
}

/** Case 2: the cards in level order, each with what credits buy on it, and the footnote. */
const cards = async (harness) => {
  const three = await harness.open('scenario=new&mode=configure')
  await three.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.deepEqual(await levelCards(three), [
    { estimate: '10,000 credits ≈ 12,000 replies or 540 longer tasks', level: 'low', suggested: false },
    { estimate: '10,000 credits ≈ 2,400 replies or 100 longer tasks', level: 'medium', suggested: false },
    { estimate: '10,000 credits ≈ 230 replies or 10 longer tasks', level: 'high', suggested: false },
  ])
  await three.getByText(FOOTNOTE, { exact: true }).waitFor()
  await three.getByTestId('agent-capability-level-medium').getByText('Runs on GPT-5 mini · OpenAI').waitFor()
  // Real radios, one arrow-key stop: the group moves with the arrows.
  await three.getByTestId('agent-capability-level-low').locator('input').focus()
  await three.keyboard.press('ArrowRight')
  assert.equal(await checkedLevel(three), 'medium', 'the arrow keys move between levels')
  await harness.close(three)

  const five = await harness.open('scenario=new&mode=configure&levels=five')
  await five.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  const fiveCards = await levelCards(five)
  assert.deepEqual(fiveCards.map((card) => card.level), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(fiveCards[3]?.estimate, '10,000 credits ≈ 46 replies or 2 longer tasks')
  assert.equal(fiveCards[4]?.estimate, null, 'a model with no published price prints no line')
  await five.getByTestId('agent-capability-level-xhigh').getByText('Extra high', { exact: true }).waitFor()
  await five.getByText(FOOTNOTE, { exact: true }).waitFor()
  await harness.shoot(five, 'new-advanced-five-levels')
  await harness.close(five)

  const bare = await harness.open('scenario=new&mode=configure&levels=bare')
  await bare.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.deepEqual((await levelCards(bare)).map((card) => card.estimate), [null, null, null])
  assert.equal(await bare.getByText(FOOTNOTE, { exact: true }).count(), 0, 'no estimate, no footnote')
  await harness.shoot(bare, 'new-advanced-no-conversion')
  await harness.close(bare)
}

/** Case 3: Create agent posts the chosen level, never a model, and the web answer as tool policy. */
const create = async (harness) => {
  for (const web of [false, true]) {
    const page = await harness.open('scenario=new&mode=configure')
    await describe(page)
    assert.equal(await checkedLevel(page), 'medium', 'a new agent starts on the default level')
    await page.locator('#agent-name').fill('Delivery Helper')
    await page.getByTestId('agent-capability-level-high').click()
    assert.equal(await checkedLevel(page), 'high')
    assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'true', 'the web starts on')
    if (!web) {
      await webSwitch(page).click()
      assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'false')
      await harness.shoot(page, 'new-advanced-filled')
    }
    await pressHeaderAction(page, 'Create agent')
    const [created] = await waitForWrites(page, '/api/v1/agents', 1)
    assert.equal(created.method, 'POST')
    assert.equal(created.body.modelTier, 'high')
    assert.equal('model' in created.body, false, 'a level is posted without a model')
    assert.equal('provider' in created.body, false, 'a level is posted without a provider')
    assert.equal(created.body.name, 'Delivery Helper')
    assert.equal(created.body.systemPrompt, DESCRIPTION)
    if (web) {
      const policy = created.body.toolPolicy ?? {}
      for (const key of Object.keys(WEB_TOOLS_OFF)) assert.equal(key in policy, false, `web on posts no ${key}`)
    } else {
      assert.deepEqual(created.body.toolPolicy, WEB_TOOLS_OFF)
    }
    await harness.close(page)
  }
}

const INSTRUCTIONS_START = 'You answer customers\' questions about delivery times for Kilo Mayo.'

/**
 * Case 4: the Agent Designer drafts the whole agent from the first message —
 * the request it is sent, the draft beside the conversation, the same draft
 * as fields — and Stop, and a refusal with a way on.
 */
const designer = async (harness) => {
  const page = await harness.open('scenario=new')
  await tellDesigner(page)
  await page.getByText(/^I chose Medium/).waitFor({ timeout: SETTLE_MS })
  const shown = await draftShown(page)
  if (shown) {
    const summary = draftSummary(page)
    await summary.getByText('Delivery Helper', { exact: true }).waitFor({ timeout: SETTLE_MS })
    await summary.getByText('Customer support', { exact: true }).waitFor()
    await summary.getByText('No web access', { exact: true }).waitFor()
  }

  const { designerRequests } = await fixtureState(page)
  assert.equal(designerRequests.length, 1)
  const [request] = designerRequests
  assert.equal(request.quickSetup, true, 'the first message drafts the whole agent')
  assert.deepEqual(request.availableModels.map((option) => [option.provider, option.model]), [
    ['nessie/tier', 'low'],
    ['nessie/tier', 'medium'],
    ['nessie/tier', 'high'],
  ], 'the levels, cheapest first')
  assert.equal(request.messages.at(-1).content, DESCRIPTION)
  await harness.shoot(page, 'new-create-drafted')

  // Advanced is the same draft, as fields: Edit details beside the draft, the strip on a phone.
  if (shown) {
    await draftSummary(page).getByRole('button', { exact: true, name: 'Edit details' }).click()
    await expectEventually(() => creationMode(page), 'configure', 'Edit details opens Advanced')
  } else {
    await chooseCreationMode(page, 'configure')
  }
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.equal(await page.locator('#agent-name').inputValue(), 'Delivery Helper')
  assert.equal(await page.locator('#agent-role').inputValue(), 'Customer support')
  assert.ok((await page.locator('#agent-system-prompt').inputValue()).startsWith(INSTRUCTIONS_START))
  assert.equal(await checkedLevel(page), 'medium')
  assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'false')
  await harness.shoot(page, 'new-advanced-drafted')
  await harness.close(page)

  // The slow Designer names the agent, then holds until stopped.
  const slow = await harness.open('scenario=new&designer=slow')
  await tellDesigner(slow)
  const stop = slow.getByRole('button', { exact: true, name: 'Stop' })
  await stop.waitFor({ timeout: SETTLE_MS })
  await slow.waitForTimeout(1_500)
  await stop.click()
  await slow.getByRole('button', { exact: true, name: 'Send' }).waitFor({ timeout: SETTLE_MS })
  await settle(slow)
  assert.equal(await chatInput(slow).isDisabled(), false, 'it can be asked again')
  await chooseCreationMode(slow, 'configure')
  assert.equal(await slow.locator('#agent-name').inputValue(), 'Delivery Helper', 'what arrived before Stop stays')
  assert.notEqual(await slow.locator('#agent-role').inputValue(), 'Customer support', 'nothing more arrives after Stop')
  await harness.close(slow)

  await designerCreditCases(harness)
}

/** Real Designer and shared recovery notice, with a synthetic 402 and capability read. */
export const designerCreditCases = async (harness) => {
  const copy = new URL('../../src/i18n/locales/en-GB/billing.json', import.meta.url)
  const { recovery } = JSON.parse(await readFile(copy, 'utf8'))
  for (const member of [false, true]) {
    const page = await harness.open(`scenario=new&designer=no-credits&super=0${member ? '&billing=member' : ''}`)
    await tellDesigner(page)
    const create = page.locator('#agent-creation-mode-tabpanel-create')
    const notice = create.getByTestId('billing-recovery')
    await notice.getByText(recovery.creditsExhausted, { exact: true }).waitFor({ timeout: SETTLE_MS })
    assert.equal(await notice.count(), 1)
    const askAdmin = notice.getByText(recovery.member, { exact: true })
    if (member) {
      await askAdmin.waitFor()
      assert.equal(await notice.getByRole('link').count(), 0)
    } else {
      const manage = notice.getByRole('link', { name: recovery.manage, exact: true })
      await manage.waitFor()
      assert.equal(await manage.getAttribute('href'), '/admin/billing')
      assert.equal(await askAdmin.count(), 0)
    }
    await harness.shoot(page, member ? 'new-create-no-credits-member' : 'new-create-no-credits')
    await create.getByRole('button', { exact: true, name: 'Configure manually' }).click()
    await expectEventually(() => creationMode(page), 'configure', 'a refusal leaves the fields as the way on')
    await page.locator('#agent-name').waitFor()
    assert.equal((await fixtureState(page)).designerRequests.length, 1)
    assert.deepEqual(await writesTo(page, '/api/v1/agents', 'POST'), [])
    await harness.close(page)
  }
}

/** Case 5: this Nessie has no model for where the team's models may run. */
const withoutLevels = async (harness) => {
  const none = await harness.open('scenario=new&mode=configure&levels=none')
  await none.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(await none.locator('[data-testid^="agent-capability-level-"]').count(), 0)
  // With no card to offer, the ordinary model field stands in — it still
  // lists a person's own models — never a Custom card nobody chose.
  assert.equal(await none.getByTestId('agent-capability-custom').count(), 0)
  await none.getByText(
    'No models are set up for European Union only, where this team’s models run. '
      + 'Choose one of your own models, or ask an owner or admin to choose another place.',
  )
    .waitFor({ timeout: SETTLE_MS })
  const doorway = none.getByTestId('agent-capability-doorway')
  assert.equal(
    await doorway.getByRole('link', { name: 'Set up the models' }).getAttribute('href'),
    '/admin/advanced/models',
  )
  await harness.shoot(none, 'new-advanced-no-levels')
  await harness.close(none)

  // An organisation admin who does not run the installation is sent to where models run.
  const admin = await harness.open('scenario=new&mode=configure&levels=none&super=0')
  await admin.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(
    await admin.getByTestId('agent-capability-doorway').getByRole('link', { name: 'Choose where models run' }).getAttribute('href'),
    '/admin/models',
  )
  await harness.close(admin)
}

export const restoredToolChoices = async (harness) => {
  const page = await harness.open('scenario=new&mode=configure')
  await page.locator('#agent-name').fill('Timetable reader')
  await page.getByTestId('agent-capability-level-high').click()
  await webSwitch(page).click()
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => {
    if (!key.endsWith(':draft:agent-designer:new')) return false
    const draft = JSON.parse(localStorage.getItem(key))
    return draft.name === 'Timetable reader' && draft.tools.web_search === false
  }))

  const restored = new URL(page.url())
  restored.searchParams.set('tools-error', 'once')
  await page.goto(restored.href)
  // ScreenHeader uses the blocking reason as the disabled action's accessible name.
  const blocked = page.getByRole('button', { name: 'Tools could not be loaded.', exact: true })
  const createButton = page.getByRole('button', { name: 'Create agent', exact: true })
  const assertBlocked = async () => {
    await blocked.waitFor()
    assert.equal(await blocked.getAttribute('data-page-header-action'), 'create-agent')
    assert.equal(await blocked.isDisabled(), true)
    assert.equal(await createButton.count(), 0)
    assert.deepEqual(await writesTo(page, '/api/v1/agents', 'POST'), [])
  }
  await assertBlocked()
  assert.equal(await page.locator('#agent-name').inputValue(), 'Timetable reader')
  await chooseCreationMode(page, 'create')
  await assertBlocked()
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await retry.click()
  await createButton.waitFor()
  assert.equal(await createButton.isEnabled(), true)
  assert.equal(await retry.count(), 0)
  await chooseCreationMode(page, 'configure')
  await webSwitch(page).waitFor()
  assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'false')
  assert.deepEqual((await fixtureState(page)).toolReads, { builtins: 2, registry: 1 })
  assert.deepEqual(await writesTo(page, '/api/v1/agents', 'POST'), [], 'Retry only reads the missing tools')
  await pressHeaderAction(page, 'Create agent')
  assert.deepEqual(await waitForWrites(page, '/api/v1/agents', 1), [{
    method: 'POST', path: '/api/v1/agents',
    body: {
      contextStrategy: 'standard', effort: 'medium', modelTier: 'high', name: 'Timetable reader',
      role: 'assistant', speakingStyle: null, thinking: null, todosEnabled: false,
      toolPolicy: WEB_TOOLS_OFF, visibility: 'team', voiceName: null,
    },
  }])
  await harness.close(page)
}

export const newAgentCases = async (harness) => {
  await landing(harness)
  await cards(harness)
  await create(harness)
  await restoredToolChoices(harness)
  await designer(harness)
  await withoutLevels(harness)
}
