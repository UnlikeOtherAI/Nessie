import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { checkEditor, checkInspector } from './visual-checks.mjs'
import { checkWorkflowPublication } from './publication.mjs'
import { checkRunCancellation } from './run-cancellation.mjs'
import { checkSamplePicker } from './sample-picker.mjs'
import { checkLinkedWorkflowLoad, checkWorkflowLoad, checkWorkflowSaveRetry } from './load-recovery.mjs'

async function checkGateConditions(page, tap) {
  await tap(page.locator('[data-workflow-node-id="passed"] [data-workflow-node-card]'))
  const add = page.getByRole('button', { name: '+ JMESPath condition', exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const remove = number => page.getByRole('button', { name: `Remove condition ${number}`, exact: true })
  const first = await field('Condition 1').inputValue()
  for (const number of [2, 3]) {
    await tap(add)
    await field(`Condition ${number}`).fill(`ticket.priority == 'priority-${number}'`)
    await field(`Outcome for condition ${number}`).fill(`result-${number}`)
  }
  await remove(2).press('Enter')
  assert.equal(await add.evaluate(button => button === document.activeElement), true)
  assert.equal(await remove(3).count(), 0)
  assert.equal(await field('Condition 2').inputValue(), "ticket.priority == 'priority-3'")
  assert.equal(await field('Outcome for condition 2').inputValue(), 'result-3')
  await tap(remove(2))
  assert.equal(await field('Condition 1').inputValue(), first)
  assert.equal(await field('Outcome for condition 1').inputValue(), 'pass')
  await tap(page.getByRole('button', { name: 'Close step settings' }))
  return first
}

export async function exerciseTouchAndV2(browser, open, shoot) {
  // A tablet shows the canvas, the
  // palette and the settings beside the canvas, with 44 px controls under a
  // finger; the fitted chain starts at the beginning when it cannot all fit.
  const tablet = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { height: 1024, width: 768 } })
  tablet.setDefaultNavigationTimeout(300_000)
  {
    const { errors, page } = await open(tablet, 'saved', 5)
    const level = await page.getByTestId('workflow-zoom-level').boundingBox()
    assert.ok(level.height >= 44, `controls are ${level.height} px tall under a finger`)
    const groups = await page.locator('[data-workflow-palette]').evaluateAll(items =>
      items.map(el => el.dataset.workflowPalette).sort())
    assert.deepEqual(groups, ['agents', 'classifier', 'tools', 'transform', 'trigger'])
    const canvas = await page.getByTestId('workflow-canvas').boundingBox()
    const first = await page.locator('[data-workflow-node-id="start"]:not([data-workflow-handle-kind])').boundingBox()
    assert.ok(first.x >= canvas.x && first.x + first.width <= canvas.x + canvas.width, 'the trigger is on screen')
    await shoot(page, 'tablet-saved')
    const fetchNode = page.locator('[data-workflow-node-id="fetch"]:not([data-workflow-handle-kind])')
    const connector = fetchNode.locator('[data-workflow-handle-kind="output"]')
    await connector.tap()
    assert.equal(await connector.getAttribute('aria-pressed'), 'true')
    await connector.tap()
    assert.equal(await connector.getAttribute('aria-pressed'), 'false')
    await fetchNode.locator('[data-workflow-node-card]').tap()
    const settings = page.getByTestId('workflow-step-settings')
    await settings.waitFor()
    assert.equal(await settings.getByLabel('Name').inputValue(), 'Fetch releases page')
    await shoot(page, 'tablet-saved-selected')
    // The palette's flyout is a bottom sheet under a finger.
    await page.locator('[data-workflow-palette="tools"]').tap()
    const menu = page.getByRole('menu')
    await menu.waitFor()
    await shoot(page, 'tablet-palette-tools')
    await menu.getByRole('menuitem', { name: /Detect a change/ }).tap()
    await page.waitForFunction(() => document.querySelectorAll('[data-workflow-node-id]:not([data-workflow-handle-kind])').length === 6)
    assert.deepEqual(errors, [])
    await page.close()
  }
  await checkSamplePicker(tablet, open, true)
  await tablet.close()

  const phone = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } })
  phone.setDefaultNavigationTimeout(300_000)
  await checkWorkflowLoad(phone)
  await checkWorkflowSaveRetry(phone)
  for (const scenario of ['saved', 'empty']) {
    const page = await phone.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=${scenario}`)
    await page.getByTestId('workflow-canvas').waitFor({ timeout: 300_000 })
    assert.equal(await page.getByTestId('workflow-canvas').count(), 1)
    if (scenario === 'saved') {
      const title = page.getByRole('textbox', { name: 'Workflow name', exact: true })
      await title.waitFor()
      await page.waitForFunction(() => document.querySelector('input[aria-label="Workflow name"]')?.value === 'Kubernetes release watch')
      await page.locator('[data-workflow-node-id="fetch"] [data-workflow-node-card]').waitFor()
      await shoot(page, 'phone-canvas')
    }
    await page.getByRole('button', { name: /Back/ }).click()
    await page.getByTestId('left-to').waitFor()
    assert.deepEqual(errors, [])
    await page.close()
  }
  for (const context of [phone, await browser.newContext({ viewport: { width: 1440, height: 900 } })]) {
    await checkLinkedWorkflowLoad(context)
    await checkRunCancellation(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=v2`)
    await page.getByTestId('workflow-canvas').waitFor({ timeout: 300_000 })
    const tap = locator => context === phone ? locator.tap() : locator.click()
    await checkEditor(page, context === phone ? 390 : 1440)
    const output = page.locator('[data-workflow-node-id="review"][data-workflow-handle-kind="output"]')
    await output.press('Space')
    assert.equal(await output.getAttribute('aria-pressed'), 'true')
    await output.press('Escape')
    assert.equal(await output.getAttribute('aria-pressed'), 'false')
    const review = page.locator('[data-workflow-node-id="review"] [data-workflow-node-card]')
    await tap(review)
    await page.getByRole('group', { name: 'Scenarios' }).waitFor()
    await checkInspector(page)
    await page.getByRole('button', { name: '+ Scenario', exact: true }).click()
    await page.getByLabel('JMESPath condition', { exact: true }).fill('ticket.priority == \'high\'')
    await page.getByRole('button', { name: 'Close step settings' }).click()
    await tap(page.getByRole('button', { name: 'Save', exact: true }))
    await page.getByText('Saved workflow', { exact: true }).waitFor()
    await tap(page.getByRole('button', { name: 'Advanced JSON' }))
    const graph = JSON.parse(await page.getByRole('textbox', { name: 'Advanced JSON' }).inputValue())
    const plan = graph.nodes.find(node => node.id === 'review').modelPlan
    assert.equal(plan.scenarios.length, 2)
    assert.equal(plan.scenarios.at(-1).isDefault, true)
    assert.equal(graph.nodes.filter(node => node.id === 'review').length, 1)
    await checkWorkflowPublication(page, tap, review)
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=v2-run`)
    await page.getByRole('button', { name: 'Request changes', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true)
    assert.equal(await page.locator('[data-workflow-node-id="review"] [data-workflow-node-card]').count(), 1)
    await page.getByRole('button', { name: 'Request changes', exact: true }).click()
    await page.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Close run', exact: true }).click()
    await page.locator('[data-workflow-node-id="audit"] [data-workflow-node-card]').click()
    assert.ok(await page.getByRole('button', { name: 'Publish', exact: true }).isDisabled(),
      'the definition returned after Close run has already been published')
    assert.equal(await page.getByRole('textbox', { name: 'Run ID' }).count(), 0)
    await page.getByRole('checkbox', { name: 'Use live board columns' }).check()
    await page.getByText('Unsure · leave in place').waitFor()
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=v2-ticket`)
    await page.getByRole('button', { name: 'Work units', exact: true }).waitFor()
    const firstCondition = await checkGateConditions(page, tap)
    await page.getByRole('button', { name: 'Work units', exact: true }).click()
    await page.getByRole('button', { name: 'forge.example/7 · ticket/admin', exact: true }).click()
    await page.getByLabel('Required state', { exact: true }).selectOption('approved')
    await page.getByRole('button', { name: 'Close step settings' }).click()
    await tap(page.getByRole('button', { name: 'Save', exact: true }))
    await page.getByText('Saved workflow', { exact: true }).waitFor()
    await tap(page.getByRole('button', { name: 'Advanced JSON' }))
    const ticket = JSON.parse(await page.getByRole('textbox', { name: 'Advanced JSON' }).inputValue())
    assert.equal(ticket.workUnits.length, 3)
    assert.deepEqual(ticket.graph.nodes.find(node => node.id === 'passed').cases, [
      { match: firstCondition, outcome: 'pass' },
    ])
    assert.equal(ticket.dependencies[0].requiredState, 'approved')
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=v2-member`)
    await page.getByText(/You can view this ticket/).waitFor()
    await page.locator('[data-workflow-node-id="review"] [data-workflow-node-card]').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Advanced JSON' }).count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Workflow v2 passed at', page.viewportSize().width, 'px in daylight and midnight')
    await context.close()
  }
}
