import assert from 'node:assert/strict'

export const checkSessionRecovery = async (page, admin) => {
  const catalog = page.locator('main [data-session-catalog="all"]')
  const alert = catalog.getByRole('alert').filter({ hasText: 'Could not load sessions.' })
  const first = catalog.getByText('Review current changes', { exact: true })
  const more = catalog.getByRole('button', { name: 'Load more sessions' })
  for (const scenario of ['reported', 'local', 'page']) {
    const path = scenario === 'local' ? '/dev/work' : '/dev/work?source=codex'
    await page.goto(`${admin}/e2e/dev-work/index.html?sessions=${scenario}&path=${encodeURIComponent(path)}`)
    // The lazy sidebar subscribes to Work's T3 query even when hidden on a phone.
    // Mount it while the read is still refused. A new observer after success
    // refreshes the snapshot on mount, independently of the Retry click.
    await page.locator('[data-session-catalog="sidebar"]').waitFor({ state: 'attached' })
    if (scenario === 'page') await more.click()
    await alert.waitFor()
    assert.equal(await catalog.getByText('Nothing is running on the computers you can reach.').count(), 0)
    if (scenario !== 'reported') await first.waitFor()
    assert.equal(await more.count(), 0)
    assert.equal(await page.evaluate(() => window.recovery.attempts), 1, 'no automatic retry before the click')
    await alert.getByRole('button', { name: 'Retry' }).click()
    await alert.waitFor({ state: 'detached' })
    await first.waitFor()
    if (scenario === 'page') {
      await catalog.getByText('Review older changes', { exact: true }).waitFor()
      assert.equal(await first.count(), 1)
      assert.equal(await more.count(), 0)
    }
    assert.equal(await page.evaluate(() => window.recovery.attempts), 2, 'Retry repeats the refused read once')
  }

  // The computer's table and the Dev menu have separate renderers. The menu
  // reads all sources, while the open computer is filtered to Codex.
  const machine = '20000000-0000-4000-8000-000000000001'
  const path = `/dev/computers/${machine}?view=sessions&source=codex`
  const targets = [page.locator(`main [data-session-catalog="${machine}"]`)]
  if (page.viewportSize().width === 1280) targets.push(page.locator('[data-session-catalog="sidebar"]'))
  for (const target of targets) {
    await page.goto(`${admin}/e2e/dev-work/index.html?sessions=page&path=${encodeURIComponent(path)}`)
    const current = target.getByText('Review current changes', { exact: true })
    const loadMore = target.getByRole('button', { name: 'Load more sessions' })
    const error = target.getByRole('alert').filter({ hasText: 'Could not load sessions.' })
    await current.waitFor()
    await loadMore.click()
    await error.waitFor()
    assert.equal(await current.isVisible(), true)
    assert.equal(await loadMore.count(), 0)
    assert.equal(await page.evaluate(() => window.recovery.attempts), 1)
    await error.getByRole('button', { name: 'Retry' }).click()
    await target.getByText('Review older changes', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.recovery.attempts), 2)
    assert.equal(await current.count(), 1)
    assert.equal(await error.count(), 0)
    assert.equal(await loadMore.count(), 0)
  }
}
