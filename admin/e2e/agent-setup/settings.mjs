import assert from 'node:assert/strict'

import {
  SETTLE_MS,
  agentWrites,
  checkedLevel,
  expectEventually,
  fixtureState,
  writesTo,
} from './harness.mjs'

/**
 * An agent's Settings tab (docs/plans/2026-10-05-agent-setup-modes.md → "An
 * agent's Settings tab" and Verification cases 6–8) as it has been since it
 * took New agent's Advanced groups: the agent's level, and a model that is no
 * level, saved when it is chosen; the to-dos switch, which saves as it is
 * pressed with nothing else in its write; and the tab a built-in agent or a
 * reader gets, with nothing to change. Nothing on it is a Save button.
 */

const noSaveButton = async (page) => assert.equal(
  await page.getByRole('button', { name: /^Save/ }).count(), 0, 'the tab has no Save button',
)

/** A missing response cannot establish that the stored level is no longer offered. */
const recoverLevels = async (harness) => {
  for (const current of ['level', 'custom']) {
    const page = await harness.open(`scenario=settings&current=${current}&level-error=once`)
    const failure = page.getByText('Could not load model levels.')
    await failure.waitFor({ timeout: SETTLE_MS })
    assert.equal(await page.getByText(/Its model is no longer available/).count(), 0)
    assert.equal(await page.getByText(/No model is set up for where this team/).count(), 0)
    if (current === 'custom') {
      await expectEventually(() => page.locator('#agent-model').inputValue(), 'GPT-5 (ChatGPT Plus) (gpt-5)',
        'the independently loaded private model stays selected')
    }
    await failure.getByRole('button', { name: 'Retry' }).click()
    await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
    assert.equal(await failure.count(), 0)
    assert.equal(await checkedLevel(page), current === 'level' ? 'medium' : null)
    if (current === 'custom') await page.getByTestId('agent-capability-custom').waitFor()
    assert.equal((await agentWrites(page)).length, 0)
    await harness.close(page)
  }
}

/** Case 6: the agent's level, an agent on its owner's own plan, and the write a choice makes. */
const level = async (harness) => {
  const page = await harness.open('scenario=settings')
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.equal(await checkedLevel(page), 'medium', 'the agent on Medium reads as Medium')
  assert.equal(await page.getByTestId('agent-capability-custom').count(), 0)
  assert.equal(await page.getByTestId('agent-setup-mode').count(), 0, 'the tab has no Simple and Advanced switch')
  await noSaveButton(page)
  await harness.shoot(page, 'settings')
  await harness.close(page)

  const custom = await harness.open('scenario=settings&current=custom')
  const before = (await fixtureState(custom)).agent
  assert.equal(before.visibility, 'private', 'the personal subscription belongs to a private agent')
  assert.ok(before.modelSubscriptionId)
  const card = custom.getByTestId('agent-capability-custom')
  await card.waitFor({ timeout: SETTLE_MS })
  await card.getByText('GPT-5 (ChatGPT Plus) (gpt-5)', { exact: true }).waitFor()
  assert.equal(await checkedLevel(custom), null, 'no level is selected for a person\'s own model')
  await harness.shoot(custom, 'settings-custom')

  await custom.getByTestId('agent-capability-level-low').click()
  assert.equal(await checkedLevel(custom), 'low')
  assert.equal(await custom.getByTestId('agent-capability-custom').count(), 0, 'choosing a level replaces Custom')
  await expectEventually(async () => (await agentWrites(custom)).filter((write) => write.method === 'PUT').length,
    1, 'the choice is one save, with no Save to press')
  const saved = (await agentWrites(custom)).filter((write) => write.method === 'PUT')
  assert.deepEqual(saved[0].body, { modelTier: 'low' },
    'a level writes the level alone: never a model, tools, to-dos or untouched fields')
  await custom.getByText('Saved', { exact: true }).waitFor({ timeout: SETTLE_MS })
  const after = (await fixtureState(custom)).agent
  assert.equal(after.visibility, 'private')
  assert.equal(after.modelTier, 'low')
  assert.deepEqual([after.model, after.provider, after.modelSubscriptionId], [undefined, undefined, undefined])
  assert.equal(await checkedLevel(custom), 'low', 'the saved level survives the refreshed agent')
  assert.equal(await card.count(), 0)
  await harness.shoot(custom, 'settings-level-saved')
  await harness.close(custom)

  // A name saves when the field is left, and an emptied one is held with its rule.
  const named = await harness.open('scenario=settings')
  const name = named.locator('#agent-name')
  await name.waitFor({ timeout: SETTLE_MS })
  await name.fill('')
  await name.blur()
  await named.getByText('Give the agent a name. Until then it keeps the one it has.', { exact: true })
    .waitFor({ timeout: SETTLE_MS })
  assert.equal((await agentWrites(named)).length, 0, 'an empty name is never sent')
  await harness.shoot(named, 'settings-name-held')
  await name.fill('Delivery Lead')
  await name.press('Enter')
  await expectEventually(async () => (await agentWrites(named)).length, 1, 'Enter saves the name')
  assert.deepEqual((await agentWrites(named))[0].body, { name: 'Delivery Lead' })
  await harness.close(named)
}

