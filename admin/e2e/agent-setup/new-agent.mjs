import assert from 'node:assert/strict'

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

const chatInput = (page) => page.getByPlaceholder('Describe the job…')
const draftSummary = (page) => page.getByTestId('agent-draft-summary')
// The draft sits beside the conversation on a wide layout only; on a phone
// the conversation has the screen, and Advanced is where the draft is read.
/**
 * Whether the whole draft is drawn beside the conversation. Below 64rem the
 * panel shows only its who-it-works-for picker, above the conversation, once
 * there is a draft — so its label, not the panel, says which layout this is.
 */
const draftShown = async (page) => draftSummary(page).locator('.agent-draft-summary-label').isVisible()

/** Advanced, with the description written. */
const describe = async (page) => {
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  await page.locator('#agent-system-prompt').fill(DESCRIPTION)
}

/** The first message to the Head of HR, from Describe the job. */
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
    await pressHeaderAction(page, 'Hire')
    await waitForWrites(page, '/api/agents', 1)
    if (fail) {
      await page.getByRole('alert').filter({ hasText: 'Delivery Helper was created' }).waitFor()
      assert.equal(await page.getByTestId('navigation-created-agent').count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Hire', exact: true }).count(), 0)
      assert.equal(await page.evaluate(() => window.__agentSetupRouter.state.location.pathname), '/admin/agents/new')
      await harness.shoot(page, 'created-conversation-retry')
      await page.evaluate(() => { window.__modelAccountFixture.failConversation = false })
      await pressHeaderAction(page, 'Open conversation')
    }
    await page.getByTestId('agent-session-home').waitFor({ timeout: SETTLE_MS })
    assert.match(await page.evaluate(() => window.__agentSetupRouter.state.location.pathname), /^\/channels\/[^/]+$/)
    assert.equal((await writesTo(page, '/api/agents', 'POST')).length, 1, 'retry never creates another agent')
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
  assert.equal(await creationMode(page), 'create', 'Hire an agent lands on Describe the job')
  if (await draftShown(page)) {
    await draftSummary(page).getByText('Tell the Head of HR about the job. Your new agent appears here.', { exact: true }).waitFor()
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

/** Case 3: Hire posts the chosen level, never a model, and the web answer as tool policy. */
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
    await pressHeaderAction(page, 'Hire')
    const [created] = await waitForWrites(page, '/api/agents', 1)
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
 * Case 4: the Head of HR drafts the whole agent from the first message —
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
  } else {
    // A phone keeps only the picker, above the conversation it does not crowd.
    assert.equal(await draftSummary(page).getByText('Delivery Helper', { exact: true }).isVisible(), false)
    const panel = await draftSummary(page).boundingBox()
    const conversation = await page.locator('.agent-create-chat-conversation').boundingBox()
    assert.ok(panel && conversation && panel.y + panel.height <= conversation.y + 1, 'the picker sits above the chat')
  }
  // The Head of HR leaves who it works for to the person: chosen here, with Advanced's picker, on every width.
  const hireFor = draftSummary(page).getByRole('group', { exact: true, name: 'Who will Delivery Helper work for?' })
  await hireFor.waitFor({ timeout: SETTLE_MS })
  assert.equal(await hireFor.getByRole('radio', { exact: true, name: 'The whole team' }).getAttribute('aria-checked'),
    'true')
  await hireFor.getByRole('radio', { exact: true, name: 'Just me' }).click()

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
  // The choice made beside the conversation is the draft's, so Advanced shows it.
  assert.equal(await page.getByRole('radio', { exact: true, name: 'Just me' }).getAttribute('aria-checked'), 'true')
  await harness.shoot(page, 'new-advanced-drafted')
  // Hired as chosen above the conversation: the agent works just for the person, on every width.
  await pressHeaderAction(page, 'Hire')
  const [hired] = await waitForWrites(page, '/api/agents', 1)
  assert.equal(hired.method, 'POST')
  assert.equal(hired.body.visibility, 'private', 'Just me hires a private agent')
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

  const refused = await harness.open('scenario=new&designer=no-credits')
  await tellDesigner(refused)
  const notice = refused.locator('#agent-creation-mode-tabpanel-create').getByTestId('billing-recovery')
  await notice.waitFor({ timeout: SETTLE_MS })
  // One out-of-tokens message everywhere (billing:recovery.creditsExhausted); only an org admin is offered billing.
  await notice.getByText('We’ve run out of tokens, so we can’t process AI requests right now. Please top up to continue.')
    .waitFor()
  await harness.shoot(refused, 'new-create-no-credits')
  await refused.getByRole('button', { exact: true, name: 'Configure manually' }).click()
  await expectEventually(() => creationMode(refused), 'configure', 'a refusal leaves the fields as the way on')
  await harness.close(refused)
}

/** Case 5: this Nessie has no model for where the team's models may run. */
const withoutLevels = async (harness) => {
  const none = await harness.open('scenario=new&mode=configure&levels=none')
  await none.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(await none.locator('[data-testid^="agent-capability-level-"]').count(), 0)
  // With no card to offer, the ordinary model field stands in — it still
  // lists a person's own models — never a Custom card nobody chose.
  assert.equal(await none.getByTestId('agent-capability-custom').count(), 0)
  await none.getByText('No model is set up for where this team’s models may run. Choose one of your own models, or ask whoever runs this Nessie.')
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

export const newAgentCases = async (harness) => {
  await landing(harness)
  await cards(harness)
  await create(harness)
  await designer(harness)
  await withoutLevels(harness)
}
