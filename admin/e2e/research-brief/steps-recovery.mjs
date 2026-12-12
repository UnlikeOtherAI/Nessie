import assert from 'node:assert/strict'

/**
 * The research-brief suite's recovery walks: what a person gets back when an
 * answer is lost, when DeepWater is turned off under an open form, when the
 * sign-in an agent's brief runs on has changed, and when their team's
 * DeepWater needs updating.
 */

const RUNS = '/api/v1/integrations/products/deep-water/research-runs'
const AGENT_DRAFT = '50000000-0000-4000-8000-000000000002'

const posts = (page, path) => page.evaluate((target) =>
  window.__research.calls.filter((call) => call.method === 'POST' && call.path === target), path)

/** The output choice and uncertain Start key survive a full reload, then replay the same body. */
export const walkLostSummaryStart = async (page, snap, viewport = 'desktop') => {
  const dialog = page.getByTestId('research-brief-dialog')
  const choice = dialog.getByRole('combobox', { name: 'Report format', exact: true })
  await choice.selectOption('summary')
  await dialog.getByRole('combobox', { name: 'Report detail', exact: true }).selectOption('dissertation')
  await dialog.getByRole('button', { name: /^Start (full report|summary)$/, exact: true }).click()
  await dialog.getByRole('alert').getByText('Nessie didn’t answer.', { exact: false }).waitFor()
  const path = `${RUNS}/50000000-0000-4000-8000-000000000001/start`
  const [first] = await posts(page, path)
  assert.equal(first.body.outputTier, 'summary')
  assert.deepEqual(first.body.settings, { chapterDepth: 'exhaustive', reportLength: 'dissertation' })
  await snap(page, `summary-start-answer-lost-${viewport}.png`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('[data-testid="research-brief-start"] select')?.value === 'summary')
  assert.equal(await dialog.getByRole('combobox', { name: 'Report detail', exact: true }).inputValue(), 'dissertation')
  await dialog.getByRole('button', { name: /^Start (full report|summary)$/, exact: true }).click()
  await dialog.getByText('Starting the research…', { exact: true }).waitFor()
  const [second] = await posts(page, path)
  assert.deepEqual(second.body, first.body, 'reload retries the same revision, tier and action key')
  await snap(page, `summary-start-replayed-${viewport}.png`)
}

/**
 * Opening a brief whose answer was lost after the brief was opened: the form
 * never says the request didn't arrive, and pressing the button again — even
 * after closing the dialog — sends the same key, so the same brief opens and
 * no second one is paid for.
 */
export const walkLostNewBrief = async (page, snap) => {
  await page.getByTestId('composer-research-button').click()
  const form = page.getByTestId('research-brief-new')
  await form.getByRole('textbox').nth(1).fill('Only the ground floor.')
  await form.getByRole('button', { name: 'Plan with DeepWater' }).click()
  const lost = form.getByRole('alert')
  await lost.getByText('Nessie didn’t answer.', { exact: false }).waitFor()
  assert.doesNotMatch(await lost.innerText(), /didn’t reach/)
  await snap(page, '07b-new-brief-answer-lost.png')

  // Closed and opened again: the draft brings back the words and their key.
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await page.getByTestId('research-brief-new').waitFor({ state: 'detached' })
  await page.getByTestId('composer-research-button').click()
  const again = page.getByTestId('research-brief-new')
  // A stored draft is restored just after the form first draws.
  await page.waitForFunction(() =>
    document.querySelectorAll('[data-testid="research-brief-new"] textarea')[1]?.value === 'Only the ground floor.')
  await again.getByRole('button', { name: 'Plan with DeepWater' }).click()
  await page.getByTestId('research-brief-replying').waitFor()

  const [first, second] = await posts(page, RUNS)
  assert.ok(first && second, 'the brief was asked for twice')
  assert.equal(second.body.actionId, first.body.actionId, 'the same question is resent under the same key')
  // The answer is the brief the lost request opened, not a second one.
  assert.equal(await page.evaluate(() => window.__research.openedBriefs()), 1)
}

