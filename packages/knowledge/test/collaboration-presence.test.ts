import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  COLLAB_PRESENCE_LIMITS,
  type CollabParticipant,
  type CollabPresenceEvent,
  type CollabPresenceFrame,
} from '@nessie/schemas'

import {
  collabSurfaceForPage,
  createPresenceBudget,
  publishCollabPresence,
  publishCollabPresenceLeave,
  requestCollabPresence,
  type KnowledgePresenceDeps,
} from '../src/collaboration/presence.js'
import { collectCollabPresence, type DocumentLaneSignal } from '../src/collaboration/presence-collector.js'
import { SpreadsheetServiceError } from '../src/spreadsheet/errors.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const PAGE = '11111111-1111-4111-8111-111111111111'
const OTHER_PAGE = '55555555-5555-4555-8555-555555555555'
const USER = '22222222-2222-4222-8222-222222222222'
const OTHER_USER = '66666666-6666-4666-8666-666666666666'

const participant: CollabParticipant = { type: 'user', id: USER, displayName: 'Dana Rivera', color: '#2563eb' }

type Published = { event: string; pageId: string; organizationId: string; data: unknown }

/** A recorder for the lane, and a head whose second sheet is called "Budget". */
const recorder = (): KnowledgePresenceDeps & { published: Published[]; headReads: number } => {
  const state = { published: [] as Published[], headReads: 0 }
  const prisma = {
    spreadsheetHead: {
      findFirst: async () => {
        state.headReads += 1
        return { pageId: PAGE, sheetNames: ['Sheet1', 'Budget'] }
      },
    },
  } as unknown as PrismaClient
  return {
    prisma,
    publish: async (event, input) => { state.published.push({ event, ...input }) },
    get published() { return state.published },
    get headReads() { return state.headReads },
  }
}

const documentFrame = (overrides: Partial<CollabPresenceFrame['location']> = {}): CollabPresenceFrame => ({
  clientId: 'tab-1',
  reason: 'move',
  location: { surface: 'document', resourceId: PAGE, mode: 'viewing', anchor: null, ...overrides },
  ts: '2026-11-03T10:00:00.000Z',
})

const cellsFrame = (draft: string | null, mode: CollabPresenceFrame['location']['mode'] = 'viewing'): CollabPresenceFrame => ({
  clientId: 'tab-2',
  reason: 'move',
  location: {
    surface: 'spreadsheet',
    resourceId: PAGE,
    mode,
    anchor: {
      kind: 'cells', sheet: 1, sheetName: 'forged',
      selection: { r0: 2, c0: 2, r1: 2, c1: 2 }, cursor: { r: 2, c: 2 },
    },
  },
  detail: { surface: 'spreadsheet', draft: draft === null ? null : { r: 2, c: 2, text: draft } },
  ts: '2026-11-03T10:00:00.000Z',
})

const publish = (
  deps: KnowledgePresenceDeps,
  frame: unknown,
  options: { canWrite?: boolean; surface?: 'document' | 'spreadsheet'; budget?: ReturnType<typeof createPresenceBudget> } = {},
) => publishCollabPresence(deps, {
  organizationId: ORG,
  resourceId: PAGE,
  surface: options.surface ?? 'document',
  frame,
  participant,
  canWrite: options.canWrite ?? false,
  ...(options.budget ? { budget: options.budget } : {}),
})

const refusal = async (promise: Promise<unknown>, pattern: RegExp): Promise<void> => {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof SpreadsheetServiceError)
    assert.equal(error.statusCode, 400)
    assert.match(error.message, pattern)
    return true
  })
}

