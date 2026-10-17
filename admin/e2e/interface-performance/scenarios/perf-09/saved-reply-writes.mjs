import assert from 'node:assert/strict'
import { installSavedReplyWrites } from './saved-reply-write-fixture.mjs'

const writeCount = fixture => fixture.requests.filter(row => ['POST', 'PATCH'].includes(row.method)
  && row.path !== '/api/knowledge-base/search').length
const upload = async (page, rows) => {
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import source export', exact: true })
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'fictional-replies.json',
    mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rows)) })
}

export const scenarios = [{
  id: 'perf-09-saved-replies-create-import', ticket: 'PERF-09', fixtureMode: 'mock-http', samples: 1, warmups: 0,
  description: 'Late-page create owns the next reply, Back/reload and body-free import preflight',
  prepare: ({ context }) => installSavedReplyWrites(context),
  run: async ({ page, baseURL, fixture }) => {
    await page.goto(`${baseURL}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
    const owner = page.getByTestId('saved-reply-spaces')
    const selected = owner.getByRole('combobox', { name: 'Replies space', exact: true })
    await selected.waitFor()
    assert.equal(fixture.reads.length, 1, 'one completed bounded production arrival')
    await owner.getByRole('button', { name: 'Next page', exact: true }).click()
    await selected.locator('option').filter({ hasText: 'Reply space 026' }).waitFor({ state: 'attached' })
    await selected.selectOption({ label: 'Reply space 026' })
    const oldId = await selected.inputValue()
    await page.getByRole('button', { name: 'Create the replies space', exact: true }).click()
    const create = page.getByRole('dialog', { name: 'Create the replies space', exact: true })
    await create.getByRole('textbox', { name: 'Space name*', exact: true }).fill('New reply home')
    await create.getByRole('button', { name: 'Create the replies space', exact: true }).click()
    await page.getByText('Replies space created.', { exact: true }).waitFor()
    assert.equal(await selected.inputValue(), fixture.createdSpace.id)
    assert.equal(new URL(page.url()).searchParams.get('reply-spaces-cursor'), null)
    assert.equal(fixture.reads.length, 3, 'arrival, page two, then created-space first page; no old-cursor refetch')
    const createdUrl = page.url()
    await page.getByRole('button', { name: 'New reply', exact: true }).click()
    const reply = page.getByRole('dialog', { name: 'Save reply', exact: true })
    await reply.getByRole('textbox', { name: 'Title*', exact: true }).fill('Saved in the new home')
    await reply.getByRole('textbox', { name: 'Reply', exact: true }).fill('Fictional answer for this team.')
    await reply.getByRole('button', { name: 'Save reply', exact: true }).click()
    await page.getByText('“Saved in the new home” is ready to use.', { exact: true }).waitFor()
    assert.equal([...fixture.pages.values()][0].spaceId, fixture.createdSpace.id)
    await page.goBack()
    await selected.locator('option').filter({ hasText: 'Reply space 026' }).waitFor({ state: 'attached' })
    assert.equal(await selected.inputValue(), oldId)
    await page.goto(createdUrl, { waitUntil: 'domcontentloaded' })
    await selected.waitFor()
    assert.equal(await selected.inputValue(), fixture.createdSpace.id)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await selected.waitFor()
    assert.equal(await selected.inputValue(), fixture.createdSpace.id)
    for (const name of fixture.forbiddenNames) assert.equal(await page.getByText(name, { exact: true }).count(), 0)

    const rows = [1, 2].map(index => ({ sourceId: `fictional-${index}`, title: `Imported reply ${index}`,
      body: `<p>Fictional source ${index}.</p>`, topic: 'Support' }))
    const before = writeCount(fixture)
    await upload(page, rows)
    await page.getByText('Import complete: 2 created, 0 updated, 0 unchanged.', { exact: true }).waitFor()
    assert.equal(writeCount(fixture) - before, 2)
    await upload(page, rows)
    await page.getByText('Import complete: 0 created, 0 updated, 2 unchanged.', { exact: true }).waitFor()
    assert.equal(writeCount(fixture) - before, 2)
    const updated = [{ ...rows[0], body: '<p>Changed source.</p>', sourceVersion: '2' }, rows[1]]
    await upload(page, updated)
    await page.getByText('Import complete: 0 created, 1 updated, 1 unchanged.', { exact: true }).waitFor()
    assert.equal(writeCount(fixture) - before, 3)
    const local = [...fixture.pages.values()].find(row => row.title === rows[0].title)
    local.latestVersion.body = '<p>Local editorial correction.</p>'
    await upload(page, [{ ...rows[0], sourceId: 'new-before-conflict' }, ...updated])
    await page.getByRole('dialog', { name: 'Import source export', exact: true })
      .getByText('The export could not be imported. Check its format and permissions, then retry; existing source IDs are reconciled.',
        { exact: true }).waitFor()
    assert.equal(writeCount(fixture) - before, 3, 'local conflict preflights before an earlier new source writes')
    assert.equal(local.latestVersion.body, '<p>Local editorial correction.</p>')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false)
    fixture.writeProof = { lateCreate: true, newReplyTarget: fixture.createdSpace.id, reload: true, back: true,
      imported: 2, unchangedReimportWrites: 0, changedSourcePatches: 1, localConflictWrites: 0 }
  },
  finalize: ({ fixture, result }) => { result.assertions = fixture.writeProof },
}]
