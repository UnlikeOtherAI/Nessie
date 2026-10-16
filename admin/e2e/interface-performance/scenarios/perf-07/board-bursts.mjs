import assert from 'node:assert/strict'
import { ids } from '../perf-00/baseline-fixture.mjs'
import { installBoardRealtimeFixture } from './board-fixture.mjs'

const boardReady = async (page, cards) => {
  await page.getByText('Performance ticket 1', { exact: true }).waitFor()
  await page.getByText(`Performance ticket ${cards}`, { exact: true }).waitFor({ state: 'attached' })
}

export const scenarios = [50, 500].flatMap((cards) => ['board.updated', 'task.updated'].flatMap((event) =>
  [1, 5, 20, 100].map((burst) => ({
    id: `perf-07-board-${cards}-${event.split('.')[0]}-burst-${burst}`,
    ticket: 'PERF-07',
    description: `${cards} mixed ordinary/run cards, ${burst} ${event} frames, current snapshot visible`,
    fixtureMode: 'mock-http',
    prepare: async ({ context, page, baseURL }) => {
      const fixture = await installBoardRealtimeFixture(context, { cards })
      await page.goto(`${baseURL}/projects/${ids.project}/board`, { waitUntil: 'domcontentloaded' })
      await boardReady(page, cards)
      await page.waitForFunction(() => document.visibilityState === 'visible')
      assert.ok(fixture.sockets.size, 'readiness includes the shared activity socket')
      fixture.beforeReads = fixture.reads.length
      fixture.beforeFrames = fixture.snapshot().publishedFrames
      return fixture
    },
    run: async ({ page, fixture }) => {
      const title = fixture.publish(burst, event)
      await page.getByText(title, { exact: true }).waitFor()
      await page.getByText(`Performance ticket ${cards}`, { exact: true }).waitFor({ state: 'attached' })
    },
    settleMs: 300,
    finalize: async ({ fixture, result }) => {
      const requests = result.requestRecords.filter((record) => record.url === fixture.tasksPath)
      assert.ok(requests.length, 'a frame must lead to an authoritative owning-board HTTP read')
      assert.ok(requests.some((record) => record.state === 'completed' && record.status === 200))
      result.boardBurst = {
        cards, burst, event, fixture: fixture.evidence, ...fixture.snapshot(),
        publishedDuringMeasurement: fixture.snapshot().publishedFrames - fixture.beforeFrames,
        attemptedBoardReads: requests.length,
        completedBoardReads: requests.filter((record) => record.state === 'completed').length,
        failedBoardReads: requests.filter((record) => record.state === 'failed').length,
        pendingBoardReads: requests.filter((record) => record.state === 'pending').length,
        decodedBoardBytes: requests.reduce((sum, record) => sum + (record.decodedBytes ?? 0), 0),
        fulfilledFixtureReads: fixture.reads.slice(fixture.beforeReads),
        boundary: 'HTTP/frame/rendering only; no real API/SQL/UOA or delta protocol claim',
      }
    },
  }))))
