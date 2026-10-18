import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSuperAdminReference } from './super-admin.js'

const account = { id: 'stable-local-id', uoaSub: null, email: 'local@example.com', displayName: 'Local person' }
test('local super-admin output retains local names and handles erased profile fields', () => {
  assert.equal(formatSuperAdminReference(account), 'local@example.com (Local person)')
  assert.equal(formatSuperAdminReference({ ...account, email: null, displayName: null }), 'Local account stable-local-id')
})
test('bound super-admin output uses the stable reference even when stale copied fields remain', () => {
  assert.equal(formatSuperAdminReference({ ...account, uoaSub: 'canonical-subject' }), 'UOA account canonical-subject')
})
