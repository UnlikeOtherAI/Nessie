import assert from 'node:assert/strict'

export const checkSessionFilter = async (page, computerId) => {
  const sessions = page.locator(`[data-session-catalog="${computerId}"]`)
  const choose = async name => {
    const item = { name, exact: true }
    const source = { name: 'Session source', exact: true }
    const radio = sessions.getByRole('radio', item)
    const picker = sessions.getByRole('button', source)
    await radio.or(picker).waitFor()
    if (await radio.isVisible()) await radio.click()
    else {
      await picker.click()
      await page.getByRole('listbox', source).getByRole('option', item).click()
    }
  }

  const empty = sessions.getByText('No sessions have been reported for this source.', { exact: true })
  const ticket = sessions.getByRole('link', { name: 'Checkout form validation', exact: true })
  await choose('Codex')
  await empty.waitFor()
  assert.equal(await ticket.count(), 0)
  await page.reload()
  await empty.waitFor()
  await choose('Claude')
  await ticket.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('source'), 'claude')
  await choose('All')
  await page.waitForURL(url => !url.searchParams.has('source'))
  await ticket.waitFor()
}
