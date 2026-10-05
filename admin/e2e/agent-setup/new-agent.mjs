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
 * level cards" and Verification cases 1–5): which tab it lands on and when the
 * choice is remembered, the level cards and what they say credits buy, what
 * Create posts, Suggest a setup end to end, and Simple without usable levels.
 */

const DESCRIPTION = 'Answer customers\' questions about delivery times, and hand over to a person when an order has gone missing.'
const FOOTNOTE = 'Estimates for typical work at today\'s model prices. What an agent actually uses depends on the work.'
const WEB_TOOLS_OFF = { http_fetch: false, web_fetch: false, web_search: false }

const describe = async (page) => {
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  await page.locator('#agent-system-prompt').fill(DESCRIPTION)
}

/** Case 1: the landing tab, and the preference written once per change and never for Assistant. */
const landing = async (harness) => {
  const page = await harness.open('scenario=new')
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.equal(await creationMode(page), 'simple', 'New agent lands on Simple')
  await harness.shoot(page, 'new-simple')

  await chooseCreationMode(page, 'configure')
  await page.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  let writes = await waitForWrites(page, PREFERENCES, 1)
  assert.deepEqual(writes.map((write) => write.body), [{ agentSetupMode: 'advanced' }])
  await harness.shoot(page, 'new-advanced')

  // The Assistant is a way in, not a setup a person works in: nothing is written.
  await chooseCreationMode(page, 'create')
  await chooseCreationMode(page, 'configure')
  await settle(page)
  assert.equal((await writesTo(page, PREFERENCES)).length, 1, 'Assistant and the setup already chosen write nothing')

  await chooseCreationMode(page, 'simple')
  writes = await waitForWrites(page, PREFERENCES, 2)
  await chooseCreationMode(page, 'simple')
  await settle(page)
  assert.deepEqual((await writesTo(page, PREFERENCES)).map((write) => write.body), [
    { agentSetupMode: 'advanced' },
    { agentSetupMode: 'simple' },
  ])
  // The draft is one form under all three: what was typed is still there.
  await page.locator('#agent-system-prompt').fill(DESCRIPTION)
  await chooseCreationMode(page, 'configure')
  assert.equal(await page.locator('#agent-system-prompt').inputValue(), DESCRIPTION)
  await harness.close(page)

  const remembered = await harness.open('scenario=new&pref=advanced')
  await remembered.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(await creationMode(remembered), 'configure', 'Advanced, for a person who last used it')
  assert.equal((await writesTo(remembered, PREFERENCES)).length, 0, 'landing writes nothing')
  await harness.close(remembered)

  const assistant = await harness.open('scenario=new&mode=create')
  await expectEventually(() => creationMode(assistant), 'create', '?mode=create is the Assistant')
  await harness.close(assistant)
}

/** Case 2: the cards in level order, each with what credits buy on it, and the footnote. */
const cards = async (harness) => {
  const three = await harness.open('scenario=new')
  await three.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.deepEqual(await levelCards(three), [
    { estimate: '10,000 credits ≈ 12,000 replies or 540 longer tasks', level: 1, suggested: false },
    { estimate: '10,000 credits ≈ 2,400 replies or 100 longer tasks', level: 2, suggested: false },
    { estimate: '10,000 credits ≈ 230 replies or 10 longer tasks', level: 3, suggested: false },
  ])
  await three.getByText(FOOTNOTE, { exact: true }).waitFor()
  await three.getByTestId('agent-capability-level-2').getByText('Runs on GPT-5 mini · OpenAI').waitFor()
  // Real radios, one arrow-key stop: the group moves with the arrows.
  await three.getByTestId('agent-capability-level-1').locator('input').focus()
  await three.keyboard.press('ArrowRight')
  assert.equal(await checkedLevel(three), 2, 'the arrow keys move between levels')
  await harness.close(three)

  const five = await harness.open('scenario=new&levels=five')
  await five.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  const fiveCards = await levelCards(five)
  assert.deepEqual(fiveCards.map((card) => card.level), [1, 2, 3, 4, 5])
  assert.equal(fiveCards[3]?.estimate, '10,000 credits ≈ 46 replies or 2 longer tasks')
  assert.equal(fiveCards[4]?.estimate, null, 'a model with no published price prints no line')
  await five.getByTestId('agent-capability-level-4').getByText('Deep work', { exact: true }).waitFor()
  await five.getByText(FOOTNOTE, { exact: true }).waitFor()
  await harness.shoot(five, 'new-simple-five-levels')
  await harness.close(five)

  const bare = await harness.open('scenario=new&levels=bare')
  await bare.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.deepEqual((await levelCards(bare)).map((card) => card.estimate), [null, null, null])
  assert.equal(await bare.getByText(FOOTNOTE, { exact: true }).count(), 0, 'no estimate, no footnote')
  await harness.shoot(bare, 'new-simple-no-conversion')
  await harness.close(bare)
}

