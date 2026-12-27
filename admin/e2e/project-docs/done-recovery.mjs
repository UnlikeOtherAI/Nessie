import assert from 'node:assert/strict'

/** These two routes are also usable by a person without a script to release
 * a held request. Retry must repeat a write or a read according to the error. */
export async function checkDoneRecovery(page, fixture) {
  const title = page.getByRole('textbox', { name: 'Document title', exact: true })
  const button = name => page.getByRole('button', { name, exact: true })
  const settled = () => page.evaluate(() => window.__projectDocsFixture.settled())
  const requests = () => page.evaluate(() => {
    const { pages, writes, reads } = window.__projectDocsFixture
    const path = `/api/v1/knowledge/pages/${pages[0].id}`
    return { edits: writes.filter(write => write.path === path), reads: reads.filter(read => read === path).length }
  })
  const openEditor = async () => {
    await button('New').last().click()
    await page.getByRole('menuitem', { name: 'Document', exact: true }).click()
    await title.waitFor()
    await settled()
  }
  const newDocument = async search => {
    await page.goto(fixture + search)
    await openEditor()
    return page.evaluate(() => window.__projectDocsFixture.spaceId)
  }
  const restoredTitle = async expected => {
    await page.waitForFunction(([field, value]) => field.value === value, [await title.elementHandle(), expected])
    assert.equal(await title.inputValue(), expected)
  }
  // Keep a real, unsaved validation case in a previous sample. Moving to
  // another sample must not need a storage clear, even on an append-only input.
  const longTitle = 'x'.repeat(241)
  const previous = await newDocument('?seal=refused&sample=1')
  await title.fill('Unfinished minutes')
  const toolbar = page.getByTestId('knowledge-detail-action-bar').filter({ visible: true })
  const cancel = toolbar.getByRole('button', { name: 'Cancel', exact: true })
  if (await cancel.isVisible()) await cancel.click()
  else {
    await toolbar.getByRole('button', { name: 'More page actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Cancel', exact: true }).click()
  }
  await title.waitFor({ state: 'hidden' })
  await settled()
  await openEditor()
  await restoredTitle('Unfinished minutes')
  assert.equal(await page.evaluate(() => window.__projectDocsFixture.writes
    .filter(write => write.path.endsWith('/pages')).length), 0, 'Cancel keeps a local draft without creating a page')
  await title.fill(longTitle)
  const spaces = new Set([previous])
  for (const [mode, extra] of [['refused', ''], ['conflict', ''], ['conflict', '&view=list&sample=2']]) {
    const space = await newDocument(`?seal=${mode}${extra}`)
    assert.equal(spaces.has(space), false)
    spaces.add(space)
    assert.equal(await title.inputValue(), '')
    await title.fill('Approval draft')
    await button('Save as draft').click()
    await button('Edit document').waitFor()
    await settled()
    await button('Edit document').click()
    await title.waitFor()
    await settled()
    await title.fill('Revised approval')
    await title.press('Enter')
    await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
    await button('Done').click()
    const message = mode === 'conflict' ? 'Couldn’t load this page.' : 'Couldn’t save.'
    const retry = page.getByRole('alert').filter({ hasText: message }).getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    const before = await requests()
    assert.deepEqual(before.edits.map(write => [write.body.title, write.body.version, write.ifMatch]),
      [['Revised approval', false, '0'], ['Revised approval', true, '1']])
    if (mode === 'conflict') {
      assert.equal(await button('Done').isDisabled(), true)
      const directoryReads = () => page.evaluate(() => {
        const { pages, reads } = window.__projectDocsFixture
        return reads.filter(read => read === `/api/v1/knowledge/directory/pages/${pages[0].id}`).length
      })
      const previousReads = await directoryReads()
      await retry.click()
      await page.getByRole('button', { name: 'Done', exact: true, disabled: false }).waitFor()
      await title.waitFor()
      assert.equal(await title.inputValue(), 'Another editor’s revision')
      assert.deepEqual(await requests(), { ...before, reads: before.reads + 1 })
      await button('Done').click()
      await page.getByRole('heading', { name: 'Another editor’s revision', exact: true }).last().waitFor()
      await settled()
      assert.equal(await directoryReads(), previousReads + 1)
      if (extra && page.viewportSize().width === 1280) {
        const row = page.getByRole('option').filter({ hasText: 'Another editor’s revision' })
        await row.waitFor()
        assert.equal(await page.getByRole('option').filter({ hasText: 'Revised approval' }).count(), 0)
      }
      assert.deepEqual((await requests()).edits, before.edits)
    } else {
      assert.equal(await title.inputValue(), 'Revised approval')
      await retry.click()
      await page.getByRole('heading', { name: 'Revised approval', exact: true }).last().waitFor()
      assert.deepEqual((await requests()).edits, [...before.edits, before.edits[1]])
    }
    await button('Edit document').waitFor()
  }
  assert.equal(await newDocument('?seal=refused&sample=1'), previous)
  await restoredTitle(longTitle)
}
