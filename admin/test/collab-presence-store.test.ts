import assert from 'node:assert/strict'
import test from 'node:test'

import type { CollabPresenceEvent, DocumentSseEvent } from '@nessie/schemas'
import {
  PEER_EXPIRY_MS,
  adaptLaneEvent,
  clipDraft,
  collapse,
  createFrameThrottle,
  createPresenceStore,
} from '../src/lib/collaboration-presence/store'

// The client's presence rules with no DOM, no lane and no server: expiry and
// leave, the sender's throttle, the collapse of tabs and runs into one tile,
// the drop of the viewer's own tiles, and the one-release reader of the old
// `sheet.presence` spelling. docs/standards/collaboration-presence.md

const PAGE = '11111111-1111-4111-8111-111111111111'
const DANA = '22222222-2222-4222-8222-222222222222'
const SAM = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'

const event = (input: {
  clientId: string
  id?: string
  type?: 'user' | 'agent'
  name?: string
  mode?: CollabPresenceEvent['location']['mode']
  heading?: string
  draft?: string
  actingFor?: string
}): CollabPresenceEvent => ({
  clientId: input.clientId,
  reason: 'move',
  location: {
    surface: 'document',
    resourceId: PAGE,
    mode: input.mode ?? 'viewing',
    anchor: input.heading ? { kind: 'section', headingText: input.heading, ordinal: 0 } : null,
  },
  ...(input.draft !== undefined
    ? { detail: { surface: 'spreadsheet' as const, draft: { r: 1, c: 1, text: input.draft } } }
    : {}),
  ts: '2026-11-03T10:00:00.000Z',
  participant: {
    type: input.type ?? 'user',
    id: input.id ?? DANA,
    displayName: input.name ?? 'Dana Rivera',
    color: '#2563eb',
    ...(input.actingFor ? { actingForUserId: input.actingFor } : {}),
  },
})

// ── Expiry, self-exclusion, leave ───────────────────────────────────────────

test('a peer expires after the contract window and a leave removes one at once', () => {
  let clock = 1_000
  const store = createPresenceStore({ selfClientId: 'me', now: () => clock })
  store.receive(event({ clientId: 'a' }))
  clock += 5_000
  store.receive(event({ clientId: 'b', id: SAM, name: 'Sam' }))
  assert.deepEqual(store.list().map((peer) => peer.event.clientId), ['b', 'a'], 'newest first')

  clock += PEER_EXPIRY_MS - 4_000
  assert.equal(store.expire(), true, 'the older one aged out')
  assert.deepEqual(store.list().map((peer) => peer.event.clientId), ['b'])

  assert.equal(store.leave('b', `user:${SAM}`), true)
  assert.deepEqual(store.list(), [], 'a leave does not wait out the window')
  assert.equal(store.leave('b', `user:${SAM}`), false, 'and a second one changes nothing')
})

test('nobody can replace or remove somebody else\'s client by sending its id', () => {
  const store = createPresenceStore({ selfClientId: 'me' })
  store.receive(event({ clientId: 'a' }))
  assert.equal(store.leave('a', `user:${SAM}`), false, 'Sam cannot take Dana off the page')
  store.receive(event({ clientId: 'a', id: SAM, name: 'Sam' }))
  assert.deepEqual(
    store.list().map((peer) => [peer.event.clientId, peer.event.participant.id]).sort(),
    [['a', DANA], ['a', SAM]].sort(),
    'a frame under her client id is Sam, beside her, never in her place',
  )
  assert.equal(store.leave('a', null), true, 'an old replica\'s leave names nobody and removes the client')
  assert.deepEqual(store.list(), [])
})

test('this pane never draws its own client as a peer', () => {
  const store = createPresenceStore({ selfClientId: 'me' })
  assert.equal(store.receive(event({ clientId: 'me' })), false)
  assert.deepEqual(store.list(), [])
})

