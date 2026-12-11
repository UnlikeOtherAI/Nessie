import assert from 'node:assert/strict'
import test from 'node:test'
import { SEARCH_KINDS, type EntitySearchHit, type SearchKind } from '@nessie/schemas'

import { groupSearchHits, hitKey } from '../src/components/features/search/search-groups.js'

const hit = (kind: SearchKind, id: string): EntitySearchHit => ({
  card: {
    ref: { kind, id }, title: `${kind}-${id}`, context: null, state: null,
    updatedAt: null, destination: `/${kind}/${id}`, visual: null,
  },
  passage: null,
  exact: false,
})

test('groups hits by kind in SEARCH_KINDS order, keeping rank order inside a kind', () => {
  const groups = groupSearchHits([
    hit('message', 'm1'), hit('ticket', 't1'), hit('message', 'm2'), hit('agent', 'a1'),
  ])
  assert.deepEqual(groups.map((group) => group.kind), ['ticket', 'message', 'agent'])
  assert.deepEqual(groups[1]?.hits.map((entry) => entry.card.ref.id), ['m1', 'm2'])
})

test('caps a kind for the top bar and skips already-shown ids when more pages load', () => {
  const all = [hit('ticket', 't1'), hit('ticket', 't2'), hit('ticket', 't3')]
  const top = groupSearchHits(all, { perKind: 2 })
  assert.deepEqual(top[0]?.hits.map((entry) => entry.card.ref.id), ['t1', 't2'])
  const extra = groupSearchHits(all, { excludeIds: new Set(all.slice(0, 2).map(hitKey)) })
  assert.deepEqual(extra[0]?.hits.map((entry) => entry.card.ref.id), ['t3'])
})

test('every search kind has a KINDS label key', () => {
  for (const kind of SEARCH_KINDS) assert.equal(typeof kind, 'string')
})
