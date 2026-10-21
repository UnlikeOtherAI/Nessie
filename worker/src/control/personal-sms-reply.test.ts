import assert from 'node:assert/strict'
import test from 'node:test'
import { personalSmsInstructions } from './personal-sms-reply.js'

test('guest SMS receives no owner system prompt and cannot pretend to have calendar tools', () => {
  const guest = personalSmsInstructions(false, 'Assistant', 'Private medical appointment at 10')
  assert.ok(!guest.includes('medical'))
  assert.ok(guest.includes('No tools are available'))
  assert.ok(guest.includes('cannot do that yet'))
  assert.ok(personalSmsInstructions(true, 'Assistant', 'Owner preference').includes('Owner preference'))
})
