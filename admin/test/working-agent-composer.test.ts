import assert from 'node:assert/strict'
import test from 'node:test'
import { steerableRunAgent, workingComposerAgent } from '../src/components/features/channels/working-agent-composer'

const input = {
  channel: { type: 'dm' as const }, users: [{ id: 'person' }], currentUserId: 'person',
  agents: [{ id: 'agent', name: 'CFO' }], pending: [{ agentId: 'agent', rootMessageId: null }], rootMessageId: null,
}
test('working composer names only the live run in its own reply scope', () => {
  assert.equal(workingComposerAgent(input), 'CFO')
  assert.equal(workingComposerAgent({ ...input, rootMessageId: 'reply' }), null)
  assert.equal(workingComposerAgent({ ...input, pending: [] }), null)
  assert.equal(workingComposerAgent({ ...input, pending: [{ agentId: 'other', rootMessageId: null }] }), null)
})
test('shared rooms and another human cannot promise steering', () => {
  assert.equal(workingComposerAgent({ ...input, channel: { type: 'standard' } }), null)
  assert.equal(workingComposerAgent({ ...input, users: [{ id: 'other' }] }), null)
  assert.equal(workingComposerAgent({ ...input, users: [...input.users, { id: 'other' }] }), null)
  assert.equal(workingComposerAgent({ ...input, agents: [...input.agents, { id: 'other', name: 'CTO' }] }), null)
  assert.equal(workingComposerAgent({ ...input, channel: { type: 'dm', systemChannelType: 'external_agent' } }), null)
})
test('a thought process offers a message only to the steered agent main-chat run', () => {
  const run = { agentId: 'agent', rootMessageId: null }
  assert.equal(steerableRunAgent(input, run)?.name, 'CFO')
  assert.equal(steerableRunAgent(input, { ...run, rootMessageId: 'reply' }), null)
  assert.equal(steerableRunAgent(input, { ...run, agentId: 'other' }), null)
  assert.equal(steerableRunAgent({ ...input, channel: { type: 'standard' } }, run), null)
  assert.equal(steerableRunAgent({ ...input, users: [{ id: 'other' }] }, run), null)
})
