import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { clientParentVerdict } from '../clients-hierarchy.js'

test('parent preflight catches self, prospective and existing upstream cycles', async () => {
  const parents = async (id: string) => ({ ids: id === 'a' ? ['b'] : id === 'b' ? ['a'] : [],
    cursor: null, complete: true })
  assert.equal(await clientParentVerdict({ childId: 'a', parentId: 'a', parents }), 'cycle')
  assert.equal(await clientParentVerdict({ childId: 'a', parentId: 'b', parents }), 'cycle')
  assert.equal(await clientParentVerdict({ childId: 'c', parentId: 'a', parents }), 'cycle')
  assert.equal(await clientParentVerdict({ childId: 'c', parentId: 'd', parents }), 'safe')
})

test('unknown visibility and exhausted traversal refuse mutation rather than assume a root', async () => {
  assert.equal(await clientParentVerdict({ childId: 'a', parentId: 'b',
    parents: async () => ({ ids: [], cursor: null, complete: false }) }), 'incomplete')
  assert.equal(await clientParentVerdict({ childId: 'a', parentId: '0',
    parents: async (id) => ({ ids: [String(Number(id) + 1)], cursor: null, complete: true }) }), 'incomplete')
  assert.equal(await clientParentVerdict({ childId: 'a', parentId: 'b',
    parents: async () => ({ ids: [], cursor: 'same', complete: true }) }), 'incomplete')
})

test('shared ancestors and explicit page continuations remain legal', async () => {
  const parents = async (id: string, cursor: string | null) => ({
    ids: id === 'root' ? [cursor ? 'right' : 'left'] : ['left', 'right'].includes(id) ? ['shared'] : [],
    cursor: id === 'root' && cursor === null ? 'page-2' : null, complete: true,
  })
  assert.equal(await clientParentVerdict({ childId: 'new', parentId: 'root', parents }), 'safe')
})
