import assert from 'node:assert/strict'
import { pressHeaderAction, waitForWrites } from './harness.mjs'

/** The actual form creates the private agent without a preliminary paid model. */
export const personalCreationCases = async (harness) => {
  const page = await harness.open('scenario=new&mode=configure&levels=none&personal=1&catalogue=unavailable')
  await page.locator('#agent-name').fill('Office helper')
  const picker = page.locator('#agent-model')
  // Who it works for: the one hiring picker, The whole team by default.
  const justMe = page.getByRole('radio', { name: 'Just me', exact: true })
  const wholeTeam = page.getByRole('radio', { name: 'The whole team', exact: true })
  assert.equal(await wholeTeam.getAttribute('aria-checked'), 'true')
  await justMe.click()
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
  await wholeTeam.click()
  await picker.click()
  assert.equal(await page.getByRole('option', { name: /GPT-6.1 Sol/ }).count(), 0)
  await picker.press('Escape')
  await justMe.click()
  await page.getByText('Using ChatGPT plan', { exact: true }).waitFor()
  await harness.shoot(page, 'private-chatgpt-create')
  await pressHeaderAction(page, 'Hire')
  const [created] = await waitForWrites(page, '/api/agents', 1)
  assert.equal(created.method, 'POST')
  assert.equal(created.body.visibility, 'private')
  assert.deepEqual(created.body.executorModelSelection, {
    hostId: '11221122-1111-4111-8111-112211221122', modelName: 'chatgpt:private-profile:gpt-6.1-sol',
    manifestDigest: 'd'.repeat(64),
  })
  for (const key of ['provider', 'model', 'modelSubscriptionId']) assert.equal(key in created.body, false)
  await harness.close(page)

  const missing = await harness.open('scenario=settings&current=personal&levels=none&catalogue=unavailable')
  await missing.getByText('Your ChatGPT computer or account is unavailable.', { exact: false }).waitFor()
  await harness.shoot(missing, 'private-chatgpt-missing')
  assert.deepEqual(await missing.getByText(/private-profile|chatgpt:|71000000-0000-4000-8000-000000000007/)
    .allTextContents(), [])
  assert.equal(await missing.getByRole('link', { name: 'Connected accounts', exact: true }).first().getAttribute('href'),
    '/settings/accounts?tab=ai')
  assert.equal(await missing.getByRole('link', { name: 'AI models', exact: true }).count(), 0)
  await harness.close(missing)

  // About now holds the agent's settings (the unavailable case above is that same page); with the
  // owner's ChatGPT computer reachable, its model field says whose plan pays and names no private ids.
  const about = await harness.open('scenario=settings&tab=about&current=personal&personal=1&levels=none')
  await about.getByText('Using ChatGPT plan', { exact: true }).first().waitFor()
  assert.deepEqual(await about.getByText(/private-profile|chatgpt:|71000000-0000-4000-8000-000000000007/)
    .allTextContents(), [])
  await harness.shoot(about, 'private-chatgpt-about')
  await harness.close(about)

  const effort = await harness.open('scenario=settings&current=personal&personal=1&levels=none&effort=none')
  await effort.getByTestId('agent-model-more').click()
  const reasoning = effort.locator('#agent-reasoning-effort')
  assert.equal(await reasoning.inputValue(), 'none', 'unsupported stored effort is never silently coerced')
  assert.equal(await reasoning.locator('option[value="none"]').isDisabled(), true)
  await effort.getByRole('alert').filter({ hasText: 'This ChatGPT model requires reasoning.' }).waitFor()
  await harness.shoot(effort, 'private-chatgpt-effort-repair')
  await reasoning.selectOption('max')
  const [saved] = await waitForWrites(effort, '/api/agents/71000000-0000-4000-8000-000000000005', 1)
  assert.equal(saved.body.effort, 'max')
  await harness.close(effort)
}
