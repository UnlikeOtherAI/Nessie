import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export async function checkWorkflowSaveRetry(context) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const title = page.getByRole('textbox', { name: 'Workflow name', exact: true })
  const alert = page.getByTestId('workflow-designer-error')
  for (const mode of ['retry', 'changed']) {
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=saved&save=${mode}`)
    await page.locator('[data-workflow-node-id="fetch"] [data-workflow-node-card]').first().waitFor()
    await title.fill('Review at noon')
    await alert.waitFor()
    assert.equal(await title.inputValue(), 'Review at noon')
    await alert.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.waitForFunction(() => window.__workflowDesignerFixture.writes.length >= 2)
    await alert.waitFor({ state: 'hidden' })
    if (mode === 'retry') {
      await page.waitForFunction(() => Object.values(window.__workflowDesignerFixture.templates)
        .some(row => row.name === 'Review at noon' && row.version === 4))
    } else {
      await page.getByText('Somebody else saved this workflow', { exact: false }).first().waitFor()
    }
    assert.equal(await title.inputValue(), 'Review at noon')
    const writes = await page.evaluate(() => window.__workflowDesignerFixture.writes)
    assert.equal(writes.length, 2, 'no installation or test run')
    assert.equal(writes[0].method, 'PUT')
    assert.equal(writes[0].ifMatch, '3')
    assert.deepEqual(writes[1], writes[0], 'Retry cannot silently overwrite a newer revision')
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
