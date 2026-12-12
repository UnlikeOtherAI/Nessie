import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createIdleTracker,
  headingAnchorText,
  headingIndexAtLine,
  headingIndexFor,
  sectionAnchorAt,
  sectionBounds,
  type HeadingInfo,
} from '../src/lib/collaboration-presence/document-anchor'

// The heading walk a document's own anchor and its gutter bars are built on,
// over a measured heading list rather than a DOM: which heading leads the
// viewport, how a duplicate heading is told apart by ordinal, where a section
// ends, and when a still tab counts as idle.

const heading = (text: string, level: number, top: number): HeadingInfo =>
  ({ text, level, top, bottom: top + 24 })

const BODY: HeadingInfo[] = [
  heading('Q3 budget', 1, 0),
  heading('Pricing', 2, 200),
  heading('Notes', 3, 300),
  heading('Forecast', 2, 500),
  heading('Notes', 3, 600),
  heading('Appendix', 1, 900),
]

test('the heading leading the viewport is the last one above the line', () => {
  assert.equal(headingIndexAtLine(BODY, -10), -1, 'above the first heading is the whole document')
  assert.equal(headingIndexAtLine(BODY, 0), 0)
  assert.equal(headingIndexAtLine(BODY, 250), 1)
  assert.equal(headingIndexAtLine(BODY, 599), 3)
  assert.equal(headingIndexAtLine(BODY, 5_000), 5)
})

test('a duplicate heading is named by its ordinal, and found again by it', () => {
  assert.deepEqual(sectionAnchorAt(BODY, 2), { kind: 'section', headingText: 'Notes', ordinal: 0 })
  assert.deepEqual(sectionAnchorAt(BODY, 4), { kind: 'section', headingText: 'Notes', ordinal: 1 })
  assert.equal(sectionAnchorAt(BODY, -1), null)
  assert.equal(headingIndexFor(BODY, { kind: 'section', headingText: 'Notes', ordinal: 1 }), 4)
  assert.equal(headingIndexFor(BODY, { kind: 'section', headingText: 'Notes', ordinal: 2 }), -1, 'a newer save\'s heading is not here')
  assert.equal(headingIndexFor(BODY, { kind: 'section', headingText: 'Missing', ordinal: 0 }), -1)
})

test('a section runs to the next heading of the same or a higher level, or the body end', () => {
  assert.deepEqual(sectionBounds(BODY, 1, 1_200), { top: 200, bottom: 500 }, 'Pricing ends at Forecast, not at its own Notes')
  assert.deepEqual(sectionBounds(BODY, 2, 1_200), { top: 300, bottom: 500 }, 'Notes ends at the next h2')
  assert.deepEqual(sectionBounds(BODY, 3, 1_200), { top: 500, bottom: 900 })
  assert.deepEqual(sectionBounds(BODY, 5, 1_200), { top: 900, bottom: 1_200 }, 'the last section runs to the end')
  assert.equal(sectionBounds(BODY, 9, 1_200), null)
})

test('heading text is normalised and bounded the way the wire carries it', () => {
  assert.equal(headingAnchorText('  Pricing\n  and  terms '), 'Pricing and terms')
  assert.equal(headingAnchorText('x'.repeat(200)).length, 120)
  assert.equal(sectionAnchorAt([{ text: '' }], 0), null, 'an empty heading anchors nothing')
})

test('a still tab is idle after the window and any input brings it back', () => {
  let clock = 0
  const tracker = createIdleTracker({ idleAfterMs: 60_000, now: () => clock })
  assert.equal(tracker.isIdle(), false)
  clock = 59_999
  assert.equal(tracker.isIdle(), false)
  assert.equal(tracker.remainingMs(), 1)
  clock = 60_000
  assert.equal(tracker.isIdle(), true)
  tracker.activity()
  assert.equal(tracker.isIdle(), false)
  assert.equal(tracker.remainingMs(), 60_000)
  clock = 120_001
  assert.equal(tracker.isIdle(), true)
})
