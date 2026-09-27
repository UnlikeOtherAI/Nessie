import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { routeBackLabelKey } from '../src/navigation/route-back-labels'

test('every literal route-parent label has translation; dynamic owner labels stay untouched', () => {
  const source = readFileSync(new URL('../src/navigation/surface-parents.ts', import.meta.url), 'utf8')
  const surfaceParentLabels = [...source.matchAll(/label: '([^']+)'/g)].map((match) => match[1])
  assert.ok(surfaceParentLabels.length > 0)
  for (const label of surfaceParentLabels) {
    assert.ok(routeBackLabelKey(label), `missing route-parent translation for ${label}`)
  }
  assert.equal(routeBackLabelKey('Back from my draft'), null)
})
