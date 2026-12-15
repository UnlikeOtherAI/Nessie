import assert from 'node:assert/strict'
import test from 'node:test'
import { readableKnowledgePageVersionsWhere, readableKnowledgeVersionWhere } from '../src/version-disclosure-where.js'

test('query-time version gate withholds any page carrying an unreadable historical version', () => {
  assert.deepEqual(readableKnowledgePageVersionsWhere({
    kind: 'user',
    scopes: [{ scopeId: 'channel-a', scopeType: 'channel' }],
    userId: 'user-a',
  }), {
    versions: {
      none: {
        OR: [
          { disclosureSources: { some: { sourceChannelId: { notIn: ['channel-a'] } } } },
          {
            basisScopes: {
              some: {
                NOT: { OR: [{ scopeId: 'channel-a', scopeType: 'channel' }] },
              },
            },
          },
        ],
      },
    },
  })
})

test('an autonomous reader receives only versions with no retained basis or private sources', () => {
  assert.deepEqual(readableKnowledgePageVersionsWhere({ kind: 'autonomous' }), {
    versions: {
      none: {
        OR: [
          { basisScopes: { some: {} } },
          { disclosureSources: { some: {} } },
        ],
      },
    },
  })
})


test('a denied viewer receives an impossible page predicate, including unrestricted versions', () => {
  assert.deepEqual(readableKnowledgePageVersionsWhere({ kind: 'denied' }), {
    id: { in: [] },
  })
})

test('the version half of the gate is the page condition, asked of one version', () => {
  const viewer = { kind: 'user', scopes: [{ scopeId: 'channel-a', scopeType: 'channel' }], userId: 'user-a' } as const
  const page = readableKnowledgePageVersionsWhere(viewer)
  // What the page-level gate holds against a page (its `versions.none`), the
  // version-level gate holds against the version itself: one cannot drift.
  assert.deepEqual(readableKnowledgeVersionWhere(viewer), { NOT: page.versions.none })
  assert.deepEqual(readableKnowledgeVersionWhere({ kind: 'autonomous' }), {
    AND: [{ basisScopes: { none: {} } }, { disclosureSources: { none: {} } }],
  })
  assert.deepEqual(readableKnowledgeVersionWhere({ kind: 'denied' }), { id: { in: [] } })
  assert.deepEqual(readableKnowledgeVersionWhere(undefined), {}, 'no viewer asks no source boundary')
})