/** Case 3: Create posts the chosen level's pair, and the web answer as tool policy. */
const create = async (harness) => {
  for (const web of [false, true]) {
    const page = await harness.open('scenario=new')
    await describe(page)
    assert.equal(await checkedLevel(page), 1, 'a new agent starts on the lowest level offered')
    await page.locator('#agent-name').fill('Delivery Helper')
    await page.getByTestId('agent-capability-level-3').click()
    assert.equal(await checkedLevel(page), 3)
    assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'true', 'the web starts on')
    if (!web) {
      await webSwitch(page).click()
      assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'false')
      await page.getByText('It works only from what it is given and what it can reach in Nessie.').waitFor()
      await harness.shoot(page, 'new-simple-filled')
    }
    await pressHeaderAction(page, 'Create agent')
    const [created] = await waitForWrites(page, '/api/agents', 1)
    assert.equal(created.method, 'POST')
    assert.equal(created.body.model, 'claude-sonnet-5')
    assert.equal(created.body.provider, 'anthropic')
    assert.equal(created.body.modelSubscriptionId, null)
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

/** Case 4: Suggest a setup — the request, the filled form, Suggested, Stop and a refusal. */
const suggest = async (harness) => {
  const page = await harness.open('scenario=new')
  const button = page.getByTestId('agent-suggest-setup')
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.equal(await button.isDisabled(), true, 'nothing to suggest from yet')
  await describe(page)
  await button.click()
  await page.getByRole('button', { exact: true, name: 'Stop' }).waitFor()
  await page.getByText('Setting it up…', { exact: true }).waitFor()
  const note = page.getByTestId('agent-suggest-note')
  await note.waitFor({ timeout: SETTLE_MS })
  assert.match(await note.innerText(), /^I chose Standard/)

  const { designerRequests } = await fixtureState(page)
  assert.equal(designerRequests.length, 1)
  const [request] = designerRequests
  assert.equal(request.quickSetup, true)
  assert.deepEqual(request.availableModels.map((option) => [option.provider, option.model]), [
    ['openai', 'gpt-5-nano'],
    ['openai', 'gpt-5-mini'],
    ['anthropic', 'claude-sonnet-5'],
  ], 'the levels, cheapest first')
  assert.equal(request.messages.at(-1).content, DESCRIPTION)

  assert.equal(await page.locator('#agent-name').inputValue(), 'Delivery Helper')
  assert.equal(await page.locator('#agent-role').inputValue(), 'Customer support')
  assert.ok((await page.locator('#agent-system-prompt').inputValue()).startsWith(INSTRUCTIONS_START))
  assert.equal(await checkedLevel(page), 2)
  assert.equal(await webSwitch(page).getAttribute('aria-checked'), 'false')
  assert.deepEqual((await levelCards(page)).map((card) => card.suggested), [false, true, false])
  await harness.shoot(page, 'new-simple-suggested')

  // The person's own choice wins, and the suggestion stays marked beside it.
  await page.getByTestId('agent-capability-level-3').click()
  assert.equal(await checkedLevel(page), 3)
  assert.deepEqual((await levelCards(page)).map((card) => card.suggested), [false, true, false])
  await harness.close(page)

  const slow = await harness.open('scenario=new&designer=slow')
  await describe(slow)
  const roleBefore = await slow.locator('#agent-role').inputValue()
  await slow.getByTestId('agent-suggest-setup').click()
  await slow.getByText('Setting it up…', { exact: true }).waitFor()
  await expectEventually(() => slow.locator('#agent-name').inputValue(), 'Delivery Helper', 'the run had started')
  await slow.getByRole('button', { exact: true, name: 'Stop' }).click()
  await slow.getByTestId('agent-suggest-setup').waitFor()
  assert.equal(await slow.getByText('Setting it up…', { exact: true }).count(), 0)
  await settle(slow)
  assert.equal(await slow.getByTestId('agent-suggest-note').count(), 0, 'a stopped run leaves no note')
  assert.deepEqual((await levelCards(slow)).map((card) => card.suggested), [false, false, false],
    'a stopped run suggests no level')
  assert.equal(await slow.locator('#agent-system-prompt').inputValue(), DESCRIPTION, 'the description is untouched')
  assert.equal(await slow.locator('#agent-role').inputValue(), roleBefore, 'nothing more arrives after Stop')
  assert.equal(await slow.getByTestId('agent-suggest-setup').isDisabled(), false, 'it can be asked again')
  await harness.close(slow)

  const refused = await harness.open('scenario=new&designer=no-credits')
  await describe(refused)
  await refused.getByTestId('agent-suggest-setup').click()
  // The hidden Assistant panel holds the same conversation, and its refusal too.
  const notice = refused.locator('#agent-creation-mode-tabpanel-simple').getByTestId('billing-recovery')
  await notice.waitFor({ timeout: SETTLE_MS })
  await notice.getByText('There aren’t enough credits for the next reply.').waitFor()
  assert.equal(await refused.getByTestId('agent-suggest-note').count(), 0)
  assert.equal(await refused.getByTestId('agent-suggest-setup').isDisabled(), false)
  await harness.shoot(refused, 'new-simple-no-credits')
  await harness.close(refused)
}

