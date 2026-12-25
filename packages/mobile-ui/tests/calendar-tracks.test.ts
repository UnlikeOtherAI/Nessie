import assert from 'node:assert/strict'
import test from 'node:test'
import { calendarTracks } from '../src/lists/calendarTracks'

test('calendar tracks separate overlaps and reuse a track at a touching endpoint', () => {
  const block = (label: string, start: number, end: number) => ({ label, span: { start, end } })
  const tracks = calendarTracks([
    block('Later', 0.5, 1),
    block('Overlap', 0.25, 0.75),
    block('First', -0.125, 0.5),
    block('Outside', 1, 1.2),
    block('Invalid', Number.NaN, 0.5),
    block('Empty', 0.5, 0.5),
  ])
  assert.deepEqual(tracks.map((track) => track.map(({ label }) => label)), [['First', 'Later'], ['Overlap']])
  assert.equal(tracks[0]?.[0]?.span.start, -0.125)
})
