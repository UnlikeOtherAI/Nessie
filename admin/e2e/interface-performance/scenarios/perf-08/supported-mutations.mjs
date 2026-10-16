import assert from 'node:assert/strict'
import { pathOf, prepareMessageFixture, reveal, targetId, targetRow, threadId } from './message-fixture.mjs'

const historyPath = `/api/threads/${threadId}/messages`
const detailPath = `${historyPath}/${targetId}`
const draft = 'Unsent comparison draft'
const rowOrder = (page) => page.locator('[data-message-id]').evaluateAll((rows) =>
  rows.map((row) => row.getAttribute('data-message-id')))
const readsOf = (calls) => ({
  history: calls.filter((call) => call.method === 'GET' && call.path === historyPath).length,
  detail: calls.filter((call) => call.method === 'GET' && call.path === detailPath).length,
})

const prepare = async (input, pages) => {
  // Evaluator-only input: never infer the product revision or role from a URL,
  // returned content, or whether a request happened to appear first.
  const readMode = process.env.PERF_08_READ_MODE
  assert.ok(['history', 'detail'].includes(readMode), 'Set PERF_08_READ_MODE explicitly to history or detail')
  const fixture = await prepareMessageFixture(input, pages)
  fixture.readMode = readMode
  fixture.actions = []
  fixture.evidence.messageReadContract = { readMode,
    productRole: readMode === 'history' ? 'frozen-baseline' : 'incremental-candidate',
    commonCaptureLabel: 'Single captures use the common runner candidate label; this explicit contract names the role.' }
  return fixture
}

const observedRefresh = (page, fixture) => {
  const cursors = fixture.readMode === 'history'
    ? Array.from({ length: fixture.historyPages }, (_, index) => index ? `history-${index}` : null)
    : [null]
  return Promise.all(cursors.map(async (cursor) => {
    const response = await page.waitForResponse((candidate) => {
      const request = candidate.request()
      if (request.method() !== 'GET') return false
      if (fixture.readMode === 'detail') return pathOf(request) === detailPath
      const url = new URL(request.url())
      return url.pathname === historyPath && url.searchParams.get('before') === cursor
        && !url.searchParams.has('rootMessageId')
    })
    assert.equal(response.status(), 200)
    assert.equal(await response.finished(), null, 'the actual response must finish before the next action')
    const body = await response.body()
    const sizes = await response.request().sizes()
    return { cursor, decodedBytes: body.byteLength,
      responseBodyBytes: sizes.responseBodySize >= 0 ? sizes.responseBodySize : null }
  }))
}

const commit = async (page, fixture, action, write) => {
  const first = fixture.calls.length
  // Register every page response before writing. Waiting for the old row alone
  // can miss a still-running multi-page refetch on the frozen application.
  const [responses] = await Promise.all([observedRefresh(page, fixture), write()])
  const reads = readsOf(fixture.calls.slice(first))
  assert.deepEqual(reads, fixture.readMode === 'history'
    ? { history: fixture.historyPages, detail: 0 } : { history: 0, detail: 1 }, `${action}: observed read contract`)
  fixture.actions.push({ action, reads, completedResponses: responses.length,
    decodedBytes: responses.reduce((sum, response) => sum + response.decodedBytes, 0),
    responseBodyBytes: responses.every((response) => response.responseBodyBytes !== null)
      ? responses.reduce((sum, response) => sum + response.responseBodyBytes, 0) : null })
}

const assertDraft = async (fixture) => assert.equal(await fixture.composer.innerText(), draft)

export const scenarios = [1, 5, 20].map((pages) => ({
  id: `perf-08-supported-mutations-${pages}-pages`, ticket: 'PERF-08', fixtureMode: 'mock-http',
  description: `Same edit, reaction and delete controls with ${pages} loaded pages on frozen and incremental applications`,
  samples: 1, warmups: 0, prepare: (input) => prepare(input, pages),
  run: async ({ page, fixture }) => {
    await fixture.composer.fill(draft)
    const originalOrder = await rowOrder(page)
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Edit message', exact: true }).click()
    await targetRow(page).getByRole('textbox', { name: 'Edit message Markdown', exact: true }).fill('Exactly edited old message')
    await commit(page, fixture, 'edit', () => targetRow(page).getByRole('button', { name: 'Save', exact: true }).click())
    await targetRow(page).getByRole('textbox', { name: 'Edit message Markdown', exact: true }).waitFor({ state: 'hidden' })
    await targetRow(page).getByText('Exactly edited old message', { exact: true }).waitFor()
    assert.deepEqual(await rowOrder(page), originalOrder)
    await assertDraft(fixture)

    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
    await page.getByPlaceholder('Search emojis', { exact: true }).fill('thumbs up')
    await commit(page, fixture, 'reaction', () => page.locator('button[data-unified="1f44d"]').click())
    await targetRow(page).getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
    assert.deepEqual(await rowOrder(page), originalOrder)
    await assertDraft(fixture)

    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Delete message', exact: true }).click()
    const confirmation = page.getByRole('dialog')
    await confirmation.waitFor({ state: 'visible' })
    await commit(page, fixture, 'delete', () => confirmation.getByRole('button', { name: 'Delete', exact: true }).click())
    await page.getByText('Message has been deleted', { exact: true }).waitFor()
    assert.equal(await targetRow(page).count(), 0)
    assert.deepEqual(await rowOrder(page), originalOrder.filter((id) => id !== targetId))
    await assertDraft(fixture)
    const storage = await page.evaluate(() =>
      JSON.stringify([Object.values(localStorage), Object.values(sessionStorage)]))
    assert.equal(storage.includes('Exactly edited old message'), false)
    assert.equal(storage.includes('Performance history message'), false)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  },
  finalize: ({ fixture, result }) => {
    result.supportedMessageMutations = { loadedPages: pages, messages: pages * 50,
      readMode: fixture.readMode, productRole: fixture.evidence.messageReadContract.productRole,
      actualReads: readsOf(fixture.calls), actions: fixture.actions,
      method: 'Three supported UI mutations; completed real browser responses on controlled HTTP. No lifecycle baseline or latency claim.' }
    assert.deepEqual(result.supportedMessageMutations.actualReads, fixture.readMode === 'history'
      ? { history: 3 * pages, detail: 0 } : { history: 0, detail: 3 })
  },
}))