test('a peer refreshing its frame keeps it alive rather than duplicating it', () => {
  let clock = 0
  const store = createPresenceStore({ selfClientId: 'me', now: () => clock })
  store.receive(event({ clientId: 'a' }))
  clock += PEER_EXPIRY_MS - 1
  store.receive(event({ clientId: 'a', heading: 'Pricing' }))
  clock += 2
  store.expire()
  assert.equal(store.list().length, 1)
  assert.equal(store.list()[0]?.event.location.anchor?.kind, 'section')
})

test('clearing on a reopened lane says whether anything was shown', () => {
  const store = createPresenceStore({ selfClientId: 'me' })
  assert.equal(store.clear(), false)
  store.receive(event({ clientId: 'a' }))
  assert.equal(store.clear(), true)
  assert.deepEqual(store.list(), [])
})

// ── Collapse by participant key ─────────────────────────────────────────────

test('two tabs of one person are one tile showing the newest location, listing both', () => {
  let clock = 0
  const store = createPresenceStore({ selfClientId: 'me', now: () => clock })
  store.receive(event({ clientId: 'tab-1', heading: 'Pricing' }))
  clock += 1_000
  store.receive(event({ clientId: 'tab-2', heading: 'Forecast', mode: 'editing' }))
  const [dana, ...rest] = collapse(store.list(), null)
  assert.deepEqual(rest, [])
  assert.ok(dana)
  assert.equal(dana.key, `user:${DANA}`)
  assert.equal(dana.location.mode, 'editing')
  assert.equal(dana.location.anchor?.kind === 'section' && dana.location.anchor.headingText, 'Forecast')
  assert.deepEqual(dana.clients.map((client) => client.clientId), ['tab-2', 'tab-1'])
  assert.equal(dana.idle, false)
})

test('the viewer is dropped by participant key, so their second tab is nobody', () => {
  const store = createPresenceStore({ selfClientId: 'me' })
  store.receive(event({ clientId: 'my-other-tab' }))
  store.receive(event({ clientId: 'sam', id: SAM, name: 'Sam' }))
  const shown = collapse(store.list(), `user:${DANA}`)
  assert.deepEqual(shown.map((participant) => participant.key), [`user:${SAM}`])
})

test('an agent collapses by agent id across runs and carries whom it acts for', () => {
  const store = createPresenceStore({ selfClientId: 'me' })
  store.receive(event({ clientId: 'run-1', id: AGENT, type: 'agent', name: 'Forecast Assistant', mode: 'reading', actingFor: DANA }))
  store.receive(event({ clientId: 'run-2', id: AGENT, type: 'agent', name: 'Forecast Assistant', mode: 'writing', heading: 'Forecast', actingFor: DANA }))
  const [agent] = collapse(store.list(), null)
  assert.ok(agent)
  assert.equal(agent.key, `agent:${AGENT}`)
  assert.equal(agent.isAgent, true)
  assert.equal(agent.actingForUserId, DANA)
  assert.equal(agent.clients.length, 2)
})

test('an idle frame marks the tile idle; any later frame clears it', () => {
  let clock = 0
  const store = createPresenceStore({ selfClientId: 'me', now: () => clock })
  store.receive(event({ clientId: 'a', mode: 'idle' }))
  assert.equal(collapse(store.list(), null)[0]?.idle, true)
  clock += 10
  store.receive(event({ clientId: 'a', mode: 'viewing' }))
  assert.equal(collapse(store.list(), null)[0]?.idle, false)
})

// ── The lane's two spellings ────────────────────────────────────────────────

