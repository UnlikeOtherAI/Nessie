import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  COLLAB_MODES,
  COLLAB_PRESENCE_LIMITS,
  CollabPresenceEventSchema,
  CollabPresenceFrameSchema,
  CollabPresenceLeaveSchema,
  CollabPresenceRequestSchema,
  CollabPresenceSnapshotSchema,
  DocumentSseEventSchema,
  collabLocationSentence,
  isWriteMode,
  participantKey,
  presenceColorFor,
  spreadsheetFrameToCollab,
  type CollabLocation,
  type CollabPresenceFrame,
  type SpreadsheetPresenceEvent,
} from '../index.js'
import { presenceColorFor as legacyPresenceColorFor } from '../spreadsheet.js'

const PAGE = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'
const RUN = '44444444-4444-4444-8444-444444444444'
const TS = '2026-11-03T10:00:00.000Z'

const frame = (overrides: Partial<CollabPresenceFrame> = {}): CollabPresenceFrame => ({
  clientId: 'tab-1',
  reason: 'join',
  location: { surface: 'document', resourceId: PAGE, mode: 'viewing', anchor: null },
  ts: TS,
  ...overrides,
})

const section = (headingText: string, ordinal = 0) => ({ kind: 'section' as const, headingText, ordinal })

describe('collaboration presence frame', () => {
  it('accepts a whole-document join and every mode', () => {
    for (const mode of COLLAB_MODES) {
      const parsed = CollabPresenceFrameSchema.safeParse(frame({
        location: { surface: 'document', resourceId: PAGE, mode, anchor: null },
      }))
      assert.equal(parsed.success, true, mode)
    }
  })

  it('accepts a section anchor up to the heading cap and refuses one char more', () => {
    const at = 'x'.repeat(COLLAB_PRESENCE_LIMITS.maxHeadingChars)
    const ok = frame({ location: { surface: 'document', resourceId: PAGE, mode: 'editing', anchor: section(at) } })
    assert.equal(CollabPresenceFrameSchema.safeParse(ok).success, true)
    const over = frame({ location: { surface: 'document', resourceId: PAGE, mode: 'editing', anchor: section(`${at}x`) } })
    assert.equal(CollabPresenceFrameSchema.safeParse(over).success, false)
    const empty = frame({ location: { surface: 'document', resourceId: PAGE, mode: 'editing', anchor: section('') } })
    assert.equal(CollabPresenceFrameSchema.safeParse(empty).success, false)
    const negative = frame({ location: { surface: 'document', resourceId: PAGE, mode: 'editing', anchor: section('A', -1) } })
    assert.equal(CollabPresenceFrameSchema.safeParse(negative).success, false)
  })

  it('bounds the client id', () => {
    assert.equal(CollabPresenceFrameSchema.safeParse(frame({ clientId: '' })).success, false)
    const max = 'c'.repeat(COLLAB_PRESENCE_LIMITS.maxClientIdChars)
    assert.equal(CollabPresenceFrameSchema.safeParse(frame({ clientId: max })).success, true)
    assert.equal(CollabPresenceFrameSchema.safeParse(frame({ clientId: `${max}c` })).success, false)
  })

  it('refuses an unknown surface, mode, reason or a non-uuid resource', () => {
    const base = frame()
    assert.equal(CollabPresenceFrameSchema.safeParse({ ...base, reason: 'typing' }).success, false)
    assert.equal(CollabPresenceFrameSchema.safeParse({
      ...base, location: { ...base.location, surface: 'board' },
    }).success, false)
    assert.equal(CollabPresenceFrameSchema.safeParse({
      ...base, location: { ...base.location, mode: 'lurking' },
    }).success, false)
    assert.equal(CollabPresenceFrameSchema.safeParse({
      ...base, location: { ...base.location, resourceId: 'page-1' },
    }).success, false)
  })

  it('accepts a cells anchor with a draft detail and bounds the draft', () => {
    const cells: CollabLocation = {
      surface: 'spreadsheet',
      resourceId: PAGE,
      mode: 'editing',
      anchor: { kind: 'cells', sheet: 0, selection: { r0: 2, c0: 2, r1: 2, c1: 2 }, cursor: { r: 2, c: 2 } },
    }
    const draft = (text: string) => frame({
      location: cells,
      detail: { surface: 'spreadsheet', draft: { r: 2, c: 2, text } },
    })
    assert.equal(CollabPresenceFrameSchema.safeParse(draft('x'.repeat(COLLAB_PRESENCE_LIMITS.maxDraftChars))).success, true)
    assert.equal(CollabPresenceFrameSchema.safeParse(draft('x'.repeat(COLLAB_PRESENCE_LIMITS.maxDraftChars + 1))).success, false)
    const reversed = frame({
      location: { ...cells, anchor: { kind: 'cells', sheet: 0, selection: { r0: 3, c0: 1, r1: 2, c1: 1 }, cursor: null } },
    })
    assert.equal(CollabPresenceFrameSchema.safeParse(reversed).success, false)
  })

  it('stamps a participant onto the event and refuses a bad colour', () => {
    const event = {
      ...frame(),
      participant: { type: 'user', id: USER, displayName: 'Dana Rivera', color: presenceColorFor(USER) },
    }
    assert.equal(CollabPresenceEventSchema.safeParse(event).success, true)
    assert.equal(CollabPresenceEventSchema.safeParse({
      ...event, participant: { ...event.participant, color: 'red' },
    }).success, false)
    assert.equal(CollabPresenceEventSchema.safeParse({
      ...event, participant: { ...event.participant, id: 'user-1' },
    }).success, false)
  })

  it('caps a snapshot at the participant limit', () => {
    const participant = { type: 'user' as const, id: USER, displayName: null, color: '#2563eb' }
    const one = { ...frame(), participant }
    const at = Array.from({ length: COLLAB_PRESENCE_LIMITS.maxParticipantsInSnapshot }, () => one)
    const snapshot = { resourceId: PAGE, collectedAt: TS, windowMs: 700, participants: at }
    assert.equal(CollabPresenceSnapshotSchema.safeParse(snapshot).success, true)
    assert.equal(CollabPresenceSnapshotSchema.safeParse({ ...snapshot, participants: [...at, one] }).success, false)
  })

  it('parses leave and request, and carries all three on the lane union', () => {
    assert.equal(CollabPresenceLeaveSchema.safeParse({ resourceId: PAGE, clientId: 'tab-1', participantKey: 'user:' + PAGE }).success, true)
    // Whose leave it is, stamped by the server: one without it is not honoured.
    assert.equal(CollabPresenceLeaveSchema.safeParse({ resourceId: PAGE, clientId: 'tab-1' }).success, false)
    assert.equal(CollabPresenceRequestSchema.safeParse({ resourceId: PAGE, fromClientId: 'tab-1' }).success, true)
    assert.equal(CollabPresenceRequestSchema.safeParse({ resourceId: PAGE }).success, false)
    const event = { ...frame(), participant: { type: 'user', id: USER, displayName: null, color: '#2563eb' } }
    for (const candidate of [
      { event: 'collab.presence', data: event },
      { event: 'collab.presence.leave', data: { resourceId: PAGE, clientId: 'tab-1', participantKey: 'user:' + PAGE } },
      { event: 'collab.presence.request', data: { resourceId: PAGE, fromClientId: 'tab-1' } },
    ]) {
      assert.equal(DocumentSseEventSchema.safeParse(candidate).success, true, candidate.event)
    }
  })
})

