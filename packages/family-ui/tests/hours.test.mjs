import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { hoursShown, placeHours } from '../src/hours.ts'

const cases = JSON.parse(readFileSync(new URL('./hours.json', import.meta.url), 'utf8'))

for (const { name, now, places, shown, spans } of cases) {
  test(`hours: ${name}`, () => {
    const given = spans.map(([key, start, end]) => ({ end, key, start }))
    assert.deepEqual(placeHours(given).map((place) => [place.span.key, place.start, place.end, place.lane, place.lanes]), places)
    const { from, to } = hoursShown(given, now)
    assert.deepEqual([from, to], shown)
  })
}
