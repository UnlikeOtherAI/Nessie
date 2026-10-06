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
 * - the toolbar's Classifier menu offers the three answer types, and each
 *   places a card already set up for it;
 * - a card has one connector per outcome that continues; an outcome set to
 *   stop loses its connector and is named in the card's footer, and the
 *   connection that left it goes with it;
 * - dragging from an outcome's connector to a step connects that outcome, a
 *   second drag from the same connector is refused, and each outcome takes
 *   its own step;
 * - the save posts `classify` with the step's configuration, every step on a
 *   path carrying its `branch`, in the order the worker runs them;
 * - after a test run the card marks the outcome taken and the other paths
 *   read as skipped;
 * - a yes/no gate is a card with a single connector, and a score card has one
 *   per range;
 * - a workflow an agent authored opens as the tree it runs, laid out inside
 *   the canvas, with its paths read from the steps; the read-only preview
 *   draws the same tree, and the card stays legible in a dark theme.
 *
 * Every state is shot under e2e/screenshots/workflow-classifier/.
 */

const SHOTS = resolve(REPO_ROOT, 'e2e/screenshots/workflow-classifier')
const FIXTURE = `${ADMIN_URL}/e2e/workflow-classifier/index.html`

const admin = await startAdmin()
const browser = await launchBrowser()
const errors = []

const card = (page, label) =>
  page.locator('[data-workflow-card]').filter({ has: page.getByText(label, { exact: true }) }).first()

/** Move a card so its top-left corner lands at a canvas position. */
const moveCard = async (page, label, x, y) => {
  const canvas = await page.locator('[data-workflow-canvas]').boundingBox()
  const box = await card(page, label).boundingBox()
  // Grab the title, clear of every connector.
  await page.mouse.move(box.x + 100, box.y + 18)
  await page.mouse.down()
  await page.mouse.move(canvas.x + x + 100, canvas.y + y + 18, { steps: 6 })
  await page.mouse.up()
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
  // The canvas reads the connector under the pointer from state its last
  // move set; a person pauses there before letting go, and so does this.
  await page.waitForTimeout(120)
  await page.mouse.up()
  await page.waitForTimeout(60)
}

const outcomeConnector = (page, label, outcome) =>
  card(page, label).locator(`[data-workflow-handle-kind="output"][data-workflow-port="${outcome}"]`)
const inputConnector = (page, label) => card(page, label).locator('[data-workflow-handle-kind="input"]')
const connectionCount = (page) => page.locator('[data-workflow-canvas] svg g').count()
const fixtureWrites = (page) => page.evaluate(() => window.__workflowClassifierFixture.writes)

/** Open one of the toolbar's menus and pick an entry by its visible text. */
const addNode = async (page, menu, entry) => {
  await page.getByRole('button', { name: menu, exact: true }).click()
  await page.getByRole('menuitem', { name: entry }).first().click()
}

