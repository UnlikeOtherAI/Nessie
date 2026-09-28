import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CUSTOMER_CONTEXT_WIDTH,
  inboxColumnWidths,
  MIN_READER_WIDTH,
  QUEUE_AND_READER_MIN,
  QUEUE_WIDTH,
  storedColumnWidth,
  THREE_COLUMN_MIN,
} from '../src/components/features/comms/inbox-columns.js'

test('the columns appear at the same allocations as before they could be resized', () => {
  // 260 + 448, and 260 + 448 + 300: the thresholds the fixed widths had.
  assert.equal(QUEUE_AND_READER_MIN, 708)
  assert.equal(THREE_COLUMN_MIN, 1008)
})

test('a first visit gets a queue wider than the old fixed 260px', () => {
  assert.equal(storedColumnWidth(null, QUEUE_WIDTH.fallback), 340)
  assert.equal(inboxColumnWidths({ available: 1000, queue: QUEUE_WIDTH.fallback, context: null }).queue, 340)
  // A stored width is used; anything that is not a positive number is not.
  assert.equal(storedColumnWidth(420, QUEUE_WIDTH.fallback), 420)
  for (const junk of ['420', -5, 0, Number.NaN, {}]) assert.equal(storedColumnWidth(junk, 340), 340)
})

test('a wide chosen queue narrows to keep the reader readable, never below its own minimum', () => {
  // An iPad in landscape leaves the page about 820px beside the Clients menu.
  const ipad = inboxColumnWidths({ available: 820, queue: 560, context: null })
  assert.equal(ipad.queueMax, 820 - MIN_READER_WIDTH)
  assert.equal(ipad.queue, 372)
  const cramped = inboxColumnWidths({ available: QUEUE_AND_READER_MIN, queue: 500, context: null })
  assert.equal(cramped.queue, QUEUE_WIDTH.min)
  const wide = inboxColumnWidths({ available: 2000, queue: 900, context: null })
  assert.equal(wide.queue, QUEUE_WIDTH.max)
})

test('the customer context shares the space with the queue and never takes the reader\'s', () => {
  const widths = inboxColumnWidths({ available: 1200, queue: 500, context: 480 })
  assert.equal(widths.contextMax, CUSTOMER_CONTEXT_WIDTH.max)
  assert.equal(widths.context, 480)
  assert.equal(widths.queue, 1200 - MIN_READER_WIDTH - 480)
  assert.ok(1200 - widths.queue - (widths.context ?? 0) >= MIN_READER_WIDTH)
  // Context first, leaving room for a minimum queue and the reader.
  const narrower = inboxColumnWidths({ available: 1100, queue: 500, context: 480 })
  assert.equal(narrower.contextMax, 1100 - MIN_READER_WIDTH - QUEUE_WIDTH.min)
  assert.equal(narrower.context, narrower.contextMax)
  assert.equal(narrower.queue, QUEUE_WIDTH.min)
  const tight = inboxColumnWidths({ available: THREE_COLUMN_MIN, queue: 400, context: 480 })
  assert.equal(tight.context, CUSTOMER_CONTEXT_WIDTH.min)
  assert.equal(tight.queue, QUEUE_WIDTH.min)
})
