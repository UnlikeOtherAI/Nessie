import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export async function checkLinkedWorkflowLoad(context) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const close = page.getByRole('button', { name: 'Close run', exact: true })
  const calls = () => page.evaluate(() => window.__workflowDesignerFixture.writes.map(write => write.path.split('/').at(-1)))
  for (const [scenario, read] of [
    ['v2-ticket', 'workflow_plan_get'],
    ['v2-run', 'workflow_capabilities_list'],
    ['v2-run', 'workflow_revision_get'],
  ]) {
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=${scenario}&failRead=${read}`)
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    assert.equal(await save.count(), 0, 'a failed link must not offer a starter to save')
    assert.equal(await page.getByTestId('workflow-canvas').count(), 0)
    await retry.click()
    if (scenario === 'v2-ticket') {
      await page.getByRole('button', { name: 'Work units', exact: true }).waitFor()
      assert.equal(await save.isEnabled(), true)
    } else {
      await close.waitFor()
      assert.equal(await save.isDisabled(), true)
      assert.equal(await page.getByRole('textbox', { name: 'Workflow name' }).inputValue(), 'Delivery')
    }
    const commands = await calls()
    assert.equal(commands.filter(name => name === read).length, 2)
    assert.ok(commands.every(name => /_(get|list|preview)$/.test(name)), 'Retry only reads the requested workflow')
  }
  const reads = (await calls()).filter(name => name === 'workflow_run_get').length
  await close.click()
  await page.locator('[data-workflow-node-id="audit"] [data-workflow-node-card]').waitFor()
  const search = new URLSearchParams(await page.evaluate(() => window.__workflowDesignerRouter.state.location.search))
  assert.equal(search.get('schema'), '2')
  assert.equal(search.has('run'), false, 'Close run replaces the linked address')
  await page.evaluate(() => window.__workflowDesignerRouter.navigate('/admin/automations'))
  await page.getByTestId('left-to').waitFor()
  await page.evaluate(() => window.__workflowDesignerRouter.navigate(-1))
  await save.waitFor()
  assert.equal(await save.isEnabled(), true)
  assert.equal(await close.count(), 0)
  assert.equal((await calls()).filter(name => name === 'workflow_run_get').length, reads)
  assert.deepEqual(errors, [])
  await page.close()
}

export async function checkWorkflowSaveRetry(context) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const title = page.getByRole('textbox', { name: 'Workflow name', exact: true })
  const alert = page.getByTestId('workflow-designer-error')
  const conflict = page.getByTestId('workflow-designer-conflict')
  const take = conflict.getByRole('button', { name: 'Take theirs', exact: true })
  const keep = conflict.getByRole('button', { name: 'Keep mine', exact: true })
  for (const answer of ['retry', 'take', 'keep']) {
    const mode = answer === 'retry' ? 'retry' : 'changed'
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=saved&save=${mode}`)
    await page.locator('[data-workflow-node-id="fetch"] [data-workflow-node-card]').first().waitFor()
    const original = await title.inputValue()
    await title.fill('Review at noon')
    await alert.waitFor()
    assert.equal(await title.inputValue(), 'Review at noon')
    if (answer !== 'keep') {
      const reason = await alert.innerText()
      await title.fill(original)
      await alert.waitFor({ state: 'hidden' })
      await title.fill('Review at noon')
      await alert.waitFor()
      assert.equal(await alert.innerText(), reason, 'the same rejected edit still explains how to retry')
      assert.equal(await page.evaluate(() => window.__workflowDesignerFixture.writes.length), 1)
    }
    await alert.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.waitForFunction(() => window.__workflowDesignerFixture.writes.length >= 2)
    await alert.waitFor({ state: 'hidden' })
    if (mode === 'retry') {
      await page.waitForFunction(() => Object.values(window.__workflowDesignerFixture.templates)
        .some(row => row.name === 'Review at noon' && row.version === 4))
    } else {
      await conflict.getByText('Somebody else saved this workflow', { exact: false }).waitFor()
      assert.equal(await conflict.getAttribute('role'), 'alert')
      assert.equal(await take.isVisible(), true)
      assert.equal(await keep.isVisible(), true)
      assert.equal(await conflict.evaluate(box => box.scrollWidth <= box.clientWidth), true)
    }
    assert.equal(await title.inputValue(), 'Review at noon')
    const writes = await page.evaluate(() => window.__workflowDesignerFixture.writes)
    assert.equal(writes.length, 2, 'no installation or test run')
    assert.equal(writes[0].method, 'PUT')
    assert.equal(writes[0].ifMatch, '3')
    assert.deepEqual(writes[1], writes[0], 'Retry cannot silently overwrite a newer revision')
    if (mode === 'retry') continue
    if (answer === 'take') {
      await take.click()
      await conflict.waitFor({ state: 'hidden' })
      assert.equal(await title.inputValue(), 'Another revision')
      assert.equal(await page.getByRole('button', { name: 'Read the new releases', exact: true }).isVisible(), true)
      assert.equal(await page.evaluate(() => window.__workflowDesignerFixture.writes.length), 2)
      await title.fill('After taking theirs')
    } else {
      await keep.click()
      await conflict.waitFor({ state: 'hidden' })
      assert.equal(await title.inputValue(), 'Review at noon')
      assert.equal(await page.getByRole('button', { name: 'Fetch releases page', exact: true }).isVisible(), true)
    }
    const next = answer === 'take' ? 'After taking theirs' : 'Review at noon'
    await page.waitForFunction(name => Object.values(window.__workflowDesignerFixture.templates)
      .some(row => row.name === name && row.version === 5), next)
    const final = await page.evaluate(() => window.__workflowDesignerFixture.writes)
    assert.equal(final.length, 3)
    assert.equal(final[2].ifMatch, answer === 'take' ? '4' : undefined, 'only Keep mine drops the precondition')
    assert.equal(final[2].body.name, next)
    assert.equal(final[2].body.graph.steps.find(step => step.id === 'fetch').title,
      answer === 'take' ? 'Read the new releases' : 'Fetch releases page', 'the chosen graph and version stay together')
  }
  assert.deepEqual(errors, [])
  await page.close()
}

export async function checkWorkflowLoad(context) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const name = page.getByRole('textbox', { name: 'Workflow name', exact: true })
  const canvas = page.getByTestId('workflow-canvas')
  const failure = page.getByText('Workflows could not be loaded.', { exact: false })
  for (const load of ['retry', 'denied', 'mismatch']) {
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=saved&load=${load}`)
    await failure.waitFor()
    assert.equal(await canvas.count(), 0)
    assert.equal(await name.count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Test run' }).count(), 0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.waitForFunction(() => window.__workflowDesignerFixture.templateReads === 2)
    if (load === 'retry') {
      await canvas.waitFor()
      await page.locator('[data-workflow-node-id="fetch"] [data-workflow-node-card]').first().waitFor()
      assert.equal(await name.inputValue(), 'Kubernetes release watch')
      assert.equal(await page.locator('[data-workflow-node-id]:not([data-workflow-handle-kind])').count(), 5)
    } else {
      await failure.waitFor()
      assert.equal(await canvas.count(), 0, 'a missing or mismatched template never opens an empty editor')
      await page.getByRole('button', { name: /Back/ }).click()
      await page.getByTestId('left-to').waitFor()
    }
    assert.deepEqual(await page.evaluate(() => window.__workflowDesignerFixture.writes), [])
  }
  assert.deepEqual(errors, [])
  await page.close()
}
