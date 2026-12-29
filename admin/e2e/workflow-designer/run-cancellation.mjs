import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export async function checkRunCancellation(context) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const button = name => page.getByRole('button', { name, exact: true })
  const failed = page.getByText('Check your access and reload the workflow.', { exact: true })
  const commands = () => page.evaluate(() => window.__workflowDesignerFixture.writes
    .filter(write => !/_(get|list)$/.test(write.path))
    .map(write => [write.path.split('/').at(-1), write.body.expectedVersion]))

  for (const failAfter of ['', 'workflow_pause', 'workflow_cancel']) {
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=v2-run&failAfter=${failAfter}`)
    await button('Approve').waitFor()
    assert.equal(await button('Request changes').isEnabled(), true)
    await button('Pause').click()
    await page.getByText('Paused', { exact: true }).waitFor()
    if (failAfter === 'workflow_pause') await failed.waitFor()
    assert.equal(await button('Approve').count(), 0)
    assert.equal(await button('Request changes').count(), 0)
    assert.equal(await button('Resume').count(), 1)
    await button('Cancel run').click()
    await page.getByText('Cancelled', { exact: true }).waitFor()
    if (failAfter === 'workflow_cancel') await failed.waitFor()
    if (failAfter) {
      await button('Refresh run').click()
      await failed.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.__workflowDesignerFixture.writes
        .filter(write => write.path.endsWith('/workflow_run_get')).length === 4)
    }
    for (const label of ['Pause', 'Resume', 'Cancel run', 'Approve', 'Request changes']) {
      assert.equal(await button(label).count(), 0, label)
    }
    await button('Close run').click()
    await page.locator('[data-workflow-node-id="audit"] [data-workflow-node-card]').waitFor()
    assert.deepEqual(await commands(), [['workflow_pause', 3], ['workflow_cancel', 4]])
  }
  assert.deepEqual(errors, [])
  await page.close()
}
