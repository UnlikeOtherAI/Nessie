import assert from 'node:assert/strict'

/** Both public routes use an action as the form title, never as the sender's name. */
export async function verifyHostedOutcome(tab, screen, path, title) {
  const main = tab.getByRole('main')
  if (screen === 'public-sent' || screen === 'public-confirmed') {
    const receipt = await main.innerText()
    assert.ok(receipt.includes('jana@example.cz'))
    assert.ok(!receipt.includes(title))
    assert.ok(!receipt.includes('{{'))
  }
  if (screen === 'public-invalid') {
    const link = main.getByRole('link', { name: title, exact: true })
    assert.equal(await link.getAttribute('href'), path)
    assert.ok(!(await main.locator('p').innerText()).includes(title))
    await link.click()
    await main.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(await main.locator('form').count(), 1)
  }
  if (screen === 'public-closed-invalid') {
    assert.equal(await main.getByRole('link').count(), 0)
    assert.equal(await main.locator('form').count(), 0)
    assert.ok(!(await main.innerText()).includes('fill in the form again'))
  }
}
