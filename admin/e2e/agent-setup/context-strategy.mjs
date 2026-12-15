import assert from 'node:assert/strict'
import { SETTLE_MS, agentWrites, expectEventually, fixtureState } from './harness.mjs'

/** Reuses the real Advanced Settings over the fixture API: the choice is the save. */
export const contextStrategyCases = async (harness) => {
  const page = await harness.open('scenario=settings')
  const moreOptions = page.getByTestId('agent-model-more').locator('summary')
  await moreOptions.click()
  const choice = page.getByLabel('Working context', { exact: true })
  await choice.waitFor({ timeout: SETTLE_MS })
  assert.equal(await choice.inputValue(), 'standard')
  assert.equal(await page.getByTestId('agent-run-credit-cap').count(), 0)
  await choice.selectOption('agent_managed')
  await expectEventually(async () => (await fixtureState(page)).agent.contextStrategy, 'agent_managed',
    'the choice saves itself')
  assert.equal((await agentWrites(page)).at(-1).body.contextStrategy, 'agent_managed')
  assert.equal((await agentWrites(page)).at(-1).body.defaultRunCreditCap, undefined)
  assert.equal((await fixtureState(page)).agent.contextStrategy, 'agent_managed')
  await moreOptions.click()
  await moreOptions.click()
  assert.equal(await choice.inputValue(), 'agent_managed', 'canonical saved agent redraw retains its strategy')
  await harness.shoot(page, 'context-agent-managed')
  await choice.selectOption('standard')
  await expectEventually(async () => (await fixtureState(page)).agent.contextStrategy, 'standard',
    'the second choice saves itself too')
  await harness.shoot(page, 'context-standard')
  await harness.close(page)

  for (const gate of ['builtin=1', 'readonly=1']) {
    const restricted = await harness.open(`scenario=settings&pref=advanced&${gate}`)
    // The same fold for every reader: what the model's More options hold is shown inert.
    await restricted.getByTestId('agent-model-more').locator('summary').click()
    const disabled = restricted.getByLabel('Working context', { exact: true })
    await disabled.waitFor({ timeout: SETTLE_MS })
    assert.equal(await disabled.isDisabled(), true)
    assert.equal(await disabled.inputValue(), 'standard')
    assert.equal((await agentWrites(restricted)).length, 0)
    await harness.shoot(restricted, `context-${gate.startsWith('builtin') ? 'builtin' : 'reader'}`)
    await harness.close(restricted)
  }
}