describe('collaboration presence helpers', () => {
  it('keys a participant by type and subject, collapsing tabs and runs', () => {
    assert.equal(participantKey({ type: 'user', id: USER }), `user:${USER}`)
    assert.equal(participantKey({ type: 'agent', id: AGENT }), `agent:${AGENT}`)
  })

  it('names the write modes', () => {
    assert.deepEqual(COLLAB_MODES.filter(isWriteMode), ['editing', 'writing'])
  })

  it('keeps the palette identical through the one-release re-export', () => {
    assert.equal(legacyPresenceColorFor(USER), presenceColorFor(USER))
  })

  it('adapts an old sheet.presence frame for a person and for an agent', () => {
    const old: SpreadsheetPresenceEvent = {
      clientId: 'tab-1',
      pageId: PAGE,
      sheet: 1,
      sheetName: 'Budget',
      selection: { r0: 2, c0: 2, r1: 4, c1: 3 },
      cursor: { r: 2, c: 2 },
      draft: null,
      ts: TS,
      actor: { type: 'user', id: USER, displayName: 'Dana', color: '#2563eb' },
    }
    const person = spreadsheetFrameToCollab(old)
    assert.equal(CollabPresenceEventSchema.safeParse(person).success, true)
    assert.equal(person.location.mode, 'viewing')
    assert.equal(person.location.resourceId, PAGE)
    assert.deepEqual(person.location.anchor, {
      kind: 'cells', sheet: 1, sheetName: 'Budget', selection: old.selection, cursor: old.cursor,
    })
    assert.equal(spreadsheetFrameToCollab({ ...old, draft: { r: 2, c: 2, text: '4' } }).location.mode, 'editing')

    const agent = spreadsheetFrameToCollab({
      ...old,
      draft: { r: 2, c: 2, text: '4' },
      actor: { type: 'agent', id: AGENT, agentId: AGENT, runId: RUN, displayName: 'Forecast', color: '#16a34a' },
    })
    assert.equal(CollabPresenceEventSchema.safeParse(agent).success, true)
    assert.equal(agent.location.mode, 'writing')
    assert.deepEqual(agent.participant, {
      type: 'agent', id: AGENT, runId: RUN, displayName: 'Forecast', color: '#16a34a',
    })
    assert.equal(spreadsheetFrameToCollab({ ...old, actor: agent.participant }).location.mode, 'reading')
  })

  it('renders every (mode, anchor) as one English phrase', () => {
    const cells = {
      kind: 'cells' as const, sheet: 0, sheetName: 'Sheet1',
      selection: { r0: 2, c0: 2, r1: 40, c1: 4 }, cursor: null,
    }
    for (const mode of COLLAB_MODES) {
      const at = (anchor: CollabLocation['anchor'], surface: CollabLocation['surface'] = 'document') =>
        collabLocationSentence({ location: { surface, resourceId: PAGE, mode, anchor } })
      assert.equal(at(null), mode)
      assert.equal(at(section('Pricing')), `${mode} “Pricing”`)
      assert.equal(at(section('Pricing', 1)), `${mode} “Pricing” (occurrence 2)`)
      assert.equal(at(cells, 'spreadsheet'), `${mode} Sheet1 B2:D40`)
      assert.equal(at({ ...cells, sheetName: undefined, sheet: 2, selection: { r0: 1, c0: 1, r1: 1, c1: 1 } }, 'spreadsheet'),
        `${mode} sheet 3 A1`)
    }
  })
})
