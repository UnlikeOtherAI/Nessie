import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const projectId = '70000000-0000-4000-8000-000000000001'
const boardId = '75000000-0000-4000-8000-000000000001'

export const checkCreateRecovery = async (page) => {
  for (const kind of ['project', 'board']) {
    const board = kind === 'board'
    await page.goto(`${ADMIN_URL}/e2e/project-archives/index.html?create&hold`)
    await page.getByRole('link', { name: 'Website launch', exact: true }).waitFor()
    if (board) {
      const expand = page.getByRole('button', { name: 'Expand Website launch sections', exact: true })
      if (await expand.count()) await expand.click()
    }
    await page.getByRole('button', { name: `New ${kind}`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: board ? 'New board' : 'Create a project' })
    const name = dialog.getByRole('textbox', { name: 'Name' })
    const option = dialog.getByLabel(board ? 'Starting columns' : 'Visibility')
    const submit = dialog.getByRole('button', { name: `Create ${kind}`, exact: true })
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    const close = dialog.getByRole('button', { name: 'Close', exact: true })
    const controls = [name, option, submit, cancel, close]
    if (board) controls.push(dialog.getByRole('button', { name: 'Choose board icon' }))
    const value = board ? boardId : 'protected'
    const details = board ? { copyColumnsFromBoardId: boardId }
      : { teamId: '71000000-0000-4000-8000-000000000002', visibility: value }
    await name.fill('Launch notes')
    await option.selectOption(value)
    await submit.click()
    await page.waitForFunction(() => window.__projectArchivesFixture.creates.length === 1)
    await dialog.locator('button[type="submit"]:disabled').waitFor()
    for (const control of controls) assert.ok(await control.isDisabled())
    await page.keyboard.press('Escape')
    assert.ok(await dialog.isVisible())
    await dialog.locator('form').evaluate((form) => form.requestSubmit())
    await page.evaluate(() => window.__projectArchivesFixture.releaseCreate())
    await dialog.getByRole('alert').waitFor()
    for (const control of controls) assert.ok(await control.isEnabled())
    assert.equal(await name.inputValue(), 'Launch notes')
    assert.equal(await option.inputValue(), value)
    assert.equal(await page.locator('main').getAttribute('data-path'), '/projects')
    await name.fill('Final notes')
    await submit.click()
    await dialog.waitFor({ state: 'hidden' })
    if (board) {
      const newBoard = '75000000-0000-4000-8000-000000000002'
      await page.locator(`main[data-path="/projects/${projectId}/board"][data-search*="board=${newBoard}"]`).waitFor()
    } else {
      await page.locator('main[data-path="/projects/70000000-0000-4000-8000-000000000003"]').waitFor()
    }
    const path = board ? `/api/v1/tasks/projects/${projectId}/boards` : '/api/v1/tasks/projects'
    assert.deepEqual(await page.evaluate(() => window.__projectArchivesFixture.writes), [path, path])
    assert.deepEqual(await page.evaluate(() => window.__projectArchivesFixture.creates), [
      { name: 'Launch notes', ...details }, { name: 'Final notes', ...details },
    ])
  }
}
