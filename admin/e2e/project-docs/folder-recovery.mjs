import assert from 'node:assert/strict'

async function checkRenameRecovery(page, width, original, cancel) {
  const folder = title => page.getByRole('option', { name: `Open folder ${title}`, exact: true })
  const id = await folder(original).getAttribute('data-finder-row')
  const read = () => page.evaluate(() => {
    const { pages: [item], writes } = window.__projectDocsFixture
    return {
      title: item.title, revision: item.revision,
      patches: writes.filter(write => write.path === `/api/v1/knowledge/pages/${item.id}`)
        .map(({ body, ifMatch }) => ({ body, ifMatch })),
    }
  })
  if (cancel) {
    await folder(original).click({ button: 'right' })
    const name = width === 390 ? 'Rename' : 'Rename F2'
    await page.getByRole('menuitem', { name, exact: true }).click()
  } else await folder(original).press('F2')
  const field = page.locator('[data-finder-rename]')
  const input = field.getByRole('textbox', { name: 'Name', exact: true })
  await input.waitFor()
  assert.equal(await input.inputValue(), original)
  const attempted = '  Travel expenses  '
  await input.fill(attempted)
  await input.press('Enter')
  await field.getByRole('alert').waitFor()
  assert.equal(await field.getByRole('alert').textContent(), 'Couldn’t rename that')
  assert.equal(await input.inputValue(), attempted)
  assert.equal(await input.isEditable(), true)
  const refused = { body: { title: attempted.trim() }, ifMatch: '0' }
  const afterRefusal = { title: original, revision: 0, patches: [refused] }
  assert.deepEqual(await read(), afterRefusal)
  await input.fill('Travel')
  await input.blur()
  assert.deepEqual(await read(), afterRefusal)
  await field.getByRole('button', { name: cancel ? 'Cancel' : 'Retry', exact: true }).click()
  await field.waitFor({ state: 'detached' })
  const saved = folder(cancel ? original : 'Travel')
  await saved.waitFor()
  assert.equal(await saved.getAttribute('data-finder-row'), id)
  assert.deepEqual(await read(), cancel ? afterRefusal : {
    title: 'Travel', revision: 1, patches: [refused, { body: { title: 'Travel' }, ifMatch: '0' }],
  })
}

export async function checkFolderRecovery(page, width, fixture) {
  const row = page.locator('[data-finder-new-folder]')
  const input = row.getByRole('textbox', { name: 'Folder name', exact: true })
  const retry = row.getByRole('button', { name: 'Retry', exact: true })
  const cancel = row.getByRole('button', { name: 'Cancel', exact: true })
  const open = async () => {
    await page.getByRole('button', { name: 'New', exact: true }).last().click()
    await page.getByRole('menuitem', { name: 'Folder', exact: true }).click()
    await input.waitFor()
    assert.equal(await input.inputValue(), '')
  }
  const read = () => page.evaluate(() => {
    const { writes, pages, spaceId } = window.__projectDocsFixture
    return {
      attempts: writes.filter(write => write.path === `/api/v1/knowledge/spaces/${spaceId}/pages`)
        .map(write => write.body),
      folders: pages.map(({ kind, title, parentPageId }) => ({ kind, title, parentPageId })),
    }
  })
  const folder = title => ({ kind: 'folder', title, parentPageId: null })
  const checkCreated = async title => {
    await row.waitFor({ state: 'detached' })
    await page.waitForFunction(() => {
      const { pages, reads } = window.__projectDocsFixture
      return pages.length === 1 && reads.includes(`/api/v1/knowledge/directory/pages/${pages[0].id}`)
    })
    const item = page.getByRole('option', { name: `Open folder ${title}`, exact: true })
    await item.waitFor()
    assert.equal(await item.getAttribute('data-finder-row'), await page.evaluate(() => window.__projectDocsFixture.pages[0].id))
    assert.equal(await item.getAttribute('data-finder-kind'), 'folder')
  }
  const refused = async (name) => {
    await row.getByRole('alert').waitFor()
    assert.equal(await row.getByRole('alert').textContent(), 'Folder could not be created')
    assert.equal(await input.inputValue(), name)
    assert.equal(await input.isEditable(), true)
    assert.equal(await retry.isEnabled(), true)
    assert.equal(await cancel.isEnabled(), true)
    assert.deepEqual(await read(), { attempts: [folder(name.trim())], folders: [] })
  }

  // Continue from the failed project read after Retry. Hold the first folder
  // write open while the field loses focus and the user presses Enter again.
  await open()
  const title = '  Receipts  '
  await input.fill(title)
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.deepEqual(await read(), { attempts: [], folders: [] })
  await input.press('Enter')
  await page.waitForFunction(() => window.__projectDocsFixture.writes.some(write => write.body?.kind === 'folder'))
  assert.equal(await input.isDisabled(), true)
  await page.keyboard.press('Enter')
  await input.blur()
  assert.deepEqual(await read(), { attempts: [folder('Receipts')], folders: [] })
  await page.evaluate(() => window.__projectDocsFixture.releaseFolder())
  await refused(title)
  await retry.click()
  await checkCreated('Receipts')
  assert.deepEqual(await read(), { attempts: [folder('Receipts'), folder('Receipts')], folders: [folder('Receipts')] })
  await checkRenameRecovery(page, width, 'Receipts', false)

  // Desktop List and the phone welcome share the same editor. Blur still
  // submits a fresh name, while cancelling a failed edit must never post it.
  await page.goto(`${fixture}?view=list&folder=retry`)
  if (width === 390) await page.getByRole('button', { name: 'New folder', exact: true }).click()
  else await open()
  await input.fill('Rejected')
  await input.blur()
  await refused('Rejected')
  await input.fill('Do not submit')
  await cancel.click()
  await row.waitFor({ state: 'detached' })
  await open()
  await input.fill('Discard')
  await input.press('Escape')
  await row.waitFor({ state: 'detached' })
  assert.deepEqual(await read(), { attempts: [folder('Rejected')], folders: [] })

  await page.goto(`${fixture}?view=list&folder=retry&rename=retry`)
  await open()
  await input.fill('Old name')
  await input.press('Enter')
  await refused('Old name')
  await input.fill('Corrected')
  await input.press('Enter')
  await checkCreated('Corrected')
  assert.deepEqual(await read(), { attempts: [folder('Old name'), folder('Corrected')], folders: [folder('Corrected')] })
  await checkRenameRecovery(page, width, 'Corrected', true)
}