/**
 * DeepWater was turned off after the products list was read: the refusal
 * speaks to an owner as an owner, and the dialog gives way to the readiness
 * screen with the owner's way to turn it back on.
 */
export const walkNotReadyNewBrief = async (page, snap) => {
  await page.getByTestId('composer-research-button').click()
  await page.getByTestId('research-brief-new').getByRole('button', { name: 'Plan with DeepWater' }).click()
  const readiness = page.getByTestId('research-readiness')
  await readiness.getByText('DeepWater is off for this team. Turn it on', { exact: false }).waitFor()
  await readiness.getByRole('link', { name: 'Turn on DeepWater' }).waitFor()
  assert.equal(await page.getByTestId('research-brief-new').count(), 0, 'no form offers research the server refuses')
  await snap(page, '13c-not-ready-after-refusal.png')
}

/**
 * A withdrawn original source offers a separate new brief, without retrying
 * the old run or restoring the ordinary form's unsent creation intent.
 */
export const walkEndedResearchAuthority = async (page, snap, name) => {
  const notice = page.getByTestId('research-brief-dialog').getByTestId('research-brief-sign-in')
  await notice.getByText('Start a new research brief to continue.', { exact: false }).waitFor()
  assert.equal(await notice.getByRole('button', { name: 'Sign in again', exact: true }).count(), 0)
  assert.equal(await notice.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
  assert.equal(await page.getByRole('dialog').getByRole('button', { name: /^Start (full report|summary)$/, exact: true }).count(), 0)
  assert.equal(await page.getByRole('dialog').getByRole('textbox').count(), 0)
  await snap(page, `${name}-ended.png`)
  await notice.getByRole('button', { name: 'New research', exact: true }).click()
  const form = page.getByTestId('research-brief-new')
  await form.waitFor()
  assert.equal(await form.getByRole('textbox', { name: 'What do you want to research?' }).inputValue(), '')
  const deliveries = await page.evaluate(() => window.__research.calls.filter(call =>
    call.method === 'POST' && call.path.endsWith('/deliver')))
  assert.equal(deliveries.length, 0)
  await snap(page, `${name}-new-blank.png`)
  await form.getByRole('textbox', { name: 'What do you want to research?' }).fill('Keep my unsent research question.')
  await form.getByRole('button', { name: 'Plan with DeepWater', exact: true }).click()
  await page.getByTestId('research-brief-replying').waitFor()
  const created = await posts(page, RUNS)
  assert.equal(created.length, 1, 'repair creates one separate brief')
  assert.match(created[0].body.actionId, /^[0-9a-f-]{36}$/)
  assert.equal((await posts(page, `${RUNS}/${AGENT_DRAFT}/deliver`)).length, 0)
  await snap(page, `${name}-new-created.png`)
  return created[0].body
}

export const walkAgentBriefSignIn = async (page, snap, name = '11b-agent-authority') => {
  const card = page.locator(`[data-card="${AGENT_DRAFT}"]`)
  await card.getByText('Start a new research brief to continue.', { exact: false }).waitFor()
  await card.getByRole('button', { name: 'View brief' }).click()
  return walkEndedResearchAuthority(page, snap, name)
}

/**
 * A team whose DeepWater needs updating is on: its owner can update it, or
 * turn it off without updating it first.
 */
export const walkOutdatedTeam = async (page, snap) => {
  const controls = page.getByTestId('deep-water-team-controls')
  await controls.getByText('DeepWater needs updating for this team', { exact: false }).waitFor()
  assert.deepEqual(await controls.getByTestId('deep-water-team-control').allInnerTexts(),
    ['Update DeepWater', 'Turn off DeepWater'])
  await snap(page, '14b-owner-outdated.png')
  await controls.getByRole('button', { name: 'Update DeepWater' }).click()
  await controls.getByText('DeepWater is on for this team.', { exact: false }).waitFor()
  assert.deepEqual(await controls.getByTestId('deep-water-team-control').allInnerTexts(), ['Turn off DeepWater'])
}
