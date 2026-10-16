import assert from 'node:assert/strict'
import { channels, uid } from '../perf-00/baseline-fixture.mjs'
import { prepareTypingFixture } from './typing.mjs'
import { revealHistoryEdge, settleTranscript, transcriptSnapshot } from './transcript-probe.js'

const row = (page, number) => page.locator(`#msg-${uid(10_000 + number)}`)
const snapshot = (page) => page.evaluate(() => ({ headings: window.__perfDateHeadingFormats,
  clocks: window.__perfClockFormats, rows: window.__perfClockRows }))
const reset = (page) => page.evaluate(() => {
  window.__perfDateHeadingFormats = 0; window.__perfClockFormats = 0; window.__perfClockRows = {}
})

export const scenarios = [{ id: 'perf-01-row-updates', ticket: 'PERF-01', fixtureMode: 'mock-http',
  description: 'Real row render counts during composer input, immutable message save and reaction refresh',
  prepare: (input) => prepareTypingFixture(input, 1),
  run: async ({ page, fixture }) => {
    await reset(page)
    for (let index = 0; index < 100; index += 1) {
      await page.keyboard.insertText('a')
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)))
    }
    fixture.composerCounts = await snapshot(page)
    if (fixture.assertRowBudget) {
      assert.equal(fixture.composerCounts.headings, 0)
      assert.equal(fixture.composerCounts.clocks, 0, 'unchanged real message rows do not render for composer input')
    }
    await fixture.composer.fill('')
    await revealHistoryEdge(page, uid(10_050), 'end')
    if (page.viewportSize().width < 640) await row(page, 50).tap()
    else await row(page, 50).hover()
    await row(page, 50).getByRole('button', { name: 'Edit message', exact: true }).click()
    const editor = row(page, 50).getByRole('textbox', { name: 'Edit message Markdown', exact: true })
    await editor.getByText('Performance history message 50', { exact: true }).waitFor()
    await settleTranscript(page)
    await editor.fill('Exactly edited message 50')
    await reset(page)
    const saved = page.waitForResponse(response => response.request().method() === 'PATCH'
      && new URL(response.url()).pathname === `/api/threads/${channels[0].defaultThreadId}/messages/${uid(10_050)}`)
    await row(page, 50).getByRole('button', { name: 'Save', exact: true }).click()
    assert.equal((await saved).status(), 200)
    assert.deepEqual((await saved).request().postDataJSON(), { content: 'Exactly edited message 50' })
    await (await saved).finished()
    await editor.waitFor({ state: 'hidden' })
    await row(page, 50).getByText('Exactly edited message 50', { exact: true }).waitFor()
    assert.ok(fixture.updates.some((update) => update.content === 'Exactly edited message 50'))
    assert.equal(await row(page, 49).getByText('Performance history message 49', { exact: true }).textContent(),
      'Performance history message 49')
    fixture.messageCounts = await snapshot(page)
    // A server update also refreshes the feed's author/reaction-name basis.
    // Count all resulting row renders; never ignore that changed callback.
    assert.ok(fixture.messageCounts.clocks > 0, 'the immutable saved message reaches the memoized row')
    await row(page, 50).getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
    await page.getByPlaceholder('Search emojis', { exact: true }).fill('thumbs up')
    const reacted = page.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname === `/api/threads/${channels[0].defaultThreadId}/messages/${uid(10_050)}/reactions`)
    await page.locator('button[data-unified="1f44d"]').click()
    assert.equal((await reacted).status(), 200)
    await row(page, 50).getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
    fixture.reactionCounts = await snapshot(page)
    assert.ok(fixture.reactionCounts.clocks >= fixture.messageCounts.clocks)
    await row(page, 49).getByText('Performance history message 49', { exact: true }).waitFor()
    fixture.completedTranscript = await transcriptSnapshot(page)
  },
  finalize: async ({ fixture, result }) => {
    result.rowRenders = { method: 'Each actual row calls formatClock once; counts keyed by distinct fixture timestamps.',
      budgetMode: fixture.assertRowBudget ? 'candidate-zero-unchanged-row-work' : 'record-baseline-or-calibration',
      historyCoverage: fixture.historyCoverage, preparedTranscript: fixture.preparedTranscript,
      completedTranscript: fixture.completedTranscript,
      unchangedAfter100ComposerInputs: fixture.composerCounts,
      afterImmutableMessageSave: fixture.messageCounts, afterReactionRefresh: fixture.reactionCounts }
  },
}]
