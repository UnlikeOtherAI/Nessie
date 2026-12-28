import assert from 'node:assert/strict'
import { checkedLevel, pressHeaderAction, waitForWrites, writesTo } from './harness.mjs'

/** An independent team catalogue must neither hide nor be required to repair a failed private read. */
const recoverPersonalModels = async (harness) => {
  for (const levels of [true, false]) {
    const catalogue = levels ? 'levels=three' : 'levels=none&catalogue=unavailable'
    const page = await harness.open(`scenario=new&mode=configure&personal=1&private-error=once&${catalogue}`)
    const name = page.locator('#agent-name')
    const shared = page.getByRole('switch', { name: 'Shared with the team', exact: true })
    const failure = page.getByText('Could not load your personal models.')
    await name.fill('Private helper')
    if (levels) await page.getByTestId('agent-capability-level-high').click()
    await shared.click()
    await failure.waitFor()
    assert.equal(await checkedLevel(page), levels ? 'high' : null)
    await failure.getByRole('button', { name: 'Retry' }).click()
    await failure.waitFor({ state: 'detached' })
    if (levels) await page.getByTestId('agent-model-more').locator('summary').click()
    const picker = page.locator(levels ? '#agent-custom-model' : '#agent-model')
    await picker.fill('GPT-6.1')
    const personal = page.getByRole('option', { name: /GPT-6.1 Sol/ })
    await personal.waitFor()
    await picker.press('Escape')
    assert.equal(await name.inputValue(), 'Private helper')
    assert.equal(await checkedLevel(page), levels ? 'high' : null)
    await shared.click()
    assert.equal(await failure.count(), 0)
    await picker.click()
    assert.equal(await personal.count(), 0)
    assert.deepEqual(await writesTo(page, '/api/v1/agents'), [])
    await harness.close(page)
  }
}

/** The actual form creates the private agent without a preliminary paid model. */
export const personalCreationCases = async (harness) => {
  await recoverPersonalModels(harness)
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
  const [created] = await waitForWrites(page, '/api/v1/agents', 1)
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

  const about = await harness.open('scenario=settings&tab=about&current=personal&levels=none&catalogue=unavailable')
  await about.getByText('Using ChatGPT plan', { exact: true }).waitFor()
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
  const [saved] = await waitForWrites(effort, '/api/v1/agents/71000000-0000-4000-8000-000000000005', 1)
  assert.equal(saved.body.effort, 'max')
  await harness.close(effort)
}
