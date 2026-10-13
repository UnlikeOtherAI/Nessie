import assert from 'node:assert/strict'
import { pressHeaderAction, waitForWrites } from './harness.mjs'

/** The actual form creates the private agent without a preliminary paid model. */
export const personalCreationCases = async (harness) => {
  const page = await harness.open('scenario=new&mode=configure&levels=none&personal=1&catalogue=unavailable')
  await page.locator('#agent-name').fill('Office helper')
  const picker = page.locator('#agent-model')
  const shared = page.getByRole('switch', { name: 'Shared with the team', exact: true })
  assert.equal(await shared.getAttribute('aria-checked'), 'true')
  await shared.click()
  await picker.waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.getElementById('agent-model')?.disabled)
  assert.equal(await picker.inputValue(), '', 'connecting must not preselect a personal plan')
  await picker.fill('GPT-6.1')
  await page.getByRole('option', { name: /GPT-6.1 Sol/ }).waitFor()
  await picker.press('ArrowDown')
  await picker.press('Enter')
  await page.getByText('Using ChatGPT plan', { exact: true }).waitFor()
  assert.equal(await picker.inputValue(), 'GPT-6.1 Sol')
  assert.equal(await page.getByText(/Create this agent with a hosted model first/).count(), 0)
  // A team agent never receives the owner's quota option, even if previously cached.
  await shared.click()
  await picker.click()
  assert.equal(await page.getByRole('option', { name: /GPT-6.1 Sol/ }).count(), 0)
  await picker.press('Escape')
  await shared.click()
  await page.getByText('Using ChatGPT plan', { exact: true }).waitFor()
  await harness.shoot(page, 'private-chatgpt-create')
  await pressHeaderAction(page, 'Create agent')
  const [created] = await waitForWrites(page, '/api/agents', 1)
  assert.equal(created.method, 'POST')
  assert.equal(created.body.visibility, 'private')
  assert.deepEqual(created.body.executorModelSelection, {
    hostId: '11221122-1111-4111-8111-112211221122', modelName: 'chatgpt:private-profile:gpt-6.1-sol',
    manifestDigest: 'd'.repeat(64),
  })
  for (const key of ['provider', 'model', 'modelSubscriptionId']) assert.equal(key in created.body, false)
  await harness.close(page)
}
