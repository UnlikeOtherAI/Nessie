import assert from 'node:assert/strict'
import { channels, uid } from '../perf-00/baseline-fixture.mjs'
import { prepareTypingFixture } from './typing.mjs'
import { assertMountedRowsUnchanged, rememberMountedRows, revealHistoryEdge, settleTranscript,
  transcriptSnapshot } from './transcript-probe.js'

const targetId = uid(10_001)
const targetClock = String(Date.UTC(2026, 0, 4, 0, 1))
const frames = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))))
const reset = page => page.evaluate(() => { window.__perfClockRows = {}; window.__perfClockFormats = 0 })
const counts = page => page.evaluate(() => ({ ...window.__perfClockRows }))
const messagePath = `/api/threads/${channels[0].defaultThreadId}/messages/${targetId}`

export const scenarios = [{ id: 'perf-01-row-local-edit-state', ticket: 'PERF-01', fixtureMode: 'mock-http',
  description: 'Twenty actual old-row editor inputs measure unrelated memoized row work', samples: 1, warmups: 0,
  prepare: async input => {
    const fixture = await prepareTypingFixture(input, 1)
    return fixture
  },
  run: async ({ page, fixture }) => {
    const row = await revealHistoryEdge(page, targetId, 'start')
    if (page.viewportSize().width < 640) await row.tap()
    else await row.hover()
    await row.getByRole('button', { name: 'Edit message', exact: true }).click()
    const editor = row.getByRole('textbox', { name: 'Edit message Markdown', exact: true })
    await editor.waitFor()
    assert.equal((await editor.innerText()).trimEnd(), 'Performance history message 1')
    await frames(page)
    await settleTranscript(page)
    fixture.stableRows = await rememberMountedRows(page)
    await reset(page)
    for (let index = 0; index < 20; index++) {
      await editor.fill(`Root editor draft ${index + 1}`)
      await frames(page)
    }
    fixture.editorClockCounts = await counts(page)
    fixture.completedStableRows = await assertMountedRowsUnchanged(page, fixture.stableRows)
    assert.ok(Number(fixture.editorClockCounts[targetClock] ?? 0) > 0, 'The edited row performs actual render work')
    const unrelatedCalls = Object.entries(fixture.editorClockCounts).filter(([key]) => key !== targetClock)
      .reduce((sum, [, calls]) => sum + Number(calls), 0)
    if (fixture.assertRowBudget) assert.equal(unrelatedCalls, 0, 'Candidate editor inputs do not render unrelated mounted rows')
    assert.equal((await editor.innerText()).trimEnd(), 'Root editor draft 20')
    const editedNode = await editor.elementHandle()
    await revealHistoryEdge(page, uid(10_050), 'end')
    assert.equal(await editedNode.evaluate(node => node.isConnected), true, 'An active old editor retains its actual DOM node')
    assert.equal((await editor.innerText()).trimEnd(), 'Root editor draft 20')
    await revealHistoryEdge(page, targetId, 'start')
    await row.getByRole('button', { name: 'Cancel', exact: true }).click()
    await row.getByText('Performance history message 1', { exact: true }).waitFor()
    if (page.viewportSize().width < 640) {
      if (await row.getAttribute('data-actions-open') !== 'true') await row.tap()
    } else await row.hover()
    await row.getByRole('button', { name: 'Edit message', exact: true }).click()
    await editor.getByText('Root editor draft 20', { exact: true }).waitFor()
    await editor.fill('Root committed latest edit')
    const saved = page.waitForResponse(response => response.request().method() === 'PATCH'
      && new URL(response.url()).pathname === messagePath)
    await row.getByRole('button', { name: 'Save', exact: true }).click()
    assert.equal((await saved).status(), 200)
    assert.deepEqual((await saved).request().postDataJSON(), { content: 'Root committed latest edit' })
    await (await saved).finished()
    await editor.waitFor({ state: 'hidden' })
    await row.getByText('Root committed latest edit', { exact: true }).waitFor()
    await page.locator(`#msg-${uid(10_002)}`).getByText('Performance history message 2', { exact: true }).waitFor()
    assert.deepEqual(fixture.updates, [{ content: 'Root committed latest edit' }])
    fixture.savedTranscript = await transcriptSnapshot(page)
    assert.equal(fixture.historyCoverage.logicalMessages, 50)
    await frames(page)
  },
  finalize: async ({ page, fixture, result }) => {
    const row = page.locator(`#msg-${targetId}`)
    if (page.viewportSize().width < 640 && await row.getAttribute('data-actions-open') === 'true') {
      await row.tap({ position: { x: 4, y: 4 } })
      await frames(page)
      assert.equal(await row.getAttribute('data-actions-open'), 'false')
    }
    const entries = Object.entries(fixture.editorClockCounts)
    result.rowLocalState = { logicalRows: 50, editorInputs: 20, targetClock,
      budgetMode: fixture.assertRowBudget ? 'candidate-zero-unrelated-clock-work' : 'record-baseline-or-calibration',
      historyCoverage: fixture.historyCoverage, stableRows: fixture.stableRows,
      completedStableRows: fixture.completedStableRows, savedTranscript: fixture.savedTranscript,
      editedRowClockCalls: Number(fixture.editorClockCounts[targetClock] ?? 0),
      unrelatedRowsClockCalls: entries.filter(([key]) => key !== targetClock)
        .reduce((sum, [, calls]) => sum + Number(calls), 0),
      unrelatedRowsWithClockWork: entries.filter(([key, calls]) => key !== targetClock && Number(calls) > 0).length,
      clockCounts: fixture.editorClockCounts, cancelledDraftRestored: true, latestDraftSaved: true,
      activeEditorNodeSurvivedScroll: true,
      method: 'Actual row editor and existing clock-format instrumentation; no React hook or memo replacement.',
      limitations: 'Controlled render-work counter only; no CPU, latency, production or UOA throughput claim.' }
  },
}]
