import assert from 'node:assert/strict'
import test from 'node:test'
import { personalSmsScope } from '../src/personal-sms-scope.js'

const allocation = { personalOwnerSub: 'owner', endedAt: null, endpoint: { status: 'active' } }
const receipt = { senderAdmissionStatus: 'admitted', senderSubject: 'owner', senderTokenVersion: 1,
  senderAccessScope: 'personal_owner', personalOwnerSub: 'owner' }

test('personal SMS derives owner privilege from the verified subject, independently of responder', () => {
  assert.equal(personalSmsScope(receipt, allocation), 'personal_owner')
  assert.equal(personalSmsScope({ ...receipt, senderSubject: 'teammate', senderAccessScope: 'personal_guest' },
    allocation), 'personal_guest')
  assert.equal(personalSmsScope({ ...receipt, senderSubject: 'teammate' }, allocation), null)
})

test('personal SMS refuses reassignment, missing identity, denied admission and retired allocation', () => {
  for (const changed of [{ senderAdmissionStatus: 'denied' }, { senderSubject: null }, { senderTokenVersion: null },
    { personalOwnerSub: null }, { senderAccessScope: 'team_member' }]) {
    assert.equal(personalSmsScope({ ...receipt, ...changed }, allocation), null)
  }
  assert.equal(personalSmsScope(receipt, { ...allocation, personalOwnerSub: 'new-owner' }), null)
  assert.equal(personalSmsScope(receipt, { ...allocation, endedAt: new Date() }), null)
  assert.equal(personalSmsScope(receipt, { ...allocation, endpoint: { status: 'read_only' } }), null)
})
