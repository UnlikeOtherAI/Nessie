import assert from 'node:assert/strict'

/** Leave before the debounce, then leave the restored draft without editing it. */
export async function checkNewWorkflowDraft(page) {
  const label = page.getByRole('textbox', { name: 'Workflow name', exact: true })
  const step = page.locator('[data-workflow-node-id]:not([data-workflow-handle-kind])')
  const id = await step.getAttribute('data-workflow-node-id')
  const title = 'Review the weekly totals'
  const away = () => page.evaluate(() => window.__workflowDesignerRouter.navigate('/admin/automations'))
  const back = () => page.evaluate(() => window.__workflowDesignerRouter.navigate(-1))
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  await label.fill(title)
  await away()
  await page.getByTestId('left-to').waitFor()
  await back()
  await step.waitFor()
  assert.equal(await label.inputValue(), title, 'leaving immediately keeps the latest edit')
  assert.equal(await step.getAttribute('data-workflow-node-id'), id)
  await away()
  await page.getByTestId('left-to').waitFor()
  await page.clock.resume()
  await back()
  await step.waitFor()
  assert.equal(await label.inputValue(), title, 'restoring a draft must not erase it')

  // A document restart also flushes the pending buffer. Keep this fixture's storage on reload.
  await label.fill('Review the quarterly totals')
  const url = new URL(page.url())
  url.searchParams.set('resume', '1')
  await page.goto(url.href)
  await step.waitFor()
  assert.equal(await label.inputValue(), 'Review the quarterly totals')
  assert.equal(await step.getAttribute('data-workflow-node-id'), id)
  assert.deepEqual(await page.evaluate(() => window.__workflowDesignerFixture.writes), [])
}
