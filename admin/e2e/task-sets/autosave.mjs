import assert from 'node:assert/strict'

export async function checkBatchAutosave(open, width) {
  const hold = width === 1280
  const page = await open(`edit&save=${hold ? 'hold' : 'retry'}`, true)
  await page.setViewportSize({ width, height: 844 })
  const writes = () => page.evaluate(() => window.taskSetFixture.calls
    .filter(call => call.method === 'PATCH').map(call => call.body))
  const pause = async () => page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)))
  const edited = 'Confirmed batch name'
  await page.getByText('Edit batch job', { exact: true }).click()
  const name = page.getByLabel(/^Name/)
  await pause()
  await name.fill('Temporary batch name')
  await name.fill('')
  await name.blur()
  await page.clock.runFor(1000)
  await page.getByText('Enter a name for the batch job.', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [], 'clearing the name retires its delayed save, even on blur')
  await name.fill(edited)
  await page.clock.runFor(1000)
  await page.clock.resume()
  await page.getByRole('heading', { name: edited, exact: true }).waitFor()
  const job = { name: edited }
  assert.deepEqual(await writes(), [job])

  await page.getByRole('button', { name: 'Open item 2', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Batch job item' })
  await dialog.getByText('Edit instructions, input or prerequisites', { exact: true }).click()
  const prompt = dialog.getByLabel('Item instructions')
  const data = dialog.getByLabel('Input data')
  await pause()
  await data.fill('{"attempt":1}')
  await data.fill('{"attempt":')
  await data.blur()
  await page.clock.runFor(1000)
  await dialog.getByText('This is not valid JSON yet. It is saved once it is.', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [job], 'the previous valid JSON did not replace the stored input')
  await data.fill('{"attempt":2}')
  await data.blur()
  await page.clock.resume()
  await page.waitForFunction(() => window.taskSetFixture.calls.some(call =>
    call.method === 'PATCH' && call.path.includes('/items/')))
  const first = { input: { attempt: 2 } }
  if (!hold) {
    const retry = dialog.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    await retry.click()
    await dialog.getByText('Saved', { exact: true }).waitFor()
  }
  await pause()
  await prompt.fill('Do not send')
  if (hold) await prompt.blur() // Queue a valid snapshot behind the held request.
  await prompt.fill('')
  await prompt.blur()
  if (hold) await page.evaluate(() => window.taskSetFixture.releaseItem())
  await page.clock.runFor(1000)
  await dialog.getByText('An item needs instructions. Until it has them, it keeps the old ones.').waitFor()
  assert.equal(await dialog.getByText('Saved', { exact: true }).count(), 0)
  const before = hold ? [job, first] : [job, first, first]
  assert.deepEqual(await writes(), before, 'invalid instructions retire queued and delayed snapshots')

  const final = 'Read the updated input'
  await data.fill('{"attempt":3}')
  await data.blur()
  assert.deepEqual(await writes(), before, 'other changes wait for valid instructions')
  await prompt.fill(final)
  await page.clock.runFor(1000)
  await page.clock.resume()
  await dialog.getByText('Saved', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [...before, { input: { attempt: 3 }, prompt: final }])
  const item = await page.evaluate(() => window.taskSetFixture.snapshot().items[1])
  assert.deepEqual([item.input, item.prompt], [{ attempt: 3 }, final])
}