/** Case 5: no levels anywhere, and levels none of whose models may be used here. */
const withoutLevels = async (harness) => {
  const none = await harness.open('scenario=new&levels=none')
  await none.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(await none.getByTestId('agent-capability').count(), 0, 'the model field stands in for the cards')
  const doorway = none.getByTestId('agent-capability-doorway')
  assert.equal(
    await doorway.getByRole('link', { name: 'Set default model levels' }).getAttribute('href'),
    '/admin/advanced/model-levels',
  )
  await harness.shoot(none, 'new-simple-no-levels')
  await harness.close(none)

  // An organisation admin who does not run the installation is sent to AI models.
  const admin = await harness.open('scenario=new&levels=none&super=0')
  await admin.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(
    await admin.getByTestId('agent-capability-doorway').getByRole('link', { name: 'Set them in AI models' }).getAttribute('href'),
    '/admin/models',
  )
  await harness.close(admin)

  const unusable = await harness.open('scenario=new&levels=unusable')
  await unusable.getByText('None of your organisation\'s model choices can be used right now. Ask an administrator.')
    .waitFor({ timeout: SETTLE_MS })
  assert.equal(await unusable.locator('[data-testid^="agent-capability-level-"]').count(), 0)
  // With no card to offer, the ordinary model field stands in — never a
  // Custom card for a model the person did not choose.
  await unusable.locator('#agent-model').waitFor({ timeout: SETTLE_MS })
  assert.equal(await unusable.getByTestId('agent-capability-custom').count(), 0)
  await harness.shoot(unusable, 'new-simple-levels-unusable')
  await harness.close(unusable)
}

export const newAgentCases = async (harness) => {
  await landing(harness)
  await cards(harness)
  await create(harness)
  await suggest(harness)
  await withoutLevels(harness)
}