/** Case 7: the to-dos switch saves as it is pressed, alone, and a refusal puts it back. */
const todos = async (harness) => {
  const page = await harness.open('scenario=settings&tab=advanced')
  const control = page.getByRole('switch', { exact: true, name: 'Enable to-dos for this agent' })
  await control.waitFor({ timeout: SETTLE_MS })
  assert.equal(await control.getAttribute('aria-checked'), 'false')
  await control.click()
  await expectEventually(async () => (await agentWrites(page)).length, 1, 'one write, with no Save to press')
  const [write] = await agentWrites(page)
  assert.equal(write.method, 'PUT')
  assert.deepEqual(write.body, { todosEnabled: true }, 'the switch writes only itself')
  await expectEventually(() => control.isEnabled(), true, 'the switch is usable after the stored agent refreshes')
  await expectEventually(() => control.getAttribute('aria-checked'), 'true', 'the switch shows what was saved')
  await noSaveButton(page)
  await harness.shoot(page, 'settings-todos-on')
  await control.click()
  await expectEventually(async () => (await agentWrites(page)).length, 2, 'a later press can turn to-dos off')
  await expectEventually(() => control.isEnabled(), true, 'the second update settled')
  assert.equal(await control.getAttribute('aria-checked'), 'false')
  assert.deepEqual((await agentWrites(page))[1].body, { todosEnabled: false })
  await harness.close(page)

  const pending = await harness.open('scenario=settings&tab=advanced&pending=todos')
  const saving = pending.getByRole('switch', { exact: true, name: 'Enable to-dos for this agent' })
  await saving.click({ timeout: SETTLE_MS })
  await expectEventually(() => saving.isDisabled(), true, 'a second press cannot race the first write')
  assert.equal(await saving.getAttribute('aria-checked'), 'true')
  assert.equal((await agentWrites(pending)).length, 1)
  await harness.shoot(pending, 'settings-todos-saving')
  await harness.close(pending)

  // The fixture refuses every write to the agent here (`&refuse=web`).
  const refused = await harness.open('scenario=settings&tab=advanced&refuse=web')
  const refusedControl = refused.getByRole('switch', { exact: true, name: 'Enable to-dos for this agent' })
  await refusedControl.waitFor({ timeout: SETTLE_MS })
  await refusedControl.click()
  await refused.getByRole('alert').filter({ hasText: 'The changes could not be saved.' })
    .waitFor({ timeout: SETTLE_MS })
  await expectEventually(() => refusedControl.getAttribute('aria-checked'), 'false',
    'a refused write puts the switch back')
  assert.equal(await refusedControl.isEnabled(), true, 'a refused write can be tried again')
  await harness.shoot(refused, 'settings-todos-refused')
  await harness.close(refused)
}

/**
 * Case 8: a built-in agent and a reader get About with nothing of theirs to change. Its name and
 * description head the page, so neither gets the fields; its instructions are there to read.
 */
