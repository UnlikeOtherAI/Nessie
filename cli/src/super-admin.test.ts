import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSuperAdminUser, parseSuperAdminTarget } from './super-admin.js'

test('platform super-admin selector accepts local email and stable user id', () => {
  assert.deepEqual(parseSuperAdminTarget(['operator@example.test'], 'usage'), {
    kind: 'email', value: 'operator@example.test',
  })
  assert.throws(() => parseSuperAdminTarget(['--user-id', 'not-a-uuid'], 'usage'), /Usage: usage/)
  assert.deepEqual(parseSuperAdminTarget(['--user-id', 'cc13d6e9-30c0-4fc5-8e75-45dc1ed2dd2a'], 'usage'), {
    kind: 'user-id', value: 'cc13d6e9-30c0-4fc5-8e75-45dc1ed2dd2a',
  })
  assert.deepEqual(parseSuperAdminTarget(['--uoa-subject', 'uoa-stable-subject'], 'usage'), {
    kind: 'uoa-subject', value: 'uoa-stable-subject',
  })
})

test('platform super-admin selector rejects missing or ambiguous targets', () => {
  assert.throws(() => parseSuperAdminTarget([], 'usage'), /Usage: usage/)
  assert.throws(() => parseSuperAdminTarget(['--user-id'], 'usage'), /Usage: usage/)
  assert.throws(() => parseSuperAdminTarget(['--user-id', 'user', 'extra'], 'usage'), /Usage: usage/)
  assert.throws(() => parseSuperAdminTarget(['email@example.test', 'extra'], 'usage'), /Usage: usage/)
})

test('bound super-admin output identifies the stable local user without profile copies', () => {
  assert.equal(formatSuperAdminUser({ id: 'stable-user-id', email: null, displayName: null }), 'stable-user-id')
  assert.equal(formatSuperAdminUser({ id: 'stable-user-id', email: null, displayName: 'Current name' }),
    'stable-user-id (Current name)')
  assert.equal(formatSuperAdminUser({ id: 'stable-user-id', email: 'local@example.test', displayName: null }),
    'local@example.test')
})
