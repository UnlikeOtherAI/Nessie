import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT, adminMode } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The classifier step in the real workflow designer, over a stubbed API
 * (docs/standards/workflow-classifier.md). What it pins:
 *
 * - the palette's Classifier tile offers the three answer types, and each
 *   places a card already set up for it;
 * - a card has one connector per outcome that continues; an outcome set to
 *   stop loses its connector and is named on the card, and the connection
 *   that left it goes with it;
 * - the "+" on an open outcome adds that outcome's first step, connected;
 *   dragging from an outcome's connector to a step connects that outcome, a
 *   second drag from the same connector is refused, and each outcome takes
 *   its own step;
 * - the save posts `classify` with the step's configuration, every step on a
 *   path carrying its `branch`, in the order the worker runs them;
 * - after a test run the card marks the outcome taken and the other paths
 *   read as skipped;
 * - a yes/no gate is a card with a single connector, and a score card has one
 *   per range;
 * - a workflow an agent authored opens as the tree it runs, fitted into view,
 *   with its paths read from the steps; the read-only preview draws the same
 *   tree, and the card stays legible in a dark theme.
 *
 * Every state is shot under e2e/screenshots/workflow-classifier/.
 */

const SHOTS = resolve(REPO_ROOT, 'e2e/screenshots/workflow-classifier')
const FIXTURE = `${ADMIN_URL}/e2e/workflow-classifier/index.html`
const CARDS = '[data-workflow-node-id]:not([data-workflow-handle-kind]):not([data-workflow-node-add])'

const admin = await startAdmin()
const browser = await launchBrowser()
const errors = []

const card = (page, label) =>
  page.locator(CARDS).filter({ has: page.getByText(label, { exact: true }) }).first()

/** Drag a card by a distance on screen, holding it by its name. */
const moveCardBy = async (page, label, dx, dy) => {
  const box = await card(page, label).boundingBox()
  await page.mouse.move(box.x + 90, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + 90 + dx, box.y + 20 + dy, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(60)
}

/** Select a card the way a person does: a press on its name that does not move. */
const selectCard = async (page, label) => {
  const box = await card(page, label).boundingBox()
  await page.mouse.click(box.x + 90, box.y + 20)
  await page.getByTestId('workflow-step-settings').waitFor()
}

const centre = async (locator) => {
  const box = await locator.boundingBox()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Drag from one connector to another, the way a person draws a connection. */
const connect = async (page, from, to) => {
  const start = await centre(from)
  const end = await centre(to)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 4 })
  await page.mouse.move(end.x, end.y, { steps: 4 })
  // Release without waiting for a render of the last pointer move.
  await page.mouse.up()
  await page.waitForTimeout(60)
}

const outcomeConnector = (page, label, outcome) =>
  card(page, label).locator(`[data-workflow-handle-kind="output"][data-workflow-port="${outcome}"]`)
const inputConnector = (page, label) => card(page, label).locator('[data-workflow-handle-kind="input"]')
const outcomeCount = (page, label) => card(page, label).locator('[data-workflow-handle-kind="output"]').count()
const connectionCount = (page) => page.locator('[data-workflow-connection]').count()
const fixtureWrites = (page) => page.evaluate(() => window.__workflowClassifierFixture.writes)
const worldPosition = (page, label) =>
  card(page, label).evaluate((node) => ({
    x: Number.parseFloat(node.style.left),
    y: Number.parseFloat(node.style.top),
  }))

/** Press a palette tile and pick one of that kind's steps. */
const addFromPalette = async (page, group, entry) => {
  await page.locator(`[data-workflow-palette="${group}"]`).click()
  await page.getByRole('menu').getByRole('menuitem', { name: entry }).click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
}

const open = async (page, query = '') => {
  await page.goto(`${FIXTURE}${query}`, { timeout: 300_000, waitUntil: 'domcontentloaded' })
  await page.getByTestId('workflow-canvas').waitFor({ timeout: 300_000 })
}

