import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export const checkSettingsRecovery = async (page) => {
  const panel = page.getByRole('tabpanel')
  const name = panel.getByRole('textbox', { name: 'Name' })
  const abbreviation = panel.getByRole('textbox', { name: 'Abbreviation' })
  const description = panel.getByRole('textbox', { name: 'Description', exact: true })
  const retry = panel.getByRole('alert').getByRole('button', { name: 'Retry' })
  const edits = () => page.evaluate(() => window.__projectArchivesFixture.projectEdits)
  const start = async (refusals) => {
    await page.goto(`${ADMIN_URL}/e2e/project-archives/index.html?view=settings&edits=${refusals}`)
    await name.fill('Launch week')
    await name.press('Enter')
    await retry.waitFor()
    await abbreviation.focus()
    await description.focus()
    await retry.waitFor()
    assert.deepEqual(await edits(), [{ name: 'Launch week' }], 'leaving both fields must not retry a refused name')
  }

  await start('once')
  await description.fill('Publish on Tuesday')
  await description.blur()
  await page.waitForFunction(() => window.__projectArchivesFixture.projects[0].description === 'Publish on Tuesday')
  await retry.waitFor()
  assert.equal(await name.inputValue(), 'Launch week')
  await retry.click()
  await page.waitForFunction(() => window.__projectArchivesFixture.projects[0].name === 'Launch week')
  await retry.waitFor({ state: 'hidden' })
  assert.deepEqual(await edits(), [
    { name: 'Launch week' }, { description: 'Publish on Tuesday' }, { name: 'Launch week' },
  ])

  await start('twice')
  await abbreviation.fill('ship')
  await abbreviation.blur()
  await page.waitForFunction(() => window.__projectArchivesFixture.projectEdits.length === 2)
  await retry.waitFor()
  await name.fill('Ship week')
  await name.blur()
  await page.waitForFunction(() => window.__projectArchivesFixture.projects[0].name === 'Ship week')
  await retry.click()
  await page.waitForFunction(() => window.__projectArchivesFixture.projects[0].abbreviation === 'SHIP')
  await retry.waitFor({ state: 'hidden' })
  assert.deepEqual(await edits(), [
    { name: 'Launch week' }, { abbreviation: 'SHIP' }, { name: 'Ship week' }, { abbreviation: 'SHIP' },
  ])

  await start('once')
  await name.fill('')
  await name.blur()
  assert.equal(await retry.count(), 0, 'a blank name cannot replay the earlier refused value')
  await name.fill('Website launch')
  await name.blur()
  await panel.getByRole('alert').waitFor({ state: 'hidden' })
  assert.deepEqual(await edits(), [{ name: 'Launch week' }], 'reverting locally needs no further write')

  await page.goto(`${ADMIN_URL}/e2e/project-archives/index.html?view=settings&edits=once`)
  const protectedChoice = panel.getByRole('radio', { name: /^Protected/ })
  await protectedChoice.click()
  await retry.waitFor()
  assert.ok(await panel.getByRole('radio', { name: /^Public/ }).isChecked())
  await name.fill('Client launch')
  await name.blur()
  await page.waitForFunction(() => window.__projectArchivesFixture.projects[0].name === 'Client launch')
  await panel.getByRole('alert').filter({ hasText: 'Visibility · Protected' }).waitFor()
  await retry.click()
  await page.waitForFunction(() => window.__projectArchivesFixture.projects[0].visibility === 'protected')
  await retry.waitFor({ state: 'hidden' })
  assert.ok(await protectedChoice.isChecked())
  assert.deepEqual(await edits(), [{ visibility: 'protected' }, { name: 'Client launch' }, { visibility: 'protected' }])
}
