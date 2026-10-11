import assert from 'node:assert/strict'

import {
  SETTLE_MS,
  agentWrites,
  checkedLevel,
  expectEventually,
} from './harness.mjs'

/**
 * An agent's Settings tab (docs/plans/2026-10-05-agent-setup-modes.md → "An
 * agent's Settings tab" and Verification cases 6–8) as it has been since it
 * took New agent's Advanced groups: the agent's level, and a model that is no
 * level, saved with the page's Save; the to-dos switch, which saves as it is
 * pressed with nothing else in its write; and the tab a built-in agent or a
 * reader gets, with nothing to change.
 */

const saveBar = (page) => page.getByTestId('agent-save-bar')

/** Case 6: the agent's level, a model that is no level, and the one Save that writes them. */
const level = async (harness) => {
  const page = await harness.open('scenario=settings')
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.equal(await checkedLevel(page), 2, 'the agent on Standard reads as Standard')
  assert.equal(await page.getByTestId('agent-capability-custom').count(), 0)
  assert.equal(await page.getByTestId('agent-setup-mode').count(), 0, 'the tab has no Simple and Advanced switch')
  assert.equal(await saveBar(page).count(), 0, 'nothing to save at rest')
  await harness.shoot(page, 'settings')
  await harness.close(page)

  const custom = await harness.open('scenario=settings&current=custom')
  const card = custom.getByTestId('agent-capability-custom')
  await card.waitFor({ timeout: SETTLE_MS })
  await card.getByText('Kimi K2 (kimi-k2)', { exact: true }).waitFor()
  assert.equal(await checkedLevel(custom), null, 'no level is selected for a model that is no level')
  await harness.shoot(custom, 'settings-custom')

  await custom.getByTestId('agent-capability-level-1').click()
  assert.equal(await checkedLevel(custom), 1)
  assert.equal(await custom.getByTestId('agent-capability-custom').count(), 0, 'choosing a level replaces Custom')
  await custom.getByRole('button', { exact: true, name: 'Save changes' }).click()
  await saveBar(custom).waitFor({ state: 'hidden', timeout: SETTLE_MS })
  const saved = (await agentWrites(custom)).filter((write) => write.method === 'PUT')
  assert.equal(saved.length, 1, 'one save')
  assert.equal(saved[0].body.model, 'gpt-5-nano')
  assert.equal(saved[0].body.provider, 'openai')
  assert.equal(saved[0].body.modelSubscriptionId, null)
  assert.equal('toolPolicy' in saved[0].body, false, 'the Save bar never writes tools')
  assert.equal('todosEnabled' in saved[0].body, false, 'nor the to-dos switch, which saves on its own')
  await harness.close(custom)
}

/** Case 7: the to-dos switch saves as it is pressed, alone, and a refusal puts it back. */
const todos = async (harness) => {
  const page = await harness.open('scenario=settings')
  const control = page.getByRole('switch', { exact: true, name: 'Enable to-dos for this agent' })
  await control.waitFor({ timeout: SETTLE_MS })
  assert.equal(await control.getAttribute('aria-checked'), 'false')
  await control.click()
  await expectEventually(async () => (await agentWrites(page)).length, 1, 'one write, with no Save to press')
  const [write] = await agentWrites(page)
  assert.equal(write.method, 'PUT')
  assert.deepEqual(write.body, { todosEnabled: true }, 'the switch writes only itself')
  await expectEventually(() => control.getAttribute('aria-checked'), 'true', 'the switch shows what was saved')
  assert.equal(await saveBar(page).count(), 0, 'a switch leaves nothing unsaved')
  await harness.shoot(page, 'settings-todos-on')
  await harness.close(page)

  // The fixture refuses every write to the agent here (`&refuse=web`).
  const refused = await harness.open('scenario=settings&refuse=web')
  const refusedControl = refused.getByRole('switch', { exact: true, name: 'Enable to-dos for this agent' })
  await refusedControl.waitFor({ timeout: SETTLE_MS })
  await refusedControl.click()
  await refused.getByRole('alert').filter({ hasText: 'The changes could not be saved.' })
    .waitFor({ timeout: SETTLE_MS })
  await expectEventually(() => refusedControl.getAttribute('aria-checked'), 'false',
    'a refused write puts the switch back')
  await harness.shoot(refused, 'settings-todos-refused')
  await harness.close(refused)
}

/** Case 8: a built-in agent and a reader get the tab with nothing of theirs to change. */
const noSwitch = async (harness) => {
  const builtIn = await harness.open('scenario=settings&builtin=1')
  await builtIn.getByText('Provided by Nessie.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal(await builtIn.getByTestId('agent-capability').count(), 0)
  assert.equal(await builtIn.getByRole('switch', { name: 'Enable to-dos for this agent' }).count(), 0,
    'a built-in agent has no to-dos switch')
  assert.equal(await builtIn.locator('#agent-name').isDisabled(), true)
  await harness.shoot(builtIn, 'settings-built-in')
  await harness.close(builtIn)

  const reader = await harness.open('scenario=settings&readonly=1')
  await reader.locator('#agent-name').waitFor({ timeout: SETTLE_MS })
  assert.equal(await reader.getByTestId('agent-capability').count(), 0)
  assert.equal(await reader.getByRole('switch', { name: 'Enable to-dos for this agent' }).isDisabled(), true)
  assert.equal(await reader.locator('#agent-name').isDisabled(), true)
  assert.equal(await reader.locator('#agent-name').inputValue(), 'Delivery Helper')
  await harness.shoot(reader, 'settings-reader')
  await harness.close(reader)
}

export const settingsCases = async (harness) => {
  await level(harness)
  await todos(harness)
  await noSwitch(harness)
  await builtInFundingReset(harness)
}

/** An obsolete private plan can return to the real inherited model without changing the shared agent. */
export const builtInFundingReset = async (harness) => {
  const page = await harness.open('scenario=settings&builtin=1&grant=stale')
  const picker = page.locator('#agent-model')
  await expectEventually(() => picker.inputValue(), 'Kimi for Coding (kimi-for-coding)', 'the obsolete private choice is displayed')
  await picker.click()
  await page.getByRole('option').filter({ hasText: 'meta/muse-spark-1.3-contributor' }).click()
  await harness.shoot(page, 'settings-built-in-reset-selected')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByTestId('agent-save-bar').waitFor({ state: 'hidden', timeout: SETTLE_MS })
  const writes = await page.evaluate(() => window.__agentSetupFixture.writes.filter((write) => write.method === 'PUT'))
  assert.equal(writes.length, 1)
  assert.match(writes[0].path, /\/model-funding\?teamId=/)
  assert.deepEqual(writes[0].body, { expectedVersion: '88888888-1111-4111-8111-888888888888', selection: null })
  const state = await page.evaluate(() => window.__agentSetupFixture)
  assert.equal(state.funding.current, null)
  assert.equal(state.funding.version, null)
  assert.equal(state.agent.model, undefined, 'the shared model row is unchanged')
  assert.equal(state.agent.provider, undefined, 'the shared provider row is unchanged')
  await expectEventually(() => picker.inputValue(), 'meta/muse-spark-1.3-contributor', 'the effective shared model remains selected')
  await page.getByText('Runs through openrouter.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  await harness.shoot(page, 'settings-built-in-reset-saved')
  await harness.close(page)
}