test('an old replica\'s sheet.presence reads as a cells location with its draft', () => {
  const old: DocumentSseEvent = {
    event: 'sheet.presence',
    data: {
      clientId: 'old-pane',
      sheet: 0,
      selection: { r0: 4, c0: 2, r1: 4, c1: 2 },
      cursor: { r: 4, c: 2 },
      draft: { r: 4, c: 2, text: '1250' },
      ts: '2026-11-03T10:00:00.000Z',
      pageId: PAGE,
      actor: { type: 'user', id: DANA, displayName: 'Dana Rivera', color: '#2563eb' },
      sheetName: 'Sheet1',
    },
  }
  const signal = adaptLaneEvent(old)
  assert.equal(signal?.kind, 'presence')
  if (signal?.kind !== 'presence') return
  assert.equal(signal.event.location.resourceId, PAGE)
  assert.equal(signal.event.location.mode, 'editing')
  assert.deepEqual(signal.event.location.anchor, {
    kind: 'cells', sheet: 0, sheetName: 'Sheet1', selection: { r0: 4, c0: 2, r1: 4, c1: 2 }, cursor: { r: 4, c: 2 },
  })
  assert.deepEqual(signal.event.detail, { surface: 'spreadsheet', draft: { r: 4, c: 2, text: '1250' } })
  assert.equal(signal.event.participant.displayName, 'Dana Rivera')

  assert.deepEqual(
    adaptLaneEvent({ event: 'sheet.presence.leave', data: { pageId: PAGE, clientId: 'old-pane' } }),
    { kind: 'leave', clientId: 'old-pane', participantKey: null },
  )
  assert.deepEqual(
    adaptLaneEvent({ event: 'sheet.presence.request', data: { pageId: PAGE } }),
    { kind: 'request', fromClientId: null },
  )
})

test('the new spelling names who asked, and ops are not presence', () => {
  assert.deepEqual(
    adaptLaneEvent({ event: 'collab.presence.request', data: { resourceId: PAGE, fromClientId: 'joiner' } }),
    { kind: 'request', fromClientId: 'joiner' },
  )
  assert.deepEqual(
    adaptLaneEvent({
      event: 'collab.presence.leave', data: { resourceId: PAGE, clientId: 'gone', participantKey: `user:${DANA}` },
    }),
    { kind: 'leave', clientId: 'gone', participantKey: `user:${DANA}` },
  )
  assert.equal(adaptLaneEvent({ event: 'sheet.closed', data: { pageId: PAGE, reason: 'archived' } }), null)
})

// ── The sender's throttle ───────────────────────────────────────────────────

test('the throttle sends the first frame at once and then the latest per window', () => {
  let clock = 10_000
  let pending: (() => void) | null = null
  const sent: string[] = []
  const throttle = createFrameThrottle({
    intervalMs: 100,
    now: () => clock,
    schedule: (fn) => { pending = fn; return () => { pending = null } },
    send: (frame) => { sent.push(frame.detail?.draft?.text ?? '-') },
  })
  const frame = (text: string) => event({ clientId: 'me', draft: text })

  throttle.push(frame('1'))
  assert.deepEqual(sent, ['1'], 'the first frame does not wait')

  // A burst inside one window: three keystrokes, one frame, and it is the last
  // one — a peer's ghost has to track the typing, not lag a window behind it.
  throttle.push(frame('12'))
  throttle.push(frame('123'))
  throttle.push(frame('1234'))
  assert.deepEqual(sent, ['1'])
  clock += 100
  pending?.()
  assert.deepEqual(sent, ['1', '1234'])

  clock += 500
  throttle.push(frame('done'))
  assert.deepEqual(sent, ['1', '1234', 'done'])
})

test('a heartbeat jumps the throttle instead of queueing behind it', () => {
  let clock = 0
  const sent: string[] = []
  const throttle = createFrameThrottle({
    intervalMs: 100,
    now: () => clock,
    schedule: () => () => undefined,
    send: (frame) => { sent.push(frame.clientId) },
  })
  throttle.push(event({ clientId: 'first' }))
  throttle.push(event({ clientId: 'dropped' }))
  throttle.sendNow(event({ clientId: 'beat' }))
  assert.deepEqual(sent, ['first', 'beat'])
})

test('a draft longer than the contract carries is clipped, not refused', () => {
  assert.equal(clipDraft('short'), 'short')
  assert.equal(clipDraft('x'.repeat(300)).length, 256)
})
