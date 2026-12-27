import assert from 'node:assert/strict'

export const checkListRecovery = async (page, admin) => {
  const guide = page.getByTestId('computer-setup-guide')
  const failure = page.getByRole('alert').filter({ hasText: 'Could not load computers.' })
  for (const [query, expected] of [
    ['list=retry', 'Studio Mac'],
    ['list=retry&personal=1&scope=all&page=1&cursor=older&direction=forward', 'Archive Mac'],
    ['list=empty', null],
  ]) {
    await page.goto(`${admin}/e2e/computers-home/index.html?${query}`)
    await failure.waitFor()
    assert.equal(await guide.count(), 0)
    await page.getByRole('link', { name: /Computer sessions/ }).waitFor()
    await failure.getByRole('button', { name: 'Retry' }).click()
    if (expected) {
      await page.getByText(expected, { exact: true }).first().waitFor()
      assert.equal(await guide.count(), 0)
    } else {
      await guide.waitFor()
    }
    assert.equal(await failure.count(), 0)
    if (expected === 'Archive Mac') {
      assert.equal(new URL(page.url()).searchParams.get('cursor'), 'older')
      await page.getByRole('button', { name: 'Previous page' }).click()
      await page.getByText('Studio Mac', { exact: true }).first().waitFor()
    }
  }
}
