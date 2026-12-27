import assert from 'node:assert/strict'

// Exercise persisted unsaved words in the real editor. The transport supplies
// a newer server revision, just as a paired app saving the same page would.
export const verifyDraftRecovery = async ({ page, state, id, home, open, row, visible, action, shoot }) => {
  const skill = state.skills[0]
  const doc = state.pages[0]
  const original = structuredClone({ skill, doc, versions: state.versions })
  const source = visible(page.getByRole('textbox', { name: 'Markdown source', exact: true }))
  const local = 'Confirm the route before sending a request.'
  const latest = '# Browser automation\n\nUse the active tab selected by the person.'
  const edits = () => state.calls.filter(c => c.method === 'PATCH' && c.path.endsWith('/pages/' + doc.id))
  const start = edits().length
  try {
    await open(home + '/' + id(1))
    await row('SKILL.md').click()
    await page.getByRole('link', { name: 'linked reference', exact: true }).waitFor()
    await action('Edit')
    await source.fill(local)
    doc.revision++
    doc.latestVersion = { ...doc.latestVersion, body: latest }
    skill.revision++
    skill.hasUnpublishedChanges = true
    await page.reload()
    await source.waitFor()
    await page.waitForFunction(text => [...document.querySelectorAll('textarea')].some(el => el.value === text), local)
    await shoot('restored')
    await visible(page.getByText(/This skill changed\. Refresh before saving/)).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save version', exact: true }).count(), 0)
    assert.equal(edits().length, start, 'Restoring local edits cannot overwrite the newer draft')
    await action('Reload latest')
    assert.equal(await source.inputValue(), latest)
    const old = visible(page.getByText('Your edits before reloading', { exact: true }))
    await old.click()
    await visible(page.locator('pre').filter({ hasText: local })).waitFor()
    await shoot('recovered')
    await source.fill(latest + '\n\n' + local)
    await action('Save version')
    await visible(page.getByText('Version saved. Publish the skill when ready.', { exact: true })).waitFor()
    assert.equal(edits().length, start + 1)
    assert.equal(edits().at(-1).body.revision, original.doc.revision + 1)
    assert.equal(doc.latestVersion.body, latest + '\n\n' + local)
    await open(home + '/' + id(1))
    await row('SKILL.md').waitFor()
    await visible(page.getByText('Changes not published', { exact: true })).waitFor()
    await shoot('changed')
    await action('Check content')
    await action('Publish skill')
    await visible(page.getByText('Skill published. Agents can load this guidance.', { exact: true })).waitFor()
    assert.equal(skill.hasUnpublishedChanges, false)
    await visible(page.getByText('Published', { exact: true })).waitFor()
    await shoot('live')
  } finally {
    Object.assign(skill, original.skill, { hasUnpublishedChanges: false })
    Object.assign(doc, original.doc)
    state.versions = original.versions
  }
}
