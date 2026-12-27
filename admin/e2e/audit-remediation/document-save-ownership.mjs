import assert from 'node:assert/strict'

/** Real editor controls, with its save response held independently of typing/navigation. */
export const verifyDocumentSaveOwnership = async ({ page, open, shot, waitFor }) => {
  await open('late-ack')
  const title = page.getByRole('textbox', { name: 'Document title', exact: true })
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  const release = page.getByRole('button', { name: 'Release save', exact: true })
  await title.fill('Submitted first words')
  await publish.click()
  await release.waitFor()
  await title.fill('Newer unsent words')
  await release.click()
  await publish.waitFor()
  await waitFor(() => release.isDisabled(), 'save acknowledgement settled')
  assert.equal(await title.inputValue(), 'Newer unsent words', 'late ACK must not clear newer edits')
  await shot('late-save-newer-words')

  await publish.click()
  await page.getByRole('button', { name: 'late-space-B', exact: true }).click()
  await title.fill('Other destination words')
  await release.click()
  await waitFor(() => release.isDisabled(), 'save acknowledgement settled')
  assert.equal(await title.inputValue(), 'Other destination words', 'an old scope cannot clear the new draft')
  await shot('late-save-new-destination')

  await publish.click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Open editor', exact: true }).click()
  await title.fill('Reopened editor words')
  await release.click()
  await waitFor(() => release.isDisabled(), 'save acknowledgement settled')
  assert.equal(await title.inputValue(), 'Reopened editor words', 'a retired mount cannot clear its replacement')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Open editor', exact: true }).click()
  assert.equal(await title.inputValue(), 'Reopened editor words', 'the replacement draft remains durable')

  await publish.click()
  await release.click()
  await waitFor(() => release.isDisabled(), 'save acknowledgement settled')
  assert.equal(await title.inputValue(), '', 'ordinary unchanged success still clears its submitted draft')
  await shot('late-save-unchanged-success')
}

/** The menu row of an action that may sit in the bar or behind its overflow on a narrow screen. */
const moreAction = async (page, label) => {
  const own = page.getByRole('button', { name: 'More document actions', exact: true }).filter({ visible: true })
  if (await own.count()) await own.first().click()
  else await page.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).click()
  const item = page.getByRole('menuitem', { name: label, exact: true })
  await item.waitFor()
  return item
}
const chooseMoreAction = async (page, label) => (await moreAction(page, label)).click()

/**
 * An existing document autosaves through the owning KnowledgeProvider
 * (docs/standards/design-system.md → "Settings save as they change"): every
 * save sends If-Match and `version: false`, a late acknowledgement never draws
 * back over newer words, a save somebody else beat reloads the page, and
 * Publish, "Name this version…" or leaving the editor send `version: true`.
 */
