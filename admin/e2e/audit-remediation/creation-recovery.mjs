import assert from 'node:assert/strict'
import { CREATION_FOLDER } from './creation-transport.mjs'

export const verifyCreationRecovery = async ({ page, open, shot, waitFor, creation }) => {
  const title = page.getByRole('textbox', { name: 'Document title', exact: true })
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  const begin = async () => {
    await open('creation-recovery')
    await page.getByRole('button', { name: 'New recovery document', exact: true }).click()
    await title.waitFor()
    await page.getByRole('option', { name: /Research folder/ }).waitFor({ state: 'attached' })
  }
  const saved = () => page.getByRole('button', { name: 'New recovery document', exact: true }).waitFor()
  await begin()
  const existingCreates = creation.state.counts.creates
  const titleAlert = page.getByText('Shorten the title to 240 characters or fewer.', { exact: true })
  const comment = page.getByRole('textbox', { name: 'Change comment', exact: true })
  assert.equal(await comment.getAttribute('maxlength'), '1000')
  await title.fill('A'.repeat(241))
  await page.locator('[contenteditable=true]').fill('Original body words')
  await publish.click()
  await titleAlert.waitFor()
  assert.equal(await title.getAttribute('aria-invalid'), 'true')
  assert.equal(creation.state.counts.creates, existingCreates)
  await title.fill('A'.repeat(240))
  await titleAlert.waitFor({ state: 'detached' })
  assert.equal(await title.getAttribute('aria-invalid'), null)
  assert.equal(await page.locator('[contenteditable=true]').innerText(), 'Original body words')
  await title.fill('Original submitted document')
  const before = { ...creation.state.counts }
  creation.state.lose = 'create'
  await publish.click()
  await waitFor(() => creation.state.counts.creates === before.creates + 1, 'creation committed with its response lost')
  await waitFor(() => publish.isEnabled(), 'creation error retained the editor')
  await page.getByRole('alert').waitFor()
  await title.fill('Newer durable words 🍵')
  await page.getByLabel('Folder', { exact: true }).selectOption(CREATION_FOLDER)
  await waitFor(() => page.evaluate(() => Object.keys(localStorage).some((key) => {
    if (!key.includes('draft:kb-page')) return false
    try { return JSON.parse(localStorage.getItem(key)).title === 'Newer durable words 🍵' } catch { return false }
  })), 'newer words became durable before reload')
  const originalKey = creation.state.requests.findLast((request) => request.method === 'POST').key
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New recovery document', exact: true }).click()
  assert.equal(await title.inputValue(), 'Newer durable words 🍵')
  assert.equal(await page.getByLabel('Folder', { exact: true }).inputValue(), CREATION_FOLDER)
  await shot('creation-lost-response-restored')
  await publish.click(); await saved()
  assert.deepEqual(creation.state.counts, { creates: before.creates + 1, updates: before.updates + 1,
    moves: before.moves + 1, publications: before.publications + 1 })
  assert.equal(creation.state.requests.filter((request) => request.method === 'POST' && request.key === originalKey).length, 1)
  const recovered = [...creation.pages.values()].find((record) => record.title === 'Newer durable words 🍵')
  assert(recovered)
  assert.equal(recovered.parentPageId, CREATION_FOLDER)
  assert.equal(recovered.latestVersion.versionNumber, 2)
  assert.equal(recovered.publishedVersionId, recovered.latestVersion.id)
  await shot('creation-recovered-same-page')

  await begin()
  await title.fill('Known page before publication loss')
  const knownBefore = { ...creation.state.counts }
  creation.state.lose = 'publish'
  await publish.click()
  await waitFor(() => creation.state.counts.publications === knownBefore.publications + 1, 'publication committed')
  await waitFor(() => publish.isEnabled(), 'unknown publication leaves the words open')
  await page.getByRole('alert').waitFor()
  await page.getByLabel('Folder', { exact: true }).selectOption(CREATION_FOLDER)
  await shot('creation-publish-response-lost')
  await page.getByRole('button', { name: 'Save as draft', exact: true }).click(); await saved()
  assert.deepEqual(creation.state.counts, { creates: knownBefore.creates + 1, updates: knownBefore.updates,
    moves: knownBefore.moves + 1, publications: knownBefore.publications + 1 })

  await begin(); await title.fill('Quota must retain these words')
  await page.evaluate(() => {
    window.__draftSetItem = Storage.prototype.setItem
    window.__attemptedCreationKeys = []
    Storage.prototype.setItem = function (key, value) {
      if (key.includes('draft:kb-page')) {
        const draft = JSON.parse(value)
        if (draft.creation) window.__attemptedCreationKeys.push(draft.creation.key)
        throw new DOMException('Quota fixture', 'QuotaExceededError')
      }
      return window.__draftSetItem.call(this, key, value)
    }
  })
  const quotaBefore = creation.state.counts.creates
  await publish.click()
  await waitFor(() => page.evaluate(() => window.__attemptedCreationKeys.length > 0), 'strict draft persistence attempted')
  await waitFor(() => publish.isEnabled(), 'quota failure settles without server work')
  await page.getByRole('alert').waitFor()
  assert.equal(creation.state.counts.creates, quotaBefore)
  assert.equal(await title.inputValue(), 'Quota must retain these words')
  await shot('creation-quota-retained-words')
  const quotaKey = await page.evaluate(() => {
    Storage.prototype.setItem = window.__draftSetItem
    return window.__attemptedCreationKeys[0]
  })
  await publish.click(); await saved()
  assert.equal(creation.state.counts.creates, quotaBefore + 1)
  assert.equal(creation.state.requests.findLast((request) => request.method === 'POST' && request.key)?.key, quotaKey)
}