describe('the collaboration presence door', () => {
  it('stamps the participant and publishes collab.presence on the page lane', async () => {
    const deps = recorder()
    const outcome = await publish(deps, documentFrame({ anchor: { kind: 'section', headingText: 'Pricing', ordinal: 0 } }))
    assert.equal(outcome.published, true)
    assert.equal(deps.published.length, 1)
    const [sent] = deps.published
    assert.equal(sent?.event, 'collab.presence')
    assert.equal(sent?.pageId, PAGE)
    assert.deepEqual((sent?.data as CollabPresenceEvent).participant, participant)
    assert.equal(deps.headReads, 0, 'a document frame reads no spreadsheet head')
  })

  it('refuses an unreadable frame', async () => {
    await refusal(publish(recorder(), { clientId: 'tab-1' }), /could not be read/)
  })

  it('refuses a frame that names another page or another surface', async () => {
    const deps = recorder()
    await refusal(publish(deps, documentFrame({ resourceId: OTHER_PAGE })), /only describe the page/)
    await refusal(publish(deps, documentFrame(), { surface: 'spreadsheet' }), /only describe the page/)
    assert.equal(deps.published.length, 0)
  })

  it('lets a reader say viewing and idle, never editing or writing', async () => {
    const deps = recorder()
    for (const mode of ['viewing', 'reading', 'idle'] as const) {
      assert.equal((await publish(deps, documentFrame({ mode }))).published, true, mode)
    }
    for (const mode of ['editing', 'writing'] as const) {
      await refusal(publish(deps, documentFrame({ mode })), /Only somebody who can edit/)
      assert.equal((await publish(deps, documentFrame({ mode }), { canWrite: true })).published, true)
    }
  })

  it('refuses a detail on a document and a cells anchor on a document', async () => {
    const deps = recorder()
    await refusal(publish(deps, { ...documentFrame(), detail: { surface: 'spreadsheet', draft: null } }), /carries no detail/)
    const cells = cellsFrame(null).location.anchor
    await refusal(publish(deps, documentFrame({ anchor: cells })), /section or the whole document/)
  })

  it('refuses a reader showing a spreadsheet draft and a section anchor on a spreadsheet', async () => {
    const deps = recorder()
    await refusal(publish(deps, cellsFrame('4'), { surface: 'spreadsheet' }), /draft may only be shown/)
    const sectioned = { ...cellsFrame(null), location: { ...cellsFrame(null).location, anchor: { kind: 'section', headingText: 'A', ordinal: 0 } } }
    await refusal(publish(deps, sectioned, { surface: 'spreadsheet' }), /range of cells/)
    assert.equal((await publish(deps, cellsFrame(null), { surface: 'spreadsheet' })).published, true)
  })

  it('stamps the sheet name from the head, overwriting the sender', async () => {
    const deps = recorder()
    const outcome = await publish(deps, cellsFrame('4', 'editing'), { surface: 'spreadsheet', canWrite: true })
    const anchor = outcome.event?.location.anchor
    assert.equal(anchor?.kind, 'cells')
    assert.equal(anchor?.kind === 'cells' ? anchor.sheetName : null, 'Budget')
    assert.equal(deps.headReads, 1)
  })

  it('drops an over-budget frame instead of refusing it, per participant and client', async () => {
    let clock = 1_000
    const budget = createPresenceBudget({ now: () => clock })
    const deps = recorder()
    for (let i = 0; i < COLLAB_PRESENCE_LIMITS.maxFramesPerSecond; i++) {
      assert.equal((await publish(deps, documentFrame(), { budget })).published, true)
    }
    const dropped = await publish(deps, documentFrame(), { budget })
    assert.deepEqual(dropped, { published: false, event: null })
    // Another client of the same person has its own bucket.
    assert.equal((await publish(deps, { ...documentFrame(), clientId: 'tab-9' }, { budget })).published, true)
    clock += 1_000
    assert.equal((await publish(deps, documentFrame(), { budget })).published, true)
  })

  it('publishes leave and request with the resource and the asking client', async () => {
    const deps = recorder()
    await publishCollabPresenceLeave(deps, {
      organizationId: ORG, resourceId: PAGE, clientId: 'tab-1', participantKey: `user:${USER}`,
    })
    await requestCollabPresence(deps, { organizationId: ORG, resourceId: PAGE, fromClientId: 'tab-2' })
    assert.deepEqual(deps.published.map(({ event, data }) => ({ event, data })), [
      { event: 'collab.presence.leave', data: { resourceId: PAGE, clientId: 'tab-1', participantKey: `user:${USER}` } },
      { event: 'collab.presence.request', data: { resourceId: PAGE, fromClientId: 'tab-2' } },
    ])
  })

  it('maps pages to surfaces: a markdown file node is a document, any other file has none', () => {
    const page = (kind: 'document' | 'folder' | 'spreadsheet' | 'file', title = 'Q3 budget', hash: string | null = null) =>
      ({ kind, title, latestVersion: { sourceContentHash: hash } })
    assert.equal(collabSurfaceForPage(page('document')), 'document')
    assert.equal(collabSurfaceForPage(page('folder')), 'document')
    assert.equal(collabSurfaceForPage(page('spreadsheet')), 'spreadsheet')
    assert.equal(collabSurfaceForPage(page('file', 'Q3 budget.md')), 'document')
    assert.equal(collabSurfaceForPage(page('file', 'Prototype.HTML')), 'document')
    assert.equal(collabSurfaceForPage(page('file', 'renamed', 'abc123')), 'document')
    assert.equal(collabSurfaceForPage(page('file', 'scan.pdf')), null)
    assert.equal(collabSurfaceForPage({ kind: 'file', title: 'photo.png', latestVersion: null }), null)
  })
})

const presenceEvent = (clientId: string, ts: string, resourceId = PAGE): DocumentLaneSignal => ({
  event: 'collab.presence',
  data: {
    clientId,
    reason: 'reannounce',
    location: { surface: 'document', resourceId, mode: 'viewing', anchor: null },
    ts,
    participant,
  },
})

