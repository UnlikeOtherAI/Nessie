import assert from 'node:assert/strict'

/** A late create must leave the list open and consume only the submitted draft. */
export async function checkCreateExit(open, headerAction, width) {
  const page = await open('create&create=hold')
  await page.setViewportSize({ width, height: 844 })
  const name = page.getByLabel(/^Name/)
  const objective = page.getByLabel(/^Objective/)
  const processor = page.getByLabel(/^Processor model/)
  const submitted = 'First company report'
  const newer = 'Second company report'
  const editAfterBack = width === 390
  const back = async () => {
    await page.evaluate(() => window.taskSetRouter.navigate(-1))
    await page.getByRole('heading', { name: 'Batch jobs', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Open Company enrichment', exact: true }).waitFor()
  }
  await name.fill(submitted)
  await objective.fill('Find a summary')
  await processor.selectOption('local')
  await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
  await page.waitForFunction(() => window.taskSetFixture.calls.some(call => call.method === 'POST'))
  for (const field of [name, objective, processor]) assert.ok(await field.isDisabled())
  await back()
  if (editAfterBack) {
    await headerAction('New batch job')
    await processor.waitFor()
    assert.equal(await name.inputValue(), submitted)
    await name.fill(newer)
    await back()
  }
  await page.evaluate(() => window.taskSetFixture.releaseCreate())
  await page.getByRole('button', { name: `Open ${submitted}`, exact: true }).waitFor()
  await headerAction('New batch job')
  await processor.waitFor()
  assert.equal(await name.inputValue(), editAfterBack ? newer : '')
  assert.deepEqual(await page.evaluate(() => window.taskSetFixture.calls
    .filter(call => call.method === 'POST').map(call => call.body.name)), [submitted])
}
