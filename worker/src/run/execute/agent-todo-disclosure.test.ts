import assert from 'node:assert/strict'
import test from 'node:test'
import { stampAgentTodoRead, canSaveAgentTodoTemplate, privateTodoRecallScopeForTools } from './agent-todo-disclosure.js'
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

test('private recall is admitted by a trusted principal and offered checklist tools', () => {
  for (const id of ['todo_start', 'todo_step_update', 'todo_template_propose']) {
    assert.deepEqual(privateTodoRecallScopeForTools({ principalUserId: 'owner' }, 'home', new Set([id])),
      { principalUserId: 'owner', homeChannelId: 'home' })
  }
  assert.equal(privateTodoRecallScopeForTools(null, 'home', new Set(['todo_start'])), undefined)
  assert.equal(privateTodoRecallScopeForTools({ principalUserId: null }, 'room', new Set(['todo_start'])), undefined)
  assert.equal(privateTodoRecallScopeForTools({ principalUserId: 'owner' }, 'home', new Set(['project_list'])), undefined)
})
