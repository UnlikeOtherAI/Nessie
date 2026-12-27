import assert from 'node:assert/strict'

export const checkConnectorButtons = async page => {
  const output = page.getByRole('button', { name: 'Connect from Tell the team', exact: true })
  const input = page.getByRole('button', { name: 'Connect into Fetch the pricing page', exact: true })
  await output.click()
  assert.equal(await output.getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await output.getAttribute('aria-pressed'), 'false')
  await output.evaluate(button => button.click())
  assert.equal(await output.getAttribute('aria-pressed'), 'true', 'activation without a pointer selects the output')
  await input.press('Space')
  assert.equal(await output.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('[data-workflow-connection]').count(), 3, 'cannot link back into the same chain')
  await input.press('Enter')
  assert.equal(await input.getAttribute('aria-pressed'), 'true')
  await input.press('Space')
  assert.equal(await input.getAttribute('aria-pressed'), 'false', 'selecting the same connector cancels')
}
