import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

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
