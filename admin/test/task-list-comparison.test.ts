import assert from 'node:assert/strict'
import test from 'node:test'
import { compareTicketRows, readShortlist } from '../src/components/features/channels/task-list-comparison.ts'

const rows = [
  { id: 'low', priority: 'low' as const, title: 'Fix badge' },
  { id: 'urgent', priority: 'urgent' as const, title: 'Fix login' },
  { id: 'also-urgent', priority: 'urgent' as const, title: 'Add export' },
]

test('comparison filters the whole set, preserves ties and restores original order', () => {
  assert.deepEqual(compareTicketRows(rows, ' FIX ', 'priority', [], false, 'en-GB'), [rows[1], rows[0]])
  assert.deepEqual(compareTicketRows(rows, '', 'priority', [], false, 'en-GB'), [rows[1], rows[2], rows[0]])
  assert.deepEqual(compareTicketRows(rows, '', 'title', [], false, 'en-GB'), [rows[2], rows[0], rows[1]])
  assert.deepEqual(compareTicketRows(rows, '', 'original', [], false, 'en-GB'), rows)
})

test('reload and reorder retain selected IDs; a now-hidden ticket cannot be submitted', () => {
  const stored = JSON.stringify(['urgent', 'low', 'missing', 'low'])
  const shortlist = readShortlist(stored, ['low', 'missing', 'urgent', 'also-urgent'])
  const visible = compareTicketRows([...rows].reverse(), '', 'original', shortlist, true, 'en-GB')
  assert.deepEqual(visible.map(task => task.id), ['urgent', 'low'])
  assert.deepEqual(readShortlist(stored, ['urgent', 'also-urgent']), ['urgent'])
  assert.deepEqual(readShortlist('{', ['low']), [])
})
