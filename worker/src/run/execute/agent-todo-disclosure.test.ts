import assert from 'node:assert/strict'
import test from 'node:test'
import { stampAgentTodoRead, canSaveAgentTodoTemplate, privateTodoRecallScopeForTools } from './agent-todo-disclosure.js'
import { createConsumedSourceSink, sourcesBeyondOutsideRecipient } from './disclosure-basis.js'

test('private prompt facts retain their user basis through an external write', () => {
  const sink = createConsumedSourceSink()
  stampAgentTodoRead(sink, { principalUserId: 'owner', teamId: 'team' })
  assert.deepEqual(sourcesBeyondOutsideRecipient(sink, {
    agentId: 'agent', channelId: 'home', correspondence: null,
  }), [{ scopeType: 'user', scopeId: 'owner' }])
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'owner', teamId: 'team' }, 'home', { id: 'agent' }), true)
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: null, teamId: 'team' }, 'home', { id: 'agent' }), false)
})

test('private recall is admitted by a trusted principal and offered checklist tools', () => {
  for (const id of ['todo_start', 'todo_step_update', 'todo_template_propose']) {
    assert.deepEqual(privateTodoRecallScopeForTools({ principalUserId: 'owner', teamId: 'team' }, 'home',
      new Set([id]), { id: 'agent' }),
    { principalUserId: 'owner', homeChannelId: 'home', agentId: 'agent', coreAgentId: 'agent' })
  }
  assert.equal(privateTodoRecallScopeForTools(null, 'home', new Set(['todo_start']), { id: 'agent' }), undefined)
  assert.equal(privateTodoRecallScopeForTools({ principalUserId: null, teamId: 'team' }, 'room',
    new Set(['todo_start']), { id: 'agent' }), undefined)
  assert.equal(privateTodoRecallScopeForTools({ principalUserId: 'owner', teamId: 'team' }, 'home',
    new Set(['project_list']), { id: 'agent' }), undefined)
})

test('private checklist destination implies its agent audience without deleting source provenance', () => {
  const sink = createConsumedSourceSink()
  const agent = { id: 'agent', parentAgentId: 'blueprint' }
  sink.addAll([{ scopeType: 'agent', scopeId: 'agent' }, { scopeType: 'agent', scopeId: 'blueprint' },
    { scopeType: 'user', scopeId: 'owner' }])
  sink.addPrivateConversationSource({ sourceChannelId: 'home', sourceAuthorUserId: 'owner' })
  const before = sink.list()
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'owner', teamId: 'team' }, 'home', agent), true)
  assert.deepEqual(sink.list(), before)
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: null, teamId: 'team' }, 'home', agent), false)
  // Another person and another agent cannot inherit this destination's allowance.
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'other', teamId: 'team' }, 'home', agent), false)
  assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'owner', teamId: 'team' }, 'home', { id: 'other' }), false)
})

test('same-agent document audience never erases narrower version or conversation lineage', () => {
  for (const restricted of [
    { scopeType: 'agent', scopeId: 'another-agent' }, { scopeType: 'project', scopeId: 'project' },
    { scopeType: 'team', scopeId: 'team' }, { scopeType: 'user', scopeId: 'another-user' },
    { scopeType: 'channel', scopeId: 'another-home' }, { scopeType: 'unknown', scopeId: 'source' },
  ]) {
    const sink = createConsumedSourceSink()
    sink.add({ scopeType: 'agent', scopeId: 'agent' })
    sink.add(restricted)
    assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'owner', teamId: 'team' },
      'home', { id: 'agent' }), false, restricted.scopeType)
  }
  for (const source of [
    { sourceChannelId: 'home', sourceAuthorUserId: null },
    { sourceChannelId: 'home', sourceAuthorUserId: 'other' },
    { sourceChannelId: 'another-home', sourceAuthorUserId: 'owner' },
  ]) {
    const sink = createConsumedSourceSink()
    sink.add({ scopeType: 'agent', scopeId: 'agent' })
    sink.addPrivateConversationSource(source)
    assert.equal(canSaveAgentTodoTemplate(sink, { principalUserId: 'owner', teamId: 'team' },
      'home', { id: 'agent' }), false)
  }
})
