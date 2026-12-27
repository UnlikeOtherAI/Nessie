import assert from 'node:assert/strict'

/** A rapid exit sends only the latest edit, including a change back to the old name during a write. */
export async function checkSavedWorkflowExit(context, open) {
  for (const hold of [false, true]) {
    const { page, errors } = await open(context, hold ? 'saved&holdWrite' : 'saved', 5)
    const label = page.getByRole('textbox', { name: 'Workflow name', exact: true })
    const original = await label.inputValue()
    const finalName = hold ? original : 'Review the release'
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 2000))
    await label.fill('Review the build')
    if (hold) {
      await page.clock.runFor(800)
      assert.ok(await page.evaluate(() => Boolean(window.__workflowDesignerFixture.releaseWrite)))
    }
    await label.fill(finalName)
    await page.evaluate(() => window.__workflowDesignerRouter.navigate('/admin/automations'))
    await page.getByTestId('left-to').waitFor()
    if (hold) {
      assert.equal(await page.evaluate(() => window.__workflowDesignerFixture.writes.length), 1)
      await page.evaluate(() => window.__workflowDesignerFixture.releaseWrite())
    }
    await page.clock.resume()
    await page.waitForFunction((count) => window.__workflowDesignerFixture.writes.length >= count, hold ? 2 : 1)
    const writes = await page.evaluate(() => window.__workflowDesignerFixture.writes.map((entry) =>
      [entry.method, entry.ifMatch, entry.body.name]))
    assert.deepEqual(writes, hold
      ? [['PUT', '3', 'Review the build'], ['PUT', '4', finalName]]
      : [['PUT', '3', finalName]])
    await page.evaluate(() => window.__workflowDesignerRouter.navigate(-1))
    await page.locator('[data-workflow-node-id="fetch"] [data-workflow-node-card]').first().waitFor()
    assert.equal(await label.inputValue(), finalName, 'reopening hydrates the version just saved')
    assert.deepEqual(errors, [])
    await page.close()
  }
}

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
