import assert from 'node:assert/strict'

export async function checkPersonalAccounts(page, origin) {
  for (const [tab, action, providerError, emptyTitle] of [
    ['tickets', 'Connect Jira', 'Could not load the list of project tools.', 'No project tools connected'],
    ['ai', 'Link DeepSeek API', 'Could not load the list of supported AI plans.', 'No personal subscriptions linked'],
  ]) {
    const url = origin + '/e2e/model-subscription-deepseek/index.html?accountTab=' + tab
    const row = page.getByText('Studio account', { exact: true })
    const link = page.getByRole('button', { name: action, exact: true })
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    const empty = page.getByText(emptyTitle, { exact: true })
    for (const failed of ['accounts', 'providers']) {
      await page.goto(url + '&fail=' + failed)
      const error = page.getByText(failed === 'accounts' ? 'Could not load your accounts.' : providerError)
      await error.waitFor()
      await (failed === 'accounts' ? link : row).waitFor()
      assert.equal(await (failed === 'accounts' ? row : link).count(), 0)
      assert.equal(await empty.count(), 0)
      await retry.click()
      await row.waitFor()
      await link.waitFor()
      assert.equal(await retry.count(), 0)
      assert.equal(await error.count(), 0)
      assert.deepEqual(await page.evaluate(() => window.personalAccountReads),
        failed === 'accounts' ? { accounts: 2, providers: 1 } : { accounts: 1, providers: 2 })
    }
    await page.goto(url + '&empty=1')
    await empty.waitFor()
    await link.waitFor()
    assert.equal(await row.count(), 0)
    assert.equal(await retry.count(), 0)
  }
}
