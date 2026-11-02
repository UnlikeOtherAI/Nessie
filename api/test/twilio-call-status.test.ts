import assert from 'node:assert/strict'
import test from 'node:test'
import { nextPhoneCallStatus, TwilioCallStatusCallback } from '../src/services/voice/telephony/twilio-call-status.js'

const callback = { AccountSid: `AC${'a'.repeat(32)}`, CallSid: `CA${'b'.repeat(32)}`,
  From: '+447700900123', To: '+447700900456' }

test('Twilio status callback accepts the signed form fields and refuses bad sequence values', () => {
  const parsed = TwilioCallStatusCallback.parse({ ...callback, CallStatus: 'in-progress',
    SequenceNumber: '2', CallbackSource: 'call-progress-events' })
  assert.equal(parsed.SequenceNumber, 2)
  assert.equal(TwilioCallStatusCallback.safeParse({ ...callback, CallStatus: 'ringing',
    SequenceNumber: '-1' }).success, false)
  assert.equal(TwilioCallStatusCallback.safeParse({ ...callback, To: '+447700900999',
    CallStatus: 'ringing', SequenceNumber: '0' }).success, true)
  assert.equal(TwilioCallStatusCallback.parse({ ...callback, CallStatus: 'completed',
    SequenceNumber: '3', CallDuration: '61' }).CallDuration, 61)
  assert.equal(TwilioCallStatusCallback.safeParse({ ...callback, CallStatus: 'completed',
    SequenceNumber: '3', CallDuration: '-1' }).success, false)
})

test('late callback and retry cannot move the visible call backwards', () => {
  const connected = nextPhoneCallStatus({ status: 'ringing', sequence: 1 },
    { status: 'in-progress', sequence: 2 })
  assert.deepEqual(nextPhoneCallStatus(connected, { status: 'ringing', sequence: 1 }), connected)
  const ended = nextPhoneCallStatus(connected, { status: 'completed', sequence: 4 })
  assert.deepEqual(nextPhoneCallStatus(ended, { status: 'in-progress', sequence: 3 }), ended)
  assert.deepEqual(nextPhoneCallStatus(ended, { status: 'ringing', sequence: 5 }),
    { status: 'completed', sequence: 5 })
})