const shot = async (page, name) => {
  // Menus and the settings panel slide in; the picture is of the settled screen.
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

try {
  const html = await (await fetch(ADMIN_URL)).text()
  if (adminMode() === 'dev') assert.ok(html.includes('@vite/client'), 'verification must use the worktree dev server')
  await mkdir(SHOTS, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (error) => errors.push(String(error)))

  // --- Pick one option: three outcomes, one of which stops -----------------
  await open(page)
  await page.locator('[data-workflow-palette="classifier"]').click()
  const kinds = page.getByRole('menu').getByRole('menuitem')
  assert.equal(await kinds.count(), 3, 'the Classifier tile offers the three answer types')
  for (const name of [/^Pick one option/, /^Yes or no/, /^Score/]) {
    assert.equal(await page.getByRole('menu').getByRole('menuitem', { name }).count(), 1)
  }
  await shot(page, '00-palette-classifier')
  await page.getByRole('menu').getByRole('menuitem', { name: /^Pick one option/ }).click()
  await page.getByTestId('workflow-step-settings').waitFor()

  const triage = 'What does it need?'
  await page.getByLabel('Name', { exact: true }).fill(triage)
  assert.equal(await card(page, triage).getAttribute('data-workflow-node-kind'), 'classifier')
  assert.equal(await outcomeCount(page, triage), 2, 'a new choice has two outcomes, and no connector that is not one')

  await page.getByLabel('Question', { exact: true }).fill('Co tahle žádost potřebuje? Count slang and mispelled requests too.')
  await page.getByLabel('Name of outcome 1').fill('Needs a specialist')
  await page.getByLabel('When to choose Needs a specialist').fill('Hard, risky or multi-step.')
  await page.getByLabel('Name of outcome 2').fill('Needs research')
  await page.getByLabel('When to choose Needs research').fill('Facts are missing.')
  await page.getByRole('button', { name: 'Add outcome', exact: true }).click()
  await page.getByLabel('Name of outcome 3').fill('Nothing to do')
  await page.getByLabel('When to choose Nothing to do').fill('Thanks, spam or already solved.')
  assert.equal(await outcomeCount(page, triage), 3, 'each outcome gets a connector')
  await page.getByLabel('What happens after Nothing to do').selectOption('stop')
  assert.equal(await outcomeCount(page, triage), 2, 'an outcome that stops has no connector')
  assert.equal(
    (await card(page, triage).locator('[data-workflow-stops]').innerText()).trim(),
    'Stops on: Nothing to do',
  )
  assert.equal((await page.getByTestId('classifier-paths-summary').innerText()).trim(), '2 paths out · 1 outcome stops')

  // The "+" on an open outcome adds that outcome's first step, connected to it.
  await card(page, triage).locator('[data-workflow-node-add][data-workflow-port="option-1"]').click()
  const menu = page.getByRole('menu')
  assert.equal(await menu.getByRole('menuitem', { name: /^Triggers/ }).count(), 0, 'no trigger after a step')
  await menu.getByRole('menuitem', { name: /^Agents/ }).click()
  await menu.getByRole('menuitem', { name: /Specialist/ }).click()
  await card(page, 'Specialist').waitFor()
  assert.equal(await connectionCount(page), 1, 'the new step is connected to the outcome')
  assert.equal(
    await card(page, triage).locator('[data-workflow-node-add][data-workflow-port="option-1"]').count(),
    0,
    'that outcome is no longer open',
  )
  const specialistAt = await worldPosition(page, 'Specialist')
  const triageAt = await worldPosition(page, triage)
  assert.ok(specialistAt.x > triageAt.x && specialistAt.y > triageAt.y, 'it lands beside its outcome, below the name')

  // Dragging from an outcome's connector connects that outcome.
  await addFromPalette(page, 'agents', /Researcher/)
  await moveCardBy(page, 'Researcher', 300, 190)
  await addFromPalette(page, 'tools', /^Web Fetch/)
  await moveCardBy(page, 'Web Fetch', -420, -80)
  // Losing the window before release must never turn a hover into a saved link.
  const startDrag = await centre(card(page, 'Web Fetch').locator('[data-workflow-handle-kind="output"]'))
  const endDrag = await centre(inputConnector(page, triage))
  await page.mouse.move(startDrag.x, startDrag.y)
  await page.mouse.down()
  await page.mouse.move(endDrag.x, endDrag.y, { steps: 4 })
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.equal(await connectionCount(page), 1, 'an interrupted drag does not connect')
  await connect(page, card(page, 'Web Fetch').locator('[data-workflow-handle-kind="output"]'), inputConnector(page, triage))
  assert.equal(await connectionCount(page), 2)
  // The same outcome cannot take a second step, and a step cannot take a second path.
  await connect(page, outcomeConnector(page, triage, 'option-1'), inputConnector(page, 'Researcher'))
  assert.equal(await connectionCount(page), 2, 'one connector takes one connection')
  await connect(page, outcomeConnector(page, triage, 'option-2'), inputConnector(page, 'Researcher'))
  assert.equal(await connectionCount(page), 3, 'each outcome takes its own step')

  await selectCard(page, triage)
  await shot(page, '01-choice-three-outcomes')

  // A new workflow keeps one button: it is created, and from then on saves itself.
  await page.getByRole('button', { name: 'Create workflow', exact: true }).first().click()
  await page.waitForFunction(() => window.__workflowClassifierFixture.writes.some((write) => write.path === '/api/v1/workflows'))
  const created = (await fixtureWrites(page)).find((write) => write.path === '/api/v1/workflows').body
  const steps = created.graph.steps
  assert.deepEqual(steps.map((step) => step.type), ['tool_call', 'classify', 'agent_task', 'agent_task'])
  const classify = steps[1]
  assert.equal(classify.input.kind, 'choice')
  assert.deepEqual(classify.input.options.map((option) => [option.id, option.label]), [
    ['option-1', 'Needs a specialist'], ['option-2', 'Needs research'], ['option-3', 'Nothing to do'],
  ])
  assert.deepEqual(classify.input.stopOutcomes, ['option-3'])
  assert.equal(steps[0].branch, undefined, 'a step before the classifier is on the main path')
  assert.deepEqual(steps[2].branch, { outcome: 'option-1', step: classify.id }, 'a step on a path carries its branch')
  assert.deepEqual(steps[3].branch, { outcome: 'option-2', step: classify.id })

  // The saved workflow reopens from the server's copy: paths are read from the steps.
  await page.waitForFunction(() => {
    const fixture = window.__workflowClassifierFixture
    return fixture.saved(fixture.newTemplateId)
  })
  await page.waitForTimeout(600)
  assert.equal(await connectionCount(page), 3, 'the connections survive the save')

  // --- A test run marks the outcome taken ---------------------------------
  await page.evaluate(() => { window.__workflowClassifierFixture.nextOutcome = 'option-2' })
  await page.getByRole('button', { name: 'Test run', exact: true }).first().click()
  await card(page, 'Specialist').getByText('Skipped', { exact: true }).waitFor({ timeout: 30_000 })
  await card(page, 'Researcher').getByText('Completed', { exact: true }).waitFor()
  await card(page, triage).getByText('87%', { exact: true }).waitFor()
  assert.equal(
    (await card(page, triage).locator('[data-workflow-outcome="option-2"]').innerText()).replace(/\s+/g, ' ').trim(),
    '87% Needs research',
    'the card marks the outcome the run took',
  )
  await shot(page, '02-test-run-outcome-taken')

  // --- Stopping an outcome removes the connection that left it -------------
  await selectCard(page, triage)
  await page.getByLabel('What happens after Needs research').selectOption('stop')
  await page.waitForFunction(
    (count) => document.querySelectorAll('[data-workflow-node-kind="classifier"] [data-workflow-handle-kind="output"]').length === count,
    1,
  )
  assert.equal(await connectionCount(page), 2, 'the connection goes with its outcome')
  await shot(page, '03-outcome-set-to-stop')

  // The removed id can be reused, but the surviving fourth name still belongs to its original path.
  const addOutcome = page.getByRole('button', { name: 'Add outcome', exact: true })
  await addOutcome.click()
  await page.getByRole('button', { name: 'Remove Needs research', exact: true }).click()
  await addOutcome.click()
  const choice = page.getByTestId('workflow-step-settings')
  assert.equal(await choice.locator('[data-classifier-outcome="option-4"] input').inputValue(), 'Option 4')
  assert.equal(await choice.locator('[data-classifier-outcome="option-2"] input').inputValue(), 'Option 5')
  assert.equal(await page.getByLabel('What happens after Option 5').inputValue(), 'continue')
  assert.equal(await connectionCount(page), 2, 'an unrelated connected path survives removal and re-addition')

  // --- Yes or no: a gate with a single path out ----------------------------
  await open(page)
  await addFromPalette(page, 'classifier', /^Yes or no/)
  assert.equal(await outcomeCount(page, 'Gate'), 1, 'a gate has one connector')
  assert.equal(await card(page, 'Gate').locator('[data-workflow-port="yes"][data-workflow-handle-kind]').count(), 1)
  assert.equal((await card(page, 'Gate').locator('[data-workflow-stops]').innerText()).trim(), 'Stops on: No')
  await page.getByLabel('Question', { exact: true }).fill('Is this worth waking an agent for?')
  await page.getByLabel('Yes from (%)').fill('80')
  await page.getByLabel('What counts as yes (optional)').fill('A customer is blocked or money is at risk.')
  await card(page, 'Gate').locator('[data-workflow-node-add][data-workflow-port="yes"]').click()
  await page.getByRole('menu').getByRole('menuitem', { name: /^Agents/ }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: /Specialist/ }).click()
  await card(page, 'Specialist').waitFor()
  assert.equal(await connectionCount(page), 1)
  await selectCard(page, 'Gate')
  await shot(page, '04-yes-no-gate')
  // Letting "no" continue gives it a connector of its own.
  await page.getByLabel('What happens after No').selectOption('continue')
  assert.equal(await outcomeCount(page, 'Gate'), 2)
  await addFromPalette(page, 'agents', /Researcher/)
  const negative = outcomeConnector(page, 'Gate', 'no')
  const researcher = inputConnector(page, 'Researcher')
  await negative.press('Enter')
  assert.equal(await negative.getAttribute('aria-pressed'), 'true')
  assert.equal(await outcomeConnector(page, 'Gate', 'yes').getAttribute('aria-pressed'), 'false')
  await researcher.press('Space')
  assert.equal(await negative.getAttribute('aria-pressed'), 'false')
  assert.equal(await connectionCount(page), 2, 'keyboard activation joins the chosen outcome exactly once')
  // A new workflow keeps one button: it is created, and from then on saves itself.
  await page.getByRole('button', { name: 'Create workflow', exact: true }).first().click()
  await page.waitForFunction(() => window.__workflowClassifierFixture.writes.some((write) => write.path === '/api/v1/workflows'))
  const gateSteps = (await fixtureWrites(page)).find((write) => write.path === '/api/v1/workflows').body.graph.steps
  const gate = gateSteps[0]
  assert.deepEqual(gateSteps[2].branch, { outcome: 'no', step: gate.id })
  assert.deepEqual(
    { kind: gate.input.kind, stops: gate.input.stopOutcomes, threshold: gate.input.threshold },
    { kind: 'yes_no', stops: undefined, threshold: 80 },
  )

  // --- Score: one connector per range of 0–100 ----------------------------
  await open(page)
  await addFromPalette(page, 'classifier', /^Score/)
  assert.equal(await outcomeCount(page, 'Score'), 2)
  const scoreName = card(page, 'Score').getByRole('button', { name: 'Score', exact: true })
  const question = page.getByLabel('Question', { exact: true })
  const urgency = 'How urgent is this request?'
  await question.fill(urgency)
  await page.waitForFunction(text => Object.entries(localStorage).some(([key, value]) =>
    key.endsWith(':nessie.admin.workflow-designer.draft.new')
      && JSON.parse(value).nodes.some(node => node.config.instructions === text)), urgency)
  assert.equal(await scoreName.getAttribute('aria-expanded'), 'true', 'writing a draft keeps step settings open')
  assert.ok(await question.evaluate(field => field === document.activeElement))
  for (const key of ['Enter', 'Space']) {
    await page.getByRole('button', { name: 'Close step settings' }).click()
    assert.equal(await scoreName.getAttribute('aria-expanded'), 'false')
    await scoreName.press(key)
    assert.equal(await question.inputValue(), urgency, `${key} reopens the edited step`)
    assert.equal(await scoreName.getAttribute('aria-expanded'), 'true')
  }
  await page.getByLabel('Level 1', { exact: true }).fill('Can wait')
  await page.getByLabel('Level 2', { exact: true }).fill('Needs an answer now')
  await page.getByLabel('Name of range 1').fill('Later')
  await page.getByLabel('Name of range 2').fill('Today')
  await page.getByLabel('Where Today starts').fill('40')
  await page.getByRole('button', { name: 'Add range', exact: true }).click()
  await page.getByLabel('Name of range 3').fill('Urgent')
  await page.getByLabel('Where Urgent starts').fill('75')
  assert.equal(await outcomeCount(page, 'Score'), 3, 'each range is an outcome')
  await shot(page, '05-score-ranges')

  // Removing the first range promotes its successor. Its locked start must
  // still be zero, including when a later boundary already occupies 99.
  await page.getByLabel('Where Urgent starts').fill('99')
  await page.getByRole('button', { name: 'Remove Later', exact: true }).click()
  await page.waitForFunction(() => Object.entries(localStorage).some(([key, value]) =>
    key.endsWith(':nessie.admin.workflow-designer.draft.new')
      && JSON.parse(value).nodes.some(node => node.config.bands?.[0]?.label === 'Today')))
  assert.equal(await scoreName.getAttribute('aria-expanded'), 'true', 'the inspector stays open after removing a range')
  const firstStart = page.getByLabel('Where Today starts')
  assert.equal(await firstStart.inputValue(), '0')
  assert.ok(await firstStart.isDisabled())
  assert.equal(await outcomeCount(page, 'Score'), 2)
  await page.getByLabel('Name of range 1').fill('Range 3')
  const addRange = page.getByRole('button', { name: 'Add range', exact: true })
  for (let count = 3; count <= 8; count += 1) {
    await addRange.click()
    assert.equal(await outcomeCount(page, 'Score'), count)
    assert.equal(await page.getByLabel(`Name of range ${count - 1}`, { exact: true }).inputValue(), `Range ${count + 1}`)
    assert.equal(await page.getByLabel('Where Urgent starts').inputValue(), '99')
  }
  assert.ok(await addRange.isDisabled())
  const settings = page.getByTestId('workflow-step-settings')
  const starts = settings.locator('[data-classifier-outcome] input[type="number"]')
  assert.deepEqual(await starts.evaluateAll(inputs => inputs.map(input => input.valueAsNumber)),
    [0, 50, 75, 87, 93, 96, 98, 99])
  assert.equal(await settings.getByText(/Ranges must start at 0/).count(), 0)

  // --- A workflow an agent authored opens as the tree it runs -------------
  await open(page, '?template=tree')
  await card(page, 'Researcher').waitFor()
  assert.equal(await connectionCount(page), 4, 'every path is read from the steps, with no saved layout')
  assert.ok(
    (await worldPosition(page, 'Specialist')).x > (await worldPosition(page, 'What does it need?')).x,
    'steps run left to right',
  )
  assert.ok(
    (await worldPosition(page, 'Search the web')).y > (await worldPosition(page, 'Specialist')).y,
    'each outcome has its own row',
  )
  const canvasBox = await page.getByTestId('workflow-canvas').boundingBox()
  const lastCard = await card(page, 'Researcher').boundingBox()
  assert.ok(lastCard.x + lastCard.width <= canvasBox.x + canvasBox.width, 'the whole tree is fitted into view')
  await shot(page, '06-agent-authored-tree')
  // An open workflow has no Save: it saves itself as it changes, so renaming it
  // writes the graph exactly as it stands.
  assert.equal(await page.getByRole('button', { name: /^(Save|Create workflow)$/ }).count(), 0)
  await page.getByRole('textbox', { name: 'Workflow name' }).fill('Agent-authored triage')
  await page.waitForFunction(() => window.__workflowClassifierFixture.writes.some((write) => write.method === 'PUT'))
  const resaved = (await fixtureWrites(page)).find((write) => write.method === 'PUT').body.graph.steps
  assert.deepEqual(
    resaved.map((step) => [step.id, step.branch?.outcome]),
    [['read', undefined], ['triage', undefined], ['specialist', 'specialist'], ['look', 'research'], ['researcher', 'research']],
    'opening and saving an agent-authored tree changes neither its order nor its paths',
  )

  // --- The read-only preview draws the same tree --------------------------
  await page.goto(`${FIXTURE}?view=preview`, { timeout: 300_000, waitUntil: 'domcontentloaded' })
  const full = page.getByTestId('full-preview')
  await full.locator('[data-workflow-node-kind="classifier"]').waitFor({ timeout: 300_000 })
  assert.equal(await full.locator(CARDS).count(), 5)
  assert.equal(await full.locator('[data-workflow-connection]').count(), 4, 'the preview draws every path')
  assert.equal(await full.locator('[data-workflow-handle-kind]').count(), 0, 'a preview has no connectors to drag')
  assert.equal(await full.locator('[data-workflow-step-name]').count(), 0, 'a preview has no step settings buttons')
  await shot(page, '07-read-only-preview')

  // --- A dark theme: the whiteboard stays light and the card legible -------
  await open(page, '?template=tree&theme=midnight')
  await card(page, 'Researcher').waitFor()
  await shot(page, '08-midnight-theme')

  assert.deepEqual(errors, [], 'the designer rendered without a page error')
  console.log(`workflow-classifier: passed — screenshots in ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
