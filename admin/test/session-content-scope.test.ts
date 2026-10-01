import assert from 'node:assert/strict'
import test from 'node:test'
import type { MeResponse } from '@nessie/schemas'
import { readSessionContentScope, requireSessionContentIdentity, sessionContentScopeKey } from '../src/lib/session-content-scope'
import { contentSessionId, sessionContentToken } from './helpers/session-content-token'

const me = { user: { id: 'human' }, context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
  session: { sessionId: contentSessionId } } as MeResponse

test('presentation reads the original SID and canonical BIGINT scope; renewal changes neither', () => {
  const original = sessionContentToken(me)
  assert.equal(sessionContentScopeKey(original), sessionContentScopeKey(sessionContentToken(me, { rotation: 2 })))
  assert.equal(readSessionContentScope(original)?.sid, contentSessionId)
  assert.equal(readSessionContentScope(sessionContentToken(me, { generation: '9223372036854775807' }))?.sg,
    '9223372036854775807')
  assert.deepEqual(requireSessionContentIdentity('https://api.test', original, me), {
    apiOrigin: 'https://api.test', userId: 'human', organizationId: 'org', teamId: 'team',
    sessionId: contentSessionId, scopeGeneration: '0',
  })
})

test('missing, malformed or overflowing original scope cannot adopt a presentation generation', () => {
  for (const generation of ['', '-1', '01', '1.0', '9223372036854775808', '1'.repeat(20)]) {
    const token = sessionContentToken(me, { generation })
    assert.equal(sessionContentScopeKey(token), null)
    assert.throws(() => requireSessionContentIdentity('https://api.test', token, me), { name: 'SessionContentBoundaryError' })
  }
  for (const token of [null, 'not-a-jwt', sessionContentToken(me, { sessionId: 'missing' })]) {
    assert.equal(sessionContentScopeKey(token), null)
  }
  const original = sessionContentToken(me)
  assert.throws(() => requireSessionContentIdentity('https://api.test', original,
    { ...me, context: { ...me.context, teamId: 'sibling' } }), { name: 'SessionContentBoundaryError' })
  assert.throws(() => requireSessionContentIdentity('https://api.test', original,
    { ...me, session: { ...me.session, sessionId: '22222222-2222-4222-8222-000000000010' } }),
    { name: 'SessionContentBoundaryError' })
})
