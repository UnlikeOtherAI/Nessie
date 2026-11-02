import assert from 'node:assert/strict'
import test from 'node:test'
import { telephoneToolDeclarations } from '../src/services/voice/telephony/telephone-caller-tools.js'
import { executePersonalGuestTelephoneTool, personalGuestTelephoneInstructions }
  from '../src/services/voice/telephony/telephone-guest-calendar.js'

const context = { viewerUserId: null, threadId: null, history: [] }
test('only verified inbound personal guests receive the two bounded owner calendar tools', () => {
  const names = (scope: string, direction = 'inbound') => telephoneToolDeclarations(context,
    { direction, callerAccessScope: scope }).map(tool => tool.name)
  assert.deepEqual(names('personal_guest'), ['web_search', 'owner_availability', 'request_owner_booking'])
  for (const scope of ['personal_owner', 'team_member', 'external', 'pending']) {
    assert.deepEqual(names(scope), ['web_search'])
  }
  assert.deepEqual(names('personal_guest', 'outbound'), ['web_search'])
  assert.ok(personalGuestTelephoneInstructions.includes('awaiting_owner'))
})

test('guest tool denial never exposes owner/provider errors or accepts non-guest scope', async () => {
  const result = await executePersonalGuestTelephoneTool({ prisma: {} as never,
    call: { direction: 'inbound', callerAccessScope: 'personal_owner' } as never,
    name: 'owner_availability', args: {}, toolCallId: 'call' })
  assert.deepEqual(JSON.parse(result), { ok: false, error: 'This request is unavailable. Nothing was booked.' })
})