/** A lane the test drives: whatever `answer` emits once the request is published. */
const lane = (answer: (emit: (signal: DocumentLaneSignal) => void) => void) => {
  let handler: ((signal: DocumentLaneSignal) => void) | null = null
  const order: string[] = []
  return {
    order,
    subscribe: (onEvent: (signal: DocumentLaneSignal) => void) => {
      order.push('subscribe')
      handler = onEvent
      return () => { order.push('unsubscribe'); handler = null }
    },
    publishRequest: async () => {
      order.push('request')
      answer((signal) => handler?.(signal))
    },
    emitLate: (signal: DocumentLaneSignal) => handler?.(signal),
  }
}

describe('the presence collector', () => {
  const collect = (driver: ReturnType<typeof lane>, requestFrom = 'run:me') =>
    collectCollabPresence({
      resourceId: PAGE,
      requestFrom,
      windowMs: 700,
      subscribe: driver.subscribe,
      publishRequest: driver.publishRequest,
      now: () => new Date('2026-11-03T10:00:01.000Z'),
      sleep: async () => undefined,
    })

  it('subscribes before it asks, and unsubscribes after the window', async () => {
    const driver = lane(() => undefined)
    await collect(driver)
    assert.deepEqual(driver.order, ['subscribe', 'request', 'unsubscribe'])
  })

  it('keeps the latest frame per client, most recent first, and skips other pages and itself', async () => {
    const driver = lane((emit) => {
      emit(presenceEvent('tab-a', '2026-11-03T10:00:00.100Z'))
      emit(presenceEvent('tab-b', '2026-11-03T10:00:00.300Z'))
      emit(presenceEvent('tab-a', '2026-11-03T10:00:00.500Z'))
      emit(presenceEvent('tab-c', '2026-11-03T10:00:00.900Z', OTHER_PAGE))
      emit(presenceEvent('run:me', '2026-11-03T10:00:00.950Z'))
      emit({ event: 'collab.presence', data: { nonsense: true } })
    })
    const snapshot = await collect(driver)
    assert.equal(snapshot.resourceId, PAGE)
    assert.equal(snapshot.windowMs, 700)
    assert.equal(snapshot.collectedAt, '2026-11-03T10:00:01.000Z')
    assert.deepEqual(snapshot.participants.map((event) => [event.clientId, event.ts]), [
      ['tab-a', '2026-11-03T10:00:00.500Z'],
      ['tab-b', '2026-11-03T10:00:00.300Z'],
    ])
  })

  it('removes a client that leaves inside the window', async () => {
    const driver = lane((emit) => {
      emit(presenceEvent('tab-a', '2026-11-03T10:00:00.100Z'))
      emit({ event: 'collab.presence.leave', data: { resourceId: PAGE, clientId: 'tab-a', participantKey: `user:${USER}` } })
    })
    assert.deepEqual((await collect(driver)).participants, [])
  })

  it('never lets somebody else replace or remove a client under its id', async () => {
    const intruder: CollabParticipant = { type: 'user', id: OTHER_USER, displayName: 'Mira Patel', color: '#16a34a' }
    const driver = lane((emit) => {
      emit(presenceEvent('tab-a', '2026-11-03T10:00:00.100Z'))
      emit({ event: 'collab.presence.leave', data: { resourceId: PAGE, clientId: 'tab-a', participantKey: `user:${OTHER_USER}` } })
      const forged = presenceEvent('tab-a', '2026-11-03T10:00:00.200Z')
      emit({ ...forged, data: { ...(forged.data as object), participant: intruder } })
    })
    const who = (await collect(driver)).participants.map((event) => [event.clientId, event.participant.id])
    assert.deepEqual(who, [['tab-a', OTHER_USER], ['tab-a', USER]])
  })

  it('caps the answer at the snapshot limit', async () => {
    const driver = lane((emit) => {
      for (let i = 0; i < COLLAB_PRESENCE_LIMITS.maxParticipantsInSnapshot + 5; i++) {
        emit(presenceEvent(`tab-${i}`, '2026-11-03T10:00:00.100Z'))
      }
    })
    assert.equal((await collect(driver)).participants.length, COLLAB_PRESENCE_LIMITS.maxParticipantsInSnapshot)
  })

  it('answers empty when nobody answers, and ignores what arrives after the window', async () => {
    const driver = lane(() => undefined)
    const snapshot = await collect(driver)
    driver.emitLate(presenceEvent('tab-late', '2026-11-03T10:00:02.000Z'))
    assert.deepEqual(snapshot.participants, [])
  })

  it('adapts an old replica sheet.presence frame for one release', async () => {
    const driver = lane((emit) => emit({
      event: 'sheet.presence',
      data: {
        clientId: 'old-tab', pageId: PAGE, sheet: 0, sheetName: 'Sheet1',
        selection: { r0: 1, c0: 1, r1: 1, c1: 1 }, cursor: null, draft: null,
        ts: '2026-11-03T10:00:00.100Z',
        actor: { type: 'user', id: USER, displayName: 'Dana Rivera', color: '#2563eb' },
      },
    }))
    const [only] = (await collect(driver)).participants
    assert.equal(only?.clientId, 'old-tab')
    assert.equal(only?.location.surface, 'spreadsheet')
  })
})
