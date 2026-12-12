// The collaboration-presence fixture: the real admin against a stubbed API,
// with the per-page live lane replaced by an in-page stream the run feeds
// synthetic `collab.*` events into — the same seam `knowledge-identity`
// stubs. Everything above the transport boundary is production code.
import { readFile } from 'node:fs/promises'
import { presenceColorFor } from '@nessie/schemas'
import {
  htmlId, installDocumentFixtures, plainId, spaceId,
} from '../document-reader/fixtures.mjs'

export { htmlId as documentId, plainId as sheetId, spaceId }
/** A markdown file node: the page `kb_document_edit` writes into, rendered by `FileNodeViewer`. */
export const fileNodeId = '00000000-0000-4000-8000-000000000105'
export const fileNodeMarkdown = [
  '# Q3 notes', '', '## Pricing', '', ...[1, 2, 3].map((n) => `Pricing paragraph ${n}.\n`),
  '## Forecast', '', 'Q3 grows.', '', ...[4, 5, 6].map((n) => `Forecast paragraph ${n}.\n`),
].join('\n')

const at = '2026-11-03T12:00:00.000Z'
const person = (n, displayName) => ({
  id: `9800000${n}-0000-4000-8000-00000000000${n}`, displayName, role: 'member',
  uoaSub: `uoa-presence-${n}`, email: null, createdAt: at, updatedAt: at, channelIds: [],
})
export const people = [
  person(1, 'Dana Rivera'), person(2, 'Sam Okafor'), person(3, 'Mira Chen'), person(4, 'Jonas Weber'),
  person(5, 'Priya Nair'), person(6, 'Luca Romano'), person(7, 'Aiko Tanaka'),
]
export const agent = {
  id: '99000000-0000-4000-8000-000000000001', name: 'Forecast Assistant', role: 'Forecasts', status: 'idle',
  visibility: 'team', lastActivityAt: at, todosEnabled: false, createdAt: at, updatedAt: at, channelIds: [],
}

const paragraph = (n) => `<p>Paragraph ${n}. Our pricing follows the regional plan and the seasonal demand curve, `
  + 'with the outsourced option costed at the linen study rate and the in-house option at the equipment-room rate.</p>'
export const documentBody = [
  '<h2>Pricing</h2>', ...[1, 2, 3, 4, 5, 6].map(paragraph),
  '<h2>Forecast</h2>', ...[7, 8, 9, 10, 11].map(paragraph),
  '<h3>Notes</h3>', ...[12, 13, 14].map(paragraph),
  '<h2>Risks</h2>', ...[15, 16, 17, 18].map(paragraph),
].join('')

/** A `collab.presence` event from one participant's client. */
export const frame = ({ actingFor, agent: asAgent, anchor = null, clientId, mode, person: who, resourceId }) => ({
  clientId, reason: 'move', ts: new Date().toISOString(),
  location: { surface: anchor?.kind === 'cells' ? 'spreadsheet' : 'document', resourceId, mode, anchor },
  ...(anchor?.kind === 'cells' ? { detail: { surface: 'spreadsheet', draft: null } } : {}),
  participant: asAgent
    ? { type: 'agent', id: asAgent.id, displayName: asAgent.name, color: '#d97706',
        runId: '77000000-0000-4000-8000-000000000001', ...(actingFor ? { actingForUserId: actingFor.id } : {}) }
    : { type: 'user', id: who.id, displayName: who.displayName, color: presenceColorFor(who.id) },
})
export const section = (headingText, ordinal = 0) => ({ kind: 'section', headingText, ordinal })
export const cells = (r, c) => ({
  kind: 'cells', sheet: 0, sheetName: 'Sheet1', selection: { r0: r, c0: c, r1: r, c1: c }, cursor: { r, c },
})

/**
 * Installs the document fixtures with a long sectioned rich-text page, the
 * people and the agent, a recording `/presence` ingress, and the in-page lane.
 */
