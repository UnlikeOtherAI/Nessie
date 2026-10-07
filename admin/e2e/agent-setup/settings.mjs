import assert from 'node:assert/strict'

import {
  PREFERENCES,
  SETTLE_MS,
  agentWrites,
  checkedLevel,
  expectEventually,
  settle,
  waitForWrites,
  webSwitch,
  writesTo,
} from './harness.mjs'

/**
 * An agent's Settings tab (docs/plans/2026-10-05-agent-setup-modes.md → "An
 * agent's Settings tab" and Verification cases 1, 6, 7 and 8): the Simple and
 * Advanced switch and the preference it writes, the agent's level and a model
 * that is no level, the web switch that saves at once through the ordinary
 * policy writer, and the tab nobody but an editor of a non-built-in agent
 * gets a switch on.
 */

const AGENT_PATH = /^\/api\/agents\/[^/]+$/
const WEB_TOOLS = ['http_fetch', 'web_fetch', 'web_search']

const setupMode = async (page) => {
  for (const mode of ['simple', 'advanced']) {
    if (await page.getByTestId(`agent-setup-mode-${mode}`).getAttribute('aria-checked') === 'true') return mode
  }
  return null
}

/** Cases 6 and 1: the agent's level, a model that is no level, and the switch's preference. */
const level = async (harness) => {
  const page = await harness.open('scenario=settings')
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  assert.equal(await setupMode(page), 'simple', 'Simple, for a person who never chose')
  assert.equal(await checkedLevel(page), 2, 'the agent on Standard reads as Standard')
  assert.equal(await page.getByTestId('agent-capability-custom').count(), 0)
  await page.getByText('Its instructions are on Instructions and its tools on Access.', { exact: false }).waitFor()
  await harness.shoot(page, 'settings-simple')

  await page.getByTestId('agent-setup-mode-advanced').click()
  await page.getByRole('combobox').first().waitFor({ timeout: SETTLE_MS })
  assert.equal(await page.getByTestId('agent-capability').count(), 0, 'Advanced is the tab as it always was')
  let writes = await waitForWrites(page, PREFERENCES, 1)
  assert.deepEqual(writes.map((write) => write.body), [{ agentSetupMode: 'advanced' }])
  await page.getByTestId('agent-setup-mode-advanced').click()
  await settle(page)
  assert.equal((await writesTo(page, PREFERENCES)).length, 1, 'the choice already made writes nothing')
  await harness.shoot(page, 'settings-advanced')

  await page.getByTestId('agent-setup-mode-simple').click()
  writes = await waitForWrites(page, PREFERENCES, 2)
  assert.deepEqual(writes.at(-1)?.body, { agentSetupMode: 'simple' })
  await page.getByTestId('agent-capability').waitFor()
  await harness.close(page)

  const custom = await harness.open('scenario=settings&current=custom')
  const card = custom.getByTestId('agent-capability-custom')
  await card.waitFor({ timeout: SETTLE_MS })
  await card.getByText('Kimi K2 (kimi-k2)', { exact: true }).waitFor()
  assert.equal(await checkedLevel(custom), null, 'no level is selected for a model that is no level')
  await harness.shoot(custom, 'settings-simple-custom')

  await custom.getByTestId('agent-capability-level-1').click()
  assert.equal(await checkedLevel(custom), 1)
  assert.equal(await custom.getByTestId('agent-capability-custom').count(), 0, 'choosing a level replaces Custom')
  await custom.getByRole('button', { exact: true, name: 'Save changes' }).click()
  await custom.getByText('All changes saved.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  const saved = (await agentWrites(custom)).filter((write) => write.method === 'PUT')
  assert.equal(saved.length, 1, 'one save')
  assert.equal(saved[0].body.model, 'gpt-5-nano')
  assert.equal(saved[0].body.provider, 'openai')
  assert.equal(saved[0].body.modelSubscriptionId, null)
  assert.equal('toolPolicy' in saved[0].body, false, 'the Save bar never writes tools')
  await harness.close(custom)
}

/** Case 7: the web switch, its one ordinary write, a mixed agent and a refusal. */
const web = async (harness) => {
  const page = await harness.open('scenario=settings')
  const control = webSwitch(page)
  await control.waitFor({ timeout: SETTLE_MS })
  assert.equal(await control.getAttribute('aria-checked'), 'true')
  await control.click()
  await page.getByTestId('agent-web-access').getByText('Saved.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  await expectEventually(() => control.getAttribute('aria-checked'), 'false', 'the switch shows what was saved')
  const writes = await agentWrites(page)
  assert.equal(writes.length, 1, 'one write')
  assert.equal(writes[0].method, 'PUT')
  assert.ok(AGENT_PATH.test(writes[0].path))
  assert.deepEqual(writes[0].body, { toolPolicy: { http_fetch: false, web_fetch: false, web_search: false } })
  await harness.shoot(page, 'settings-web-off')
  await harness.close(page)

  const mixed = await harness.open('scenario=settings&current=mixed')
  const mixedControl = webSwitch(mixed)
  await mixedControl.waitFor({ timeout: SETTLE_MS })
  assert.equal(await mixedControl.getAttribute('aria-checked'), 'mixed', 'some web tools on reads as on, half way')
  await mixed.getByText('Some web tools are off. Each one is on the Access tab.', { exact: true }).waitFor()
  await harness.shoot(mixed, 'settings-web-mixed')
  await mixedControl.click()
  await expectEventually(() => mixedControl.getAttribute('aria-checked'), 'true', 'pressing a mixed switch turns all on')
  const mixedWrites = await agentWrites(mixed)
  assert.equal(mixedWrites.length, 1)
  for (const key of WEB_TOOLS) assert.equal(key in mixedWrites[0].body.toolPolicy, false, `on writes no ${key}`)
  await harness.close(mixed)

  const refused = await harness.open('scenario=settings&refuse=web')
  const refusedControl = webSwitch(refused)
  await refusedControl.waitFor({ timeout: SETTLE_MS })
  await refusedControl.click()
  await refused.getByTestId('agent-web-access').getByRole('alert')
    .getByText('Web access could not be changed. Nothing was saved.', { exact: true })
    .waitFor({ timeout: SETTLE_MS })
  await expectEventually(() => refusedControl.getAttribute('aria-checked'), 'true', 'a refused write puts the switch back')
  await harness.shoot(refused, 'settings-web-refused')
  await harness.close(refused)
}

/** Case 8: a built-in agent and a reader get today's tab, with no switch. */
const noSwitch = async (harness) => {
  const builtIn = await harness.open('scenario=settings&builtin=1')
  await builtIn.getByText('Provided by Nessie.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal(await builtIn.getByTestId('agent-setup-mode').count(), 0)
  assert.equal(await builtIn.getByTestId('agent-capability').count(), 0)
  assert.equal(await builtIn.locator('#agent-name').isDisabled(), true)
  await harness.shoot(builtIn, 'settings-built-in')
  await harness.close(builtIn)

  const reader = await harness.open('scenario=settings&readonly=1')
  await reader.locator('#agent-name').waitFor({ timeout: SETTLE_MS })
  assert.equal(await reader.getByTestId('agent-setup-mode').count(), 0)
  assert.equal(await reader.getByTestId('agent-capability').count(), 0)
  assert.equal(await reader.locator('#agent-name').isDisabled(), true)
  assert.equal(await reader.locator('#agent-name').inputValue(), 'Delivery Helper')
  await harness.shoot(reader, 'settings-reader')
  await harness.close(reader)
}

export const settingsCases = async (harness) => {
  await level(harness)
  await web(harness)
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
  await page.getByText('All changes saved.', { exact: true }).waitFor({ timeout: SETTLE_MS })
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
