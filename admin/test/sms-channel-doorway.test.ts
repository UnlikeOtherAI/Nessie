import assert from 'node:assert/strict'
import test from 'node:test'
import { smsChannelDoorway } from '../src/facades/sms/display.js'

test('the Clients SMS card never sends anyone to a Phone numbers page that cannot help them', () => {
  assert.equal(smsChannelDoorway({ configured: false, canManage: true }), 'notConfigured')
  assert.equal(smsChannelDoorway({ configured: false, canManage: false }), 'notConfigured')
  assert.equal(smsChannelDoorway({ configured: true, canManage: false }), 'adminOnly')
  assert.equal(smsChannelDoorway({ configured: undefined, canManage: false }), 'adminOnly')
  assert.equal(smsChannelDoorway({ configured: true, canManage: true }), 'open')
  assert.equal(smsChannelDoorway({ configured: undefined, canManage: true }), 'open')
})
