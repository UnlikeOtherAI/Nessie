import assert from 'node:assert/strict'

export async function verifyBoardSourcePicker(page, admin) {
  const open = async (query) => {
    await page.goto(`${admin}/e2e/app-connect-scope/index.html?view=board-source&${query}`)
    await page.getByRole('button', { name: 'Use GitHub as a project board source' }).click()
  }
  const picker = page.getByRole('menu', { name: 'Use GitHub as a project board source' })
  const design = picker.getByRole('button', { name: 'Design backlog' })
  const support = picker.getByRole('button', { name: 'Customer questions' })
  const empty = picker.getByText('No projects yet.', { exact: true })
  const reads = () => page.evaluate(() => window.boardSourceReads)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const [fail, message] of [
      ['projects', 'Projects could not be loaded.'],
      ['members', 'Your access could not be checked right now.'],
      ['boards', "Couldn't load boards."],
    ]) {
      await open(`fail=${fail}`)
      const alert = picker.getByRole('alert').filter({ hasText: message })
      await alert.waitFor()
      assert.equal(await empty.count(), 0)
      assert.equal(await design.count(), 0)
      if (fail !== 'projects') await support.waitFor()
      if (fail === 'members') assert.equal((await reads()).boards, 0, 'check membership before listing boards')
      await alert.getByRole('button', { name: 'Retry' }).click()
      await design.waitFor()
      await support.waitFor()
      assert.equal(await alert.count(), 0)
      assert.deepEqual(await reads(), {
        projects: 1, members: 1, boards: 1, supportMembers: 1, supportBoards: 1, [fail]: 2,
      })
    }
    await open('state=empty')
    await empty.waitFor()
    assert.equal(await picker.getByRole('button', { name: 'Retry' }).count(), 0)
  }
}
