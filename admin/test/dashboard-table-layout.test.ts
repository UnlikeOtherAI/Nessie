import assert from 'node:assert/strict'
import test from 'node:test'
import { tableColumnLayout } from '../src/components/features/dashboards/widget-table-layout'

const issue = { label: 'Issue', texts: ['NESSIE-SERVER-1S', 'NESSIE-ADMIN-6'] }
const error = { label: 'Error', texts: ['POST /api/local-inference/daemon/personal-challenge: HTTP 429'] }
const events = { label: 'Events', texts: ['4,964', '22'], display: 'bar' as const }
const seen = { label: 'Last seen', texts: ['10 Nov, 09:05'] }

test('short columns keep their width and the prose column takes what is left', () => {
  const layout = tableColumnLayout([issue, error, events, seen])
  assert.match(layout.widths[0] ?? '', /^\d+px$/)
  assert.equal(layout.widths[1], undefined)
  assert.match(layout.widths[2] ?? '', /^\d+px$/)
  assert.match(layout.widths[3] ?? '', /^\d+px$/)
  // An identifier in capitals needs more room than its character count suggests.
  assert.ok(Number.parseInt(layout.widths[0] ?? '0', 10) >= 16 * 8)
})

test('a table of short columns shares its card in proportion', () => {
  const layout = tableColumnLayout([issue, { label: 'Status', texts: ['regressed'], display: 'badge' }, seen])
  const shares = layout.widths.map((width) => Number.parseFloat(width ?? '0'))
  assert.ok(layout.widths.every((width) => width?.endsWith('%')))
  assert.ok(Math.abs(shares.reduce((sum, share) => sum + share, 0) - 100) < 0.1)
})

test('the floor counts a prose column at its minimum, so a narrow card scrolls instead of crushing it', () => {
  const withProse = tableColumnLayout([issue, error, seen])
  const short = tableColumnLayout([issue, seen])
  assert.equal(withProse.floor, short.floor + 150)
})

test('a bar cell, a chip and the last column are given the room their furniture needs', () => {
  const plain = tableColumnLayout([{ label: 'Events', texts: ['4,964'] }, seen])
  const bar = tableColumnLayout([events, seen])
  assert.equal(bar.floor - plain.floor, 72)
  // Only the last column makes room for the expand control: two columns pay for it once.
  assert.equal(
    tableColumnLayout([issue, seen]).floor,
    tableColumnLayout([issue]).floor + tableColumnLayout([seen]).floor - 28,
  )
})
