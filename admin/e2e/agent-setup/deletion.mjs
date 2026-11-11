import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { expectEventually, fixtureState } from './harness.mjs'

const fileId = '71000000-0000-4000-8000-000000000013'
const csv = 'company,email\nDemo,cafe@example.test\n'
const deletes = async page => (await fixtureState(page)).writes.filter(write => write.method === 'DELETE')
const openDialog = async (harness, query = 'scenario=list') => {
  const page = await harness.open(query)
  if (query.startsWith('scenario=settings')) await page.getByTestId('agent-delete').click()
  else await page.getByRole('button', { name: 'Delete Shared Helper', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  return page
}

export const deletionCases = async harness => {
  const before = process.env.AGENT_DELETE_CAPTURE_BEFORE === '1'
  const ready = await openDialog(harness)
  await harness.shoot(ready, 'delete-list-ready', false)
  if (before) {
    await ready.getByRole('button', { name: 'Cancel', exact: true }).click()
    await harness.close(ready)
  } else {
    let release
    let requested
    const binaryStarted = new Promise(resolve => { requested = resolve })
    await ready.route(`**/api/knowledge-base/pages/${fileId}/versions/*/download`, async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*',
          'access-control-allow-headers': 'authorization', 'access-control-allow-methods': 'GET, OPTIONS' } })
        return
      }
      assert.match(route.request().headers().authorization ?? '', /^Bearer /)
      requested()
      await new Promise(resolve => { release = resolve })
      await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'text/plain', body: csv })
    })
    const saved = ready.waitForEvent('download')
    await ready.getByRole('button', { name: 'Download ZIP', exact: true }).click()
    await binaryStarted
    assert.equal(await ready.getByTestId('confirm-dialog-confirm').isDisabled(), true)
    await harness.shoot(ready, 'delete-list-preparing', false)
    release()
    const download = await saved
    const zip = await JSZip.loadAsync(await readFile(await download.path()))
    assert.deepEqual(Object.keys(zip.files).sort(), ['Research/', 'Research/Leads.txt', 'Research/Notes.md'])
    assert.equal(await zip.file('Research/Leads.txt').async('string'), csv)
    assert.equal(await zip.file('Research/Notes.md').async('string'), '# Research notes\nKeep this work.\n')
    await ready.getByRole('status').filter({ hasText: 'ZIP download started.' }).waitFor()
    assert.equal((await deletes(ready)).length, 0, 'a download never deletes the agent')
    await harness.shoot(ready, 'delete-list-downloaded', false)
    await ready.getByTestId('confirm-dialog-confirm').click()
    await expectEventually(async () => (await deletes(ready)).length, 1, 'one explicit deletion')
    await ready.getByRole('dialog').waitFor({ state: 'hidden' })
    await ready.getByRole('button', { name: 'Delete Shared Helper', exact: true }).waitFor({ state: 'hidden' })
    await harness.close(ready)

    for (const mode of ['refused', 'incomplete']) {
      const page = await openDialog(harness, `scenario=list&zip=${mode}`)
      let downloads = 0
      page.on('download', () => { downloads++ })
      await page.getByRole('button', { name: 'Download ZIP', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: 'The ZIP could not be downloaded.' }).waitFor()
      assert.equal(downloads, 0, 'no incomplete archive is saved')
      assert.equal((await deletes(page)).length, 0, 'failed backup leaves the agent and folders intact')
      if (mode === 'refused') await harness.shoot(page, 'delete-list-download-failed', false)
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      await harness.close(page)
    }
    const refused = await openDialog(harness, 'scenario=list&delete=refused')
    await refused.getByTestId('confirm-dialog-confirm').click()
    await refused.getByRole('alert').waitFor()
    assert.equal(await refused.getByRole('dialog').isVisible(), true)
    await refused.getByRole('button', { name: 'Cancel', exact: true }).click()
    await harness.close(refused)
  }

  const settings = await openDialog(harness, 'scenario=settings&tab=advanced')
  if (!before) await settings.getByRole('button', { name: 'Download ZIP', exact: true }).waitFor()
  await harness.shoot(settings, 'delete-settings-ready', false)
  await settings.getByRole('button', { name: 'Cancel', exact: true }).click()
  await settings.getByTestId('agent-delete').scrollIntoViewIfNeeded()
  await harness.shoot(settings, 'delete-settings-section', false)
  await harness.close(settings)
  const history = await harness.open('scenario=retired&retired=1')
  await history.getByTestId('thought-person-row').waitFor()
  if (!before) {
    await history.getByTestId('thought-person-row').getByText('Retired Agent', { exact: true }).waitFor()
    await history.getByTestId('message-ref-chip').getByText('Retired Agent', { exact: true }).waitFor()
  }
  await harness.shoot(history, 'retired-references', false)
  await harness.close(history)
}
