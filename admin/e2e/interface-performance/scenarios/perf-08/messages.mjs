import assert from 'node:assert/strict'
import {
  canonicalRead, prepareMessageFixture, reveal, targetId, targetRow, threadId,
} from './message-fixture.mjs'

const at = '2026-10-16T12:00:00.000Z'

const assertCalls = (fixture, reads, action) => {
  const history = fixture.calls.filter((call) => call.method === 'GET' && call.path === `/api/threads/${threadId}/messages`)
  const detail = fixture.calls.filter((call) => call.method === 'GET' && call.path === `/api/threads/${threadId}/messages/${targetId}`)
  assert.equal(history.length, 0, `${action}: loaded pages are not re-read`)
  assert.equal(detail.length, reads, `${action}: each committed change reads its one entitled row`)
}
export const scenarios = [1, 5, 20].map((pages) => ({
  id: `perf-08-message-updates-${pages}-pages`, ticket: 'PERF-08', fixtureMode: 'mock-http',
  description: `Older-row edit, reaction, lifecycle event and delete with ${pages} loaded history pages`,
  samples: 1, warmups: 0, prepare: (input) => prepareMessageFixture(input, pages),
  run: async ({ page, fixture }) => {
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Edit message', exact: true }).click()
    await targetRow(page).getByRole('textbox', { name: 'Edit message Markdown', exact: true }).fill('Exactly edited old message')
    const edited = canonicalRead(page)
    await targetRow(page).getByRole('button', { name: 'Save', exact: true }).click()
    assert.equal((await edited).status(), 200)
    await targetRow(page).getByRole('textbox', { name: 'Edit message Markdown', exact: true }).waitFor({ state: 'hidden' })
    await targetRow(page).getByText('Exactly edited old message', { exact: true }).waitFor()
    assertCalls(fixture, 1, 'edit')
    assert.equal(await page.locator('[data-message-id]').count(), pages * 50)
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
    await page.getByPlaceholder('Search emojis', { exact: true }).fill('thumbs up')
    const reacted = canonicalRead(page)
    await page.locator('button[data-unified="1f44d"]').click()
    assert.equal((await reacted).status(), 200)
    await targetRow(page).getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
    assertCalls(fixture, 2, 'reaction')
    const current = fixture.rows.get(targetId)
    fixture.rows.set(targetId, { ...current, content: 'Committed external edit', editedAt: at })
    const announced = canonicalRead(page)
    fixture.emit({ type: 'event', event: 'message.updated', ts: at,
      data: { messageId: targetId, threadId, editedAt: at } })
    assert.equal((await announced).status(), 200)
    await targetRow(page).getByText('Committed external edit', { exact: true }).waitFor()
    assertCalls(fixture, 3, 'lifecycle event')
    assert.equal(await page.locator(`[data-message-id="${targetId}"]`).count(), 1)
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Delete message', exact: true }).click()
    const confirmation = page.getByRole('dialog')
    await confirmation.waitFor({ state: 'visible' })
    const removed = canonicalRead(page)
    await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
    assert.equal((await removed).status(), 200)
    await page.getByText('Message has been deleted', { exact: true }).waitFor()
    assertCalls(fixture, 4, 'delete')
    // The existing feed renders an older deletion as a small tombstone without
    // an actionable row id/avatar. Other loaded rows retain their positions.
    assert.equal(await page.locator('[data-message-id]').count(), pages * 50 - 1)
    assert.equal(await targetRow(page).count(), 0)
    await page.getByText('Performance history message 2', { exact: true }).waitFor({ state: 'attached' })
    const storage = await page.evaluate(() => ({
      local: Object.values(localStorage), session: Object.values(sessionStorage),
    }))
    assert.equal(JSON.stringify(storage).includes('Committed external edit'), false)
    assert.equal(JSON.stringify(storage).includes('Performance history message'), false)
  },
  finalize: ({ fixture, result }) => {
    result.incrementalMessages = { loadedPages: pages, messages: pages * 50,
      historyReadsAfterInitialLoad: fixture.calls.filter((call) => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages`).length,
      messageReadsAfterInitialLoad: fixture.calls.filter((call) => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages/${targetId}`).length,
      method: 'Actual channel/composer/row and lifecycle consumer; controlled HTTP counts, no database or latency claim.' }
  },
}))
