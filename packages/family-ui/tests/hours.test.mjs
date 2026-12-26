import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { hoursShown, placeHours } from '../src/hours.ts'

const cases = JSON.parse(readFileSync(new URL('./hours.json', import.meta.url), 'utf8'))

for (const { earlier = 0, name, now, places, shown, spans, whole = shown } of cases) {
  test(`hours: ${name}`, () => {
    const given = spans.map(([key, start, end]) => ({ end, key, start }))
    assert.deepEqual(placeHours(given).map((place) => [place.span.key, place.start, place.end, place.lane, place.lanes]), places)
    assert.deepEqual(hoursShown(given, now), { earlier, from: shown[0], to: shown[1] })
    assert.deepEqual(hoursShown(given, now, true), { earlier: 0, from: whole[0], to: whole[1] })
  })
}
