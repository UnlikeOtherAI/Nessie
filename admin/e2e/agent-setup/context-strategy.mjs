import assert from 'node:assert/strict'
import { SETTLE_MS, agentWrites, fixtureState } from './harness.mjs'

/** Reuses the real Advanced Settings and canonical save surface over the fixture API. */
export const contextStrategyCases = async (harness) => {
  const page = await harness.open('scenario=settings&pref=advanced')
  const choice = page.getByLabel('Working context', { exact: true })
  await choice.waitFor({ timeout: SETTLE_MS })
  assert.equal(await choice.inputValue(), 'standard')
  assert.equal(await page.getByTestId('agent-run-credit-cap').count(), 0)
  await choice.selectOption('agent_managed')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByText('All changes saved.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal((await agentWrites(page)).at(-1).body.contextStrategy, 'agent_managed')
  assert.equal((await agentWrites(page)).at(-1).body.defaultRunCreditCap, undefined)
  assert.equal((await fixtureState(page)).agent.contextStrategy, 'agent_managed')
  await page.getByTestId('agent-setup-mode-simple').click()
  await page.getByTestId('agent-capability').waitFor({ timeout: SETTLE_MS })
  await page.getByTestId('agent-setup-mode-advanced').click()
  assert.equal(await choice.inputValue(), 'agent_managed', 'canonical saved agent redraw retains its strategy')
  await harness.shoot(page, 'context-agent-managed')
  await choice.selectOption('standard')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByText('All changes saved.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal((await fixtureState(page)).agent.contextStrategy, 'standard')
  await harness.shoot(page, 'context-standard')
  await harness.close(page)

  for (const gate of ['builtin=1', 'readonly=1']) {
    const restricted = await harness.open(`scenario=settings&pref=advanced&${gate}`)
    const disabled = restricted.getByLabel('Working context', { exact: true })
    await disabled.waitFor({ timeout: SETTLE_MS })
    assert.equal(await disabled.isDisabled(), true)
    assert.equal(await disabled.inputValue(), 'standard')
    assert.equal((await agentWrites(restricted)).length, 0)
    await harness.shoot(restricted, `context-${gate.startsWith('builtin') ? 'builtin' : 'reader'}`)
    await harness.close(restricted)
  }
}