export const verifyExistingDocumentSaveOwnership = async ({
  page, pageReads, hold, release, waitFor, shot, patches, bumpRevision,
}) => {
  const edit = page.getByRole('button', { name: 'Edit document', exact: true })
  const title = page.getByRole('textbox', { name: 'Document title', exact: true })
  const typeTitle = async (words) => { await title.fill(words); await title.press('Enter') }
  await edit.click()
  await title.waitFor()
  assert.equal(await page.getByRole('button', { name: 'Save version', exact: true }).count(), 0,
    'an autosaving editor has no Save version')
  assert.equal(await page.getByRole('button', { name: 'Cancel', exact: true }).count(), 0,
    'there is nothing to cancel')

  const done = page.getByRole('button', { name: 'Done', exact: true }).filter({ visible: true })
  const beforeInvalid = patches().length
  for (const [input, message] of [
    ['   ', 'Give this document a title.'],
    ['a'.repeat(241), 'Shorten the title to 240 characters or fewer.'],
  ]) {
    await typeTitle(input)
    await page.getByText(message, { exact: true }).waitFor()
    assert.equal(await title.getAttribute('aria-invalid'), 'true')
    assert.equal(await done.isDisabled(), true)
    const nameVersion = await moreAction(page, 'Name this version…')
    assert.equal(await nameVersion.isDisabled(), true)
    await page.keyboard.press('Escape')
    await nameVersion.waitFor({ state: 'hidden' })
    assert.equal(patches().length, beforeInvalid, 'an invalid title cannot seal a version or autosave')
  }
  const limitTitle = 'A'.repeat(240)
  await typeTitle(limitTitle)
  await waitFor.ready(() => patches().at(-1)?.body.title === limitTitle, 'a 240-character title autosaves')
  assert.equal(await done.isEnabled(), true)
  assert.equal(await title.getAttribute('aria-invalid'), null)
  assert.equal(patches().at(-1).body.body, 'Existing document words.')

  hold()
  await typeTitle('Existing autosaved title')
  await waitFor.held()
  await typeTitle('Existing newer unsent words')
  release()
  await waitFor.ready(() => patches().at(-1)?.body.title === 'Existing newer unsent words', 'newer words autosaved')
  assert.equal(await title.inputValue(), 'Existing newer unsent words', 'a late save never draws back newer words')
  assert.ok(patches().every((patch) => patch.body.version === false && patch.ifMatch !== undefined),
    'typing autosaves with the revision it read and mints no version')
  await shot('existing-autosaved')

  bumpRevision('Someone else’s title')
  await typeTitle('Words that lose the race')
  await page.getByText('Updated by someone else just now', { exact: true }).filter({ visible: true }).waitFor()
  await waitFor.ready(async () => await title.inputValue() === 'Someone else’s title', 'the editor reloads the live page')
  await shot('existing-conflict-reloaded')

  const beforeConflict = patches().length
  const beforeReads = pageReads.count
  bumpRevision('Newer title after a failed read')
  pageReads.refused = true
  await typeTitle('A second rejected edit')
  const retryRead = page.getByRole('alert').filter({ hasText: 'Couldn’t load this page.' })
    .getByRole('button', { name: 'Retry', exact: true })
  await retryRead.waitFor()
  assert.ok(pageReads.count > beforeReads, 'a conflict tried to read the replacement page')
  assert.equal(await done.isDisabled(), true)
  const blockedTitle = page.locator('[inert] input.kb-document-title')
  assert.equal(await blockedTitle.inputValue(), 'A second rejected edit')
  assert.equal(patches().length, beforeConflict + 1)
  await shot('existing-conflict-read-refused')
  const afterFailure = pageReads.count
  pageReads.refused = false
  await retryRead.click()
  await title.waitFor()
  await waitFor.ready(async () => await title.inputValue() === 'Newer title after a failed read', 'Retry reads the new revision')
  assert.equal(pageReads.count, afterFailure + 1)
  assert.equal(patches().length, beforeConflict + 1, 'Retry never replays the stale edit')
  assert.equal(await done.isEnabled(), true)
  await page.getByText('Updated by someone else just now', { exact: true }).filter({ visible: true }).waitFor()

  await typeTitle('Named version title')
  await waitFor.ready(() => patches().at(-1)?.body.title === 'Named version title', 'title autosaved')
  await chooseMoreAction(page, 'Name this version…')
  const naming = page.getByRole('dialog', { name: 'Name this version', exact: true })
  const versionName = naming.getByRole('textbox')
  assert.equal(await versionName.getAttribute('maxlength'), '1000')
  const cancelName = naming.getByRole('button', { name: 'Cancel', exact: true })
  const namingStart = patches().length
  await versionName.fill('Abandoned name')
  await cancelName.click()
  await naming.waitFor({ state: 'detached' })
  await chooseMoreAction(page, 'Name this version…')
  assert.equal(await versionName.inputValue(), '', 'a cancelled name must not leak into the next version')
  assert.equal(patches().slice(namingStart).filter((patch) => patch.body.version).length, 0)
  await naming.getByRole('textbox').fill('Before the review')
  await shot('existing-name-version')
  await naming.getByRole('button', { name: 'Name version', exact: true }).click()
  await waitFor.ready(() => patches().some((patch) => patch.body.version === true
    && patch.body.changeComment === 'Before the review'), 'naming a version seals it with its comment')

  await chooseMoreAction(page, 'Name this version…')
  assert.equal(await versionName.inputValue(), '', 'a submitted name belongs only to the previous version')
  await versionName.fill('   ')
  await naming.getByRole('button', { name: 'Name version', exact: true }).click()
  await waitFor.ready(() => patches().at(-1)?.body.changeComment === 'Untitled version',
    'an unnamed version uses the localised default')
  assert.deepEqual(patches().slice(namingStart).filter((patch) => patch.body.version)
    .map((patch) => patch.body.changeComment), ['Before the review', 'Untitled version'])

  await typeTitle('Final existing words')
  const before = patches().length
  await done.click()
  await edit.waitFor()
  await waitFor.ready(() => patches().slice(before).some((patch) => patch.body.version === true
    && patch.body.title === 'Final existing words'), 'leaving the editor seals the sitting')
  await page.getByRole('heading', { name: 'Final existing words', level: 1, exact: true }).waitFor()
  await shot('existing-left-editor')
}
