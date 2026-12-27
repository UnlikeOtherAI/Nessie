import assert from 'node:assert/strict'

/** Synthetic only. Every POST is handled in fixture.tsx. */
export const checkTodoRun = async (page, base, copy, retry, checkOverflow) => {
  const open = async scenario => {
    await page.goto(`${base}/todos/44444444-4444-4444-8444-000000000001?persona=admin&tab=todos&run=${scenario}`)
    await detail.waitFor()
  }
  const detail = page.getByTestId('agent-todo-detail')
  const channel = detail.getByRole('combobox', { name: copy('channelForRun') })
  const start = detail.getByRole('button', { name: copy('runNow') })
  const cancel = detail.getByRole('button', { name: copy('cancelTodo') })
  const posts = () => page.evaluate(() => window.__todoFixture.runTargets)

  await open('unjoined')
  await detail.getByText(copy('noChannel'), { exact: true }).waitFor()
  assert.equal(await start.count(), 0)
  assert.equal(await channel.count(), 0)
  assert.ok(await cancel.isEnabled(), 'no channel still allows cancellation')
  assert.deepEqual(await posts(), [])

  await open('retry')
  await detail.getByRole('button', { name: retry, exact: true }).click()
  await channel.waitFor()
  assert.equal(await channel.locator('option').count(), 1)
  assert.ok(await start.isEnabled())
  assert.deepEqual(await posts(), [], 'reading the channels again cannot start a run')

  await open('hold')
  await channel.waitFor()
  assert.deepEqual(await channel.locator('option').allTextContents(),
    ['#A very long rehearsal channel name that must wrap on a phone'])
  const target = await channel.inputValue()
  assert.equal(target, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  const bounds = await detail.boundingBox()
  const field = await channel.boundingBox()
  assert.ok(bounds && field && field.x + field.width <= bounds.x + bounds.width,
    'the channel picker stays inside the detail card on phones')
  await checkOverflow(page)
  await start.click()
  await page.waitForFunction(() => typeof window.releaseTodoRun === 'function')
  assert.ok(await start.isDisabled() && await channel.isDisabled() && await cancel.isDisabled())
  assert.deepEqual(await posts(), [target])
  await page.evaluate(() => window.releaseTodoRun())
  await start.waitFor({ state: 'detached' })
  await channel.waitFor({ state: 'detached' })
  await detail.getByRole('button', { name: copy('cancelTodo'), disabled: false }).waitFor()
  await cancel.click()
  await cancel.waitFor({ state: 'detached' })
  assert.equal(await start.count(), 0)
  assert.equal(await channel.count(), 0)
  assert.deepEqual(await posts(), [target])
}
