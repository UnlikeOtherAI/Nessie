import assert from 'node:assert/strict'
import test from 'node:test'
import { stampAgentTodoRead, canSaveAgentTodoTemplate } from './agent-todo-disclosure.js'
import { createConsumedSourceSink, sourcesBeyondOutsideRecipient } from './disclosure-basis.js'

test('private prompt facts retain their user basis through an external write', () => {
  const sink = createConsumedSourceSink()
  stampAgentTodoRead(sink, { principalUserId: 'owner' })
  assert.deepEqual(sourcesBeyondOutsideRecipient(sink, {
    agentId: 'agent', channelId: 'home', correspondence: null,
  }), [{ scopeType: 'user', scopeId: 'owner' }])
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'owner' }, 'home'), true)
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: null }, 'home'), false)
})