const noSwitch = async (harness) => {
  const builtIn = await harness.open('scenario=settings&builtin=1')
  await builtIn.getByText('Provided by Nessie.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal(await builtIn.getByTestId('agent-capability').count(), 0)
  assert.equal(await builtIn.locator('#agent-name').count(), 0, 'a built-in agent has no name field')
  assert.equal(await builtIn.locator('#agent-system-prompt').isDisabled(), true)
  await harness.shoot(builtIn, 'settings-built-in')
  await harness.close(builtIn)

  const reader = await harness.open('scenario=settings&readonly=1')
  await reader.locator('#agent-system-prompt').waitFor({ timeout: SETTLE_MS })
  assert.equal(await reader.getByTestId('agent-capability').count(), 0)
  assert.equal(await reader.locator('#agent-name').count(), 0, 'a reader has no name field')
  assert.equal(await reader.locator('#agent-system-prompt').isDisabled(), true)
  await harness.shoot(reader, 'settings-reader')
  await harness.close(reader)

  // Advanced, where the to-dos switch is: absent for a built-in agent, fixed for a reader.
  const builtInAdvanced = await harness.open('scenario=settings&tab=advanced&builtin=1')
  await builtInAdvanced.getByTestId('agent-advanced-access').waitFor({ timeout: SETTLE_MS })
  assert.equal(await builtInAdvanced.getByRole('switch', { name: 'Enable to-dos for this agent' }).count(), 0,
    'a built-in agent has no to-dos switch')
  assert.equal(await builtInAdvanced.getByTestId('agent-delete').count(), 0)
  await harness.close(builtInAdvanced)

  const readerAdvanced = await harness.open('scenario=settings&tab=advanced&readonly=1')
  const readerSwitch = readerAdvanced.getByRole('switch', { name: 'Enable to-dos for this agent' })
  await readerSwitch.waitFor({ timeout: SETTLE_MS })
  assert.equal(await readerSwitch.isDisabled(), true)
  assert.equal(await readerAdvanced.getByTestId('agent-delete').count(), 0, 'a reader cannot delete the agent')
  await harness.shoot(readerAdvanced, 'advanced-reader')
  await harness.close(readerAdvanced)
}

export const savedComputerCase = async (harness) => {
  const page = await harness.open('scenario=settings&current=codex')
  const selected = page.getByTestId('agent-capability-custom')
  await selected.getByText('Codex on Office Mac', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal((await agentWrites(page)).length, 0)
  await page.reload()
  await selected.getByText('Codex on Office Mac', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal((await agentWrites(page)).length, 0, 'reading the model never changes it')
  await harness.close(page)

  // Without a tier offer, About displays the model picker directly.
  const direct = await harness.open('scenario=settings&current=codex&levels=none')
  const field = direct.getByRole('combobox', { name: 'Model', exact: true })
  await expectEventually(() => field.inputValue(), 'Codex on Office Mac', 'the field names the saved computer')
  await field.click()
  const checked = direct.getByRole('option', { selected: true })
  await checked.getByText('Codex on Office Mac', { exact: true }).waitFor({ timeout: SETTLE_MS })
  await field.press('Escape')
  await direct.reload()
  await expectEventually(() => field.inputValue(), 'Codex on Office Mac', 'the saved computer survives reload')
  assert.equal((await agentWrites(direct)).length, 0)
  await harness.close(direct)

  const away = await harness.open('scenario=settings&current=codex&offline=1')
  await away.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  await away.locator('[data-testid="agent-model-more"] > summary').click()
  await away.locator('a[href*="/settings/accounts?tab=ai"]').first().waitFor({ timeout: SETTLE_MS })
  assert.equal(await away.getByTestId('agent-capability-custom').count(), 0)
  assert.equal((await agentWrites(away)).length, 0)
  await harness.close(away)
}

export const settingsCases = async (harness) => {
  await savedComputerCase(harness)
  await recoverLevels(harness)
  await level(harness)
  await todos(harness)
  await noSwitch(harness)
  await builtInFundingReset(harness)
  await telephoneVoice(harness)
}

const telephoneRecovery = async (harness) => {
  for (const part of ['models', 'choice', 'both']) {
    const page = await harness.open(`scenario=settings&telephone-error=${part}&refuse=telephone`)
    await page.locator('[data-testid="agent-model-more"] > summary').click()
    const voice = page.locator('#agent-telephone-voice')
    const failure = page.getByText('Telephone voice settings are unavailable.')
    await failure.waitFor({ timeout: SETTLE_MS })
    assert.equal(await voice.count(), 0)
    await failure.getByRole('button', { name: 'Retry' }).click()
    await voice.waitFor({ timeout: SETTLE_MS })
    const initial = await fixtureState(page)
    const path = `/api/v1/agents/${initial.agent.id}/telephone-voice`
    assert.deepEqual(initial.telephoneReads, {
      choice: part === 'models' ? 1 : 2, models: part === 'choice' ? 1 : 2,
    })
    assert.equal((await writesTo(page, path)).length, 0)
    assert.equal(await voice.inputValue(), 'marin')
    if (part === 'both') {
      await voice.selectOption('alloy')
      const refused = page.getByRole('alert').filter({ hasText: 'Could not save telephone voice.' })
      await refused.waitFor({ timeout: SETTLE_MS })
      assert.equal(await voice.inputValue(), 'marin', 'a refused choice rolls back')
      assert.equal((await writesTo(page, path)).length, 1)
      await voice.selectOption('alloy')
      await expectEventually(async () => (await fixtureState(page)).telephoneVoice.voice, 'alloy',
        'choosing the same voice retries the refused save')
      await page.locator('#agent-telephone-voice:enabled').waitFor()
      assert.equal(await refused.count(), 0)
      assert.equal(await voice.inputValue(), 'alloy')
      const attempts = await writesTo(page, path)
      assert.equal(attempts.length, 2)
      assert.deepEqual(attempts[1].body, attempts[0].body)
    }
    await harness.close(page)
  }
}

export const telephoneVoice = async (harness) => {
  await telephoneRecovery(harness)
  const page = await harness.open('scenario=settings')
  const model = page.locator('#agent-telephone-model')
  const voice = page.locator('#agent-telephone-voice')
  // Telephone voice folds under the model's More options.
  await page.locator('[data-testid="agent-model-more"] > summary').click()
  await model.waitFor({ timeout: SETTLE_MS })
  assert.equal(await model.inputValue(), 'openai/gpt-realtime')
  assert.equal(await voice.inputValue(), 'marin')
  assert.equal(await model.locator('option').count(), 1,
    'unavailable providers cannot be selected')
  await harness.shoot(page, 'settings-telephone-voice')
  await voice.selectOption('alloy')
  const path = `/api/v1/agents/${(await fixtureState(page)).agent.id}/telephone-voice`
  await expectEventually(async () => (await writesTo(page, path)).length, 1, 'voice choice saved')
  const [write] = await writesTo(page, path)
  assert.equal(write.path, path)
  assert.deepEqual(write.body, { enabled: true, provider: 'openai', model: 'gpt-realtime',
    voice: 'alloy' })
  await harness.shoot(page, 'settings-telephone-voice-selected')
  await harness.close(page)
}

/** An obsolete private plan can return to the built-in's shared level without changing the shared agent. */
export const builtInFundingReset = async (harness) => {
  const page = await harness.open('scenario=settings&builtin=1&grant=stale')
  const picker = page.locator('#agent-model')
  await expectEventually(() => picker.inputValue(), 'Kimi for Coding (kimi-for-coding)', 'the obsolete private choice is displayed')
  await picker.click()
  // The picker's own rows: an own model also shows the Effort select, whose "Medium" is an option too.
  await page.locator('[role="option"][id^="agent-model-option"]').filter({ hasText: 'Medium' }).click()
  const putWrites = () => page.evaluate(() => window.__agentSetupFixture.writes.filter((write) => write.method === 'PUT'))
  await expectEventually(async () => (await putWrites()).length, 1, 'the pick is the save')
  await harness.shoot(page, 'settings-built-in-reset-selected')
  const writes = await putWrites()
  assert.match(writes[0].path, /\/model-funding\?teamId=/)
  assert.deepEqual(writes[0].body, { expectedVersion: '88888888-1111-4111-8111-888888888888', selection: null })
  const state = await page.evaluate(() => window.__agentSetupFixture)
  assert.equal(state.funding.current, null)
  assert.equal(state.funding.version, null)
  assert.equal(state.agent.model, undefined, 'the shared model row is unchanged')
  assert.equal(state.agent.provider, undefined, 'the shared provider row is unchanged')
  await expectEventually(() => picker.inputValue(), 'Medium', 'the shared level remains selected')
  await page.getByText('Runs on GPT-5 mini · OpenAI', { exact: true }).waitFor({ timeout: SETTLE_MS })
  await harness.shoot(page, 'settings-built-in-reset-saved')
  await harness.close(page)
}
