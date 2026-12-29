import assert from 'node:assert/strict'

/** The inspector, live preview and saved graph agree without starting a run. */
export async function checkSamplePicker(context, open, touch = false) {
  const { page, errors } = await open(context, 'saved', 5)
  const press = locator => touch ? locator.tap() : locator.click()
  await press(page.locator('[data-workflow-node-id="pick"] [data-workflow-node-card]').first())
  const settings = page.getByTestId('workflow-step-settings')
  // A wrapping label's text can include the prefilled textarea value.
  // Match its exact caption and read the textbox inside that same label.
  const setting = caption => settings.locator('label')
    .filter({ has: page.getByText(caption, { exact: true }) }).getByRole('textbox')
  const expression = setting('Expression (JMESPath)')
  const source = setting('Source (optional — defaults to the full context)')
  const field = path => settings.getByTitle(`Insert ${path}`, { exact: true })
  const preview = value => settings.getByText(value, { exact: true }).and(settings.locator('pre')).waitFor()
  const saved = (formula, binding) => page.waitForFunction(([expected, source]) => {
    const last = window.__workflowDesignerFixture.writes.at(-1)
    const input = last?.body.graph.steps.find(step => step.id === 'pick')?.input
    return last?.method === 'PUT' && input?.expression === expected && (input?.source ?? '') === source
  }, [formula, binding])

  await preview('"v1.31.0"')
  assert.equal(await expression.inputValue(), 'steps.fetch.output.result.items[0].title')
  await press(field('steps.fetch.output.result').locator('..').getByRole('button', { name: 'Expand' }))
  await press(field('steps.fetch.output.result.status'))
  assert.equal(await expression.inputValue(), 'steps.fetch.output.result.status')
  await preview('200')
  await saved('steps.fetch.output.result.status', '')

  const binding = '{{steps.fetch.output.result}}'
  await source.fill(binding)
  await press(field('status'))
  assert.equal(await expression.inputValue(), 'status')
  await preview('200')
  await saved('status', binding)
  assert.deepEqual(errors, [])
  await page.close()
}
