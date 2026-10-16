import assert from 'node:assert/strict'
import { installBaselineFixture, ids, uid } from '../perf-00/baseline-fixture.mjs'
import { board, task } from '../../../read-cache/fixtures.mjs'

/** Controlled HTTP/frame fixture, never server membership or SQL evidence. */
export const installBoardRealtimeFixture = async (context, { cards, role = 'member' }) => {
  const sockets = new Set()
  // Instrument the shared fixture's existing idle socket registration instead
  // of installing competing socket handlers or a second frontend transport.
  const fixture = await installBaselineFixture({
    addInitScript: context.addInitScript.bind(context),
    route: context.route.bind(context),
    routeWebSocket: (url, handler) => context.routeWebSocket(url, (socket) => {
      handler({
        onMessage: socket.onMessage.bind(socket),
        send: (frame) => {
          socket.send(frame)
          if (JSON.parse(String(frame)).type === 'subscribed') sockets.add(socket)
        },
      })
      socket.onClose(async (code, reason) => {
        sockets.delete(socket)
        await socket.close({ code, reason })
      })
    }),
  }, { cards, role })
  const rows = Array.from({ length: cards }, (_, index) => ({ ...task,
    id: uid(300 + index), position: index, viewerCanEdit: role === 'admin',
    title: `Performance ticket ${index + 1}`,
    // Both client paths receive this same fixture, including ordinary cards and
    // cards originating from runs. No estimated compact delta is substituted.
    runId: index % 2 ? uid(40_000 + index) : null,
    detail: index % 2 ? 'Synthetic committed run result. '.repeat(20) : null,
  }))
  const reads = []
  let revision = 0
  let published = 0
  const tasksPath = `/api/projects/${ids.project}/boards/${ids.board}/tasks`
  await context.route('**/api/projects/*/boards/*/tasks*', async (route) => {
    if (new URL(route.request().url()).pathname !== tasksPath) return route.fallback()
    const body = JSON.stringify({ data: { tasks: rows, truncated: false, epics: [] } })
    const receipt = { revision, responseBytes: Buffer.byteLength(body), fulfilled: false }
    reads.push(receipt)
    await route.fulfill({ body, contentType: 'application/json' })
    receipt.fulfilled = true
  })
  const publish = (count, event) => {
    assert.ok(sockets.size, 'owning shell activity socket must be attached before publication')
    revision += 1
    rows[0].title = `Performance ticket 1 revision ${revision}`
    const data = event === 'board.updated' ? { projectId: ids.project }
      : { taskId: rows[0].id, status: rows[0].status }
    // Each real routed socket receives separate WebSocket messages. Browser
    // scheduling/profile determines arrival spacing; the deterministic unit
    // case separately proves one fixed window across separate timer tasks.
    for (let index = 0; index < count; index += 1) for (const socket of sockets) {
      socket.send(JSON.stringify({ type: 'event', event, data, ts: new Date().toISOString() }))
      published += 1
    }
    return rows[0].title
  }
  return { ...fixture, tasksPath, reads, publish, sockets, board,
    evidence: { ...fixture.evidence, rowCounts: { ...fixture.evidence.rowCounts,
      ordinaryCards: Math.ceil(cards / 2), runCards: Math.floor(cards / 2) },
      board: { kind: 'default', epics: 0 }, authority: 'controlled-http-and-websocket-only' },
    snapshot: () => ({ revision, publishedFrames: published, connectedSockets: sockets.size }) }
}