export const installPresenceFixture = async (context, { theme = 'nessie', projectDocuments = false, readOnly = false } = {}) => {
  const fixture = await installDocumentFixtures(context, { liveUpdates: false, projectDocuments, readOnly })
  const page = fixture.documentFixture.listedPages.find((row) => row.id === htmlId)
  Object.assign(page, { title: 'Q3 budget', parentPageId: null })
  page.latestVersion.body = documentBody
  const node = structuredClone(page)
  Object.assign(node, { id: fileNodeId, kind: 'file', title: 'notes.md' })
  Object.assign(node.latestVersion, { id: fileNodeId, pageId: fileNodeId, body: null, attachmentId: fileNodeId })
  fixture.documentFixture.listedPages.push(node)
  const sheet = fixture.documentFixture.listedPages.find((row) => row.id === plainId)
  Object.assign(sheet, { kind: 'spreadsheet', title: 'Q3 Forecast', parentPageId: null })
  const snapshot = (await readFile(new URL('../../test/fixtures/q3-forecast.icalc', import.meta.url))).toString('base64')
  const posts = []
  const leaves = []
  await context.route('**/api/**', (route, request) => {
    const path = new URL(request.url()).pathname
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/identity/users') return json(people)
    if (path === '/api/v1/agents' || path === '/api/v1/agents/all') return json([agent])
    if (path === `/api/v1/agents/${agent.id}`) return json(agent)
    if (path.endsWith('/presence') && request.method() === 'POST') {
      posts.push(request.postDataJSON().frame)
      return json({ published: true })
    }
    if (path.endsWith('/presence') && request.method() === 'DELETE') {
      leaves.push(new URL(request.url()).searchParams.get('clientId'))
      return json({ left: true })
    }
    if (path === `/api/v1/knowledge/pages/${fileNodeId}`) return json(node)
    if (path === `/api/v1/knowledge/pages/${fileNodeId}/versions/${fileNodeId}/download`) {
      return route.fulfill({ body: fileNodeMarkdown, contentType: 'text/markdown' })
    }
    if (path === `/api/v1/knowledge/pages/${plainId}/spreadsheet`) return json({ pageId: plainId,
      engineVersion: '0.8.3', headSeq: 0, revision: 1, title: 'Q3 Forecast', batches: [],
      sheets: [{ index: 0, name: 'Sheet1', color: null, hidden: false }], snapshot: { bytes: snapshot, seq: 0 },
      viewer: { canWrite: true, actor: { id: fixture.ids.user, type: 'user', displayName: 'Alex', color: '#2563eb' } } })
    if (path.endsWith('/spreadsheet/ops')) return json({ batches: [], headSeq: 0, hasMore: false })
    if (path.endsWith('/spreadsheet/filters/0')) return json({ sheet: 0, filter: null })
    return route.fallback()
  })
  await context.addInitScript((chosen) => {
    if (window.top !== window) return
    localStorage.setItem('nessie.theme.choice', chosen)
    localStorage.setItem('nessie.theme.applied', chosen)
    localStorage.setItem('nessie.language', 'en-GB')
    const original = window.fetch.bind(window)
    window.__collab = { controllers: [], down: false, connections: 0 }
    window.fetch = (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!/\/api\/v1\/knowledge\/pages\/[^/]+\/live\?/.test(url)) return original(input, init)
      window.__collab.connections++
      if (window.__collab.down) return Promise.resolve(new Response(null, { status: 503 }))
      return Promise.resolve(new Response(new ReadableStream({ start(controller) {
        window.__collab.controllers.push(controller)
        controller.enqueue(new TextEncoder().encode(': connected\n\n'))
      } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))
    }
  }, theme)
  return { fixture, leaves, posts }
}

/** Feed events to every open in-page lane. */
export const feed = (page, events) => page.evaluate((frames) => {
  const encoder = new TextEncoder()
  for (const [event, data] of frames) {
    const bytes = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    for (const controller of window.__collab.controllers) controller.enqueue(bytes)
  }
}, events)

/** Drop every open lane: the reader sees a close and the retry ladder reconnects. */
export const dropLanes = (page, { down }) => page.evaluate((isDown) => {
  window.__collab.down = isDown
  for (const controller of window.__collab.controllers.splice(0)) { try { controller.close() } catch {} }
}, down)