const open = async (page, query = '') => {
  await page.goto(`${FIXTURE}${query}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
  await page.getByText('Add workflow node', { exact: true }).waitFor({ timeout: 120_000 })
}

const shot = (page, name) => page.screenshot({ path: resolve(SHOTS, `${name}.png`) })

try {
  const html = await (await fetch(ADMIN_URL)).text()
  if (adminMode() === 'dev') assert.ok(html.includes('@vite/client'), 'verification must use the worktree dev server')
  await mkdir(SHOTS, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (error) => errors.push(String(error)))

  // --- Pick one option: three outcomes, one of which stops -----------------
  await open(page)
  await page.getByRole('button', { name: 'Let a classifier decide' }).first().click()
  assert.deepEqual(
    await page.getByRole('menuitem').evaluateAll((nodes) => nodes.map((node) => node.textContent?.split(' — ')[0])),
    ['Pick one option', 'Yes or no', 'Score'],
    'the Classifier menu offers the three answer types',
  )
  await page.getByRole('menuitem', { name: /^Pick one option/ }).click()
  const triage = 'What does it need?'
  await page.getByLabel('Label', { exact: true }).fill(triage)
  assert.equal(await card(page, triage).getAttribute('data-workflow-card-type'), 'classifier')
  assert.equal(await card(page, triage).locator('[data-workflow-port]').count(), 2, 'a new choice has two outcomes')
  assert.equal(
    await card(page, triage).locator('[data-workflow-handle-kind="output"]:not([data-workflow-port])').count(),
    0,
    'a classifier has no connector that is not an outcome',
  )

  await page.getByLabel('Question', { exact: true }).fill('Co tahle žádost potřebuje? Count slang and mispelled requests too.')
  await page.getByLabel('Name of outcome 1').fill('Needs a specialist')
  await page.getByLabel('When to choose Needs a specialist').fill('Hard, risky or multi-step.')
  await page.getByLabel('Name of outcome 2').fill('Needs research')
  await page.getByLabel('When to choose Needs research').fill('Facts are missing.')
  await page.getByRole('button', { name: 'Add outcome', exact: true }).click()
  await page.getByLabel('Name of outcome 3').fill('Nothing to do')
  await page.getByLabel('When to choose Nothing to do').fill('Thanks, spam or already solved.')
  assert.equal(await card(page, triage).locator('[data-workflow-port]').count(), 3, 'each outcome gets a connector')
  await page.getByLabel('What happens after Nothing to do').selectOption('stop')
  assert.equal(await card(page, triage).locator('[data-workflow-port]').count(), 2, 'an outcome that stops has no connector')
  await card(page, triage).getByText('Stops on: Nothing to do', { exact: true }).waitFor()
  assert.equal((await page.getByTestId('classifier-paths-summary').innerText()).trim(), '2 paths out · 1 outcome stops')

  await addNode(page, 'All tools', /^Web Fetch/)
  await addNode(page, 'Top-level agents', /^Specialist/)
  await addNode(page, 'Top-level agents', /^Researcher/)
  await moveCard(page, 'Web Fetch', 28, 300)
  await moveCard(page, triage, 356, 268)
  await moveCard(page, 'Specialist', 760, 150)
  await moveCard(page, 'Researcher', 760, 470)

  await connect(page, card(page, 'Web Fetch').locator('[data-workflow-handle-kind="output"]'), inputConnector(page, triage))
  await connect(page, outcomeConnector(page, triage, 'option-1'), inputConnector(page, 'Specialist'))
  assert.equal(await connectionCount(page), 2)
  // The same outcome cannot take a second step, and a step cannot take a second path.
  await connect(page, outcomeConnector(page, triage, 'option-1'), inputConnector(page, 'Researcher'))
  assert.equal(await connectionCount(page), 2, 'one connector takes one connection')
  await connect(page, outcomeConnector(page, triage, 'option-2'), inputConnector(page, 'Researcher'))
  assert.equal(await connectionCount(page), 3, 'each outcome takes its own step')

  await card(page, triage).click({ position: { x: 100, y: 18 } })
  await shot(page, '01-choice-three-outcomes')

  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await page.waitForFunction(() => window.__workflowClassifierFixture.writes.some((write) => write.path === '/api/workflows'))
  const created = (await fixtureWrites(page)).find((write) => write.path === '/api/workflows').body
  const steps = created.graph.steps
  assert.deepEqual(steps.map((step) => step.type), ['tool_call', 'classify', 'agent_task', 'agent_task'])
  const classify = steps[1]
  assert.equal(classify.input.kind, 'choice')
  assert.deepEqual(classify.input.options.map((option) => [option.id, option.label]), [
    ['option-1', 'Needs a specialist'], ['option-2', 'Needs research'], ['option-3', 'Nothing to do'],
  ])
  assert.deepEqual(classify.input.stopOutcomes, ['option-3'])
  assert.equal(steps[0].branch, undefined, 'a step before the classifier is on the main path')
  assert.deepEqual(steps[2].branch, { outcome: 'option-1', step: classify.id }, 'the first outcome\'s step carries its branch')
  assert.deepEqual(steps[3].branch, { outcome: 'option-2', step: classify.id })

  // The saved workflow reopens from the server's copy: paths are read from the steps.
  await page.waitForFunction(() => {
    const fixture = window.__workflowClassifierFixture
    return fixture.saved(fixture.newTemplateId)
  })
  await page.getByText('Workflow saved', { exact: true }).waitFor({ state: 'detached', timeout: 15_000 }).catch(() => undefined)
  assert.equal(await connectionCount(page), 3, 'the connections survive the save')

  // --- A test run marks the outcome taken ---------------------------------
  await page.evaluate(() => { window.__workflowClassifierFixture.nextOutcome = 'option-2' })
  await page.getByRole('button', { name: 'Test run', exact: true }).first().click()
  await card(page, 'Specialist').getByText('Skipped', { exact: false }).waitFor({ timeout: 30_000 })
  await card(page, 'Researcher').getByText('Completed', { exact: false }).waitFor()
  await card(page, triage).getByText('87%', { exact: true }).waitFor()
  assert.equal(
    (await card(page, triage).locator('[data-workflow-outcome="option-2"]').innerText()).replace(/\s+/g, ' ').trim(),
    '87% Needs research',
    'the card marks the outcome the run took',
  )
  await shot(page, '02-test-run-outcome-taken')

  // --- Stopping an outcome removes the connection that left it -------------
  await card(page, triage).click({ position: { x: 100, y: 18 } })
  await page.getByLabel('What happens after Needs research').selectOption('stop')
  await page.waitForFunction(
    (count) => document.querySelectorAll('[data-workflow-card-type="classifier"] [data-workflow-port]').length === count,
    1,
  )
  assert.equal(await connectionCount(page), 2, 'the connection goes with its outcome')
  await shot(page, '03-outcome-set-to-stop')

  // --- Yes or no: a gate with a single path out ----------------------------
  await open(page)
  await addNode(page, 'Let a classifier decide', /^Yes or no/)
  assert.equal(await card(page, 'Gate').locator('[data-workflow-port]').count(), 1, 'a gate has one connector')
  assert.equal(await card(page, 'Gate').locator('[data-workflow-port="yes"]').count(), 1)
  await card(page, 'Gate').getByText('Stops on: No', { exact: true }).waitFor()
  await page.getByLabel('Question', { exact: true }).fill('Is this worth waking an agent for?')
  await page.getByLabel('Yes from (%)').fill('80')
  await page.getByLabel('What counts as yes (optional)').fill('A customer is blocked or money is at risk.')
  await addNode(page, 'Top-level agents', /^Specialist/)
  await moveCard(page, 'Gate', 300, 300)
  await moveCard(page, 'Specialist', 700, 292)
  await connect(page, outcomeConnector(page, 'Gate', 'yes'), inputConnector(page, 'Specialist'))
  assert.equal(await connectionCount(page), 1)
  await card(page, 'Gate').click({ position: { x: 100, y: 18 } })
  await shot(page, '04-yes-no-gate')
  // Letting "no" continue gives it a connector of its own.
  await page.getByLabel('What happens after No').selectOption('continue')
  assert.equal(await card(page, 'Gate').locator('[data-workflow-port]').count(), 2)
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await page.waitForFunction(() => window.__workflowClassifierFixture.writes.some((write) => write.path === '/api/workflows'))
  const gate = (await fixtureWrites(page)).find((write) => write.path === '/api/workflows').body.graph.steps[0]
  assert.deepEqual(
    { kind: gate.input.kind, stops: gate.input.stopOutcomes, threshold: gate.input.threshold },
    { kind: 'yes_no', stops: undefined, threshold: 80 },
  )

  // --- Score: one connector per range of 0–100 ----------------------------
  await open(page)
  await addNode(page, 'Let a classifier decide', /^Score/)
  assert.equal(await card(page, 'Score').locator('[data-workflow-port]').count(), 2)
  await page.getByLabel('Question', { exact: true }).fill('How urgent is this request?')
  await page.getByLabel('Level 1', { exact: true }).fill('Can wait')
  await page.getByLabel('Level 2', { exact: true }).fill('Needs an answer now')
  await page.getByLabel('Name of range 1').fill('Later')
  await page.getByLabel('Name of range 2').fill('Today')
  await page.getByLabel('Where Today starts').fill('40')
  await page.getByRole('button', { name: 'Add range', exact: true }).click()
  await page.getByLabel('Name of range 3').fill('Urgent')
  await page.getByLabel('Where Urgent starts').fill('75')
  assert.equal(await card(page, 'Score').locator('[data-workflow-port]').count(), 3, 'each range is an outcome')
  await moveCard(page, 'Score', 380, 280)
  await shot(page, '05-score-ranges')

  // --- A workflow an agent authored opens as the tree it runs -------------
  await open(page, '?template=tree')
  await card(page, 'Researcher').waitFor()
  assert.equal(await connectionCount(page), 4, 'every path is read from the steps, with no saved layout')
  const position = async (label) => (await card(page, label).boundingBox())
  assert.ok((await position('Specialist')).x > (await position('What does it need?')).x, 'steps run left to right')
  assert.ok((await position('Search the web')).y > (await position('Specialist')).y, 'each outcome has its own row')
  const canvasBox = await page.locator('[data-workflow-canvas]').boundingBox()
  const lastCard = await position('Researcher')
  assert.ok(lastCard.x + lastCard.width <= canvasBox.x + canvasBox.width, 'the whole tree is on the canvas')
  await card(page, 'What does it need?').click({ position: { x: 100, y: 18 } })
  await shot(page, '06-agent-authored-tree')
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await page.waitForFunction(() => window.__workflowClassifierFixture.writes.some((write) => write.method === 'PUT'))
  const resaved = (await fixtureWrites(page)).find((write) => write.method === 'PUT').body.graph.steps
  assert.deepEqual(
    resaved.map((step) => [step.id, step.branch?.outcome]),
    [['read', undefined], ['triage', undefined], ['specialist', 'specialist'], ['look', 'research'], ['researcher', 'research']],
    'opening and saving an agent-authored tree changes neither its order nor its paths',
  )

  // --- The read-only preview draws the same tree --------------------------
  await page.goto(`${FIXTURE}?view=preview`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
  const full = page.getByTestId('full-preview')
  await full.locator('[data-workflow-card-type="classifier"]').waitFor({ timeout: 120_000 })
  assert.equal(await full.locator('[data-workflow-card]').count(), 5)
  assert.equal(await full.locator('svg g').count(), 4, 'the preview draws every path')
  assert.equal(await full.locator('[data-workflow-handle-kind]').count(), 0, 'a preview has no connectors to drag')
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
