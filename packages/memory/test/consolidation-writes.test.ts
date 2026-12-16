import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  ConsolidationMemoryCandidate,
  ConsolidationRunContext,
  ConsolidationThreadMessage,
} from '../src/consolidate.js'
import { audienceOf, memoryMetadata, planMemoryWrites } from '../src/consolidation-writes.js'

const SAM = '00000000-0000-4000-8000-0000000000a1'
const BO = '00000000-0000-4000-8000-0000000000a2'
const TEAM = '00000000-0000-4000-8000-0000000000b1'

const run: ConsolidationRunContext = {
  agent_id: '00000000-0000-4000-8000-0000000000c1', agent_visibility: 'team',
  channel_id: '00000000-0000-4000-8000-0000000000c2', channel_visibility: 'public', finished_at: null,
  organization_id: '00000000-0000-4000-8000-0000000000c3', owning_team_id: TEAM, project_id: null,
  run_id: '00000000-0000-4000-8000-0000000000c4', run_status: 'completed', task_project_id: null,
  task_purpose: null, task_status: 'done', task_title: null, team_id: TEAM,
  thread_id: '00000000-0000-4000-8000-0000000000c5', trigger_message_id: null,
}

const said = (id: string, userId: string | null, content: string): ConsolidationThreadMessage =>
  ({ agent_id: userId ? null : run.agent_id, content, created_at: '2026-11-17T10:00:00.000Z', id,
    role: userId ? 'user' : 'assistant', user_id: userId })

const messages = [
  said('m-sam', SAM, 'Move the notes for me. I collect my kids every day, so I am away from 15:00 to 17:00.'),
  said('m-agent', null, 'Moved.'),
  said('m-bo', BO, 'Same for me on Fridays.'),
]

const candidate = (overrides: Partial<ConsolidationMemoryCandidate>): ConsolidationMemoryCandidate => ({
  about: null, agentDocument: null, cardSlot: null, classification: null,
  content: 'Is away from 15:00 to 17:00 every day to collect their children.', importance: 0.6, kind: 'knowledge',
  memoryCategory: 'fact', memoryType: 'semantic', privateConversationSources: [], sourceMessageIds: ['m-sam'],
  subject: 'person', ...overrides,
})

const filed = (input: ConsolidationMemoryCandidate) => {
  const write = planMemoryWrites(input, messages).writes[0]!
  return { write, metadata: memoryMetadata(write, audienceOf(write, run),
    { admitAs: null, run, runId: run.run_id, supersedes: null, taskId: 'task' }) }
}

test('a fact about its speaker stays with its room and records whom it is about', () => {
  const { write, metadata } = filed(candidate({}))
  assert.deepEqual(write.target, { kind: 'source' })
  assert.equal(metadata['subject'], 'person')
  assert.equal(metadata['subject_user_id'], SAM)
})

test('a preference about its speaker is theirs and records the same person', () => {
  const { write, metadata } = filed(candidate({ kind: 'preference', memoryCategory: 'preference' }))
  assert.deepEqual(write.target, { cardSlot: null, kind: 'person', userId: SAM })
  assert.equal(metadata['subject_user_id'], SAM)
})

test('nobody is named when several people said it, or when it is not about its speaker', () => {
  assert.equal(filed(candidate({ sourceMessageIds: ['m-sam', 'm-bo'] })).metadata['subject_user_id'], undefined)
  assert.equal(filed(candidate({ sourceMessageIds: ['m-agent'] })).metadata['subject_user_id'], undefined)
  assert.equal(filed(candidate({ subject: 'other' })).metadata['subject_user_id'], undefined)
  assert.equal(filed(candidate({ subject: null })).metadata['subject_user_id'], undefined)
  // A preference about how the agent works is about the agent, whoever stated it.
  assert.equal(filed(candidate({ kind: 'preference', memoryCategory: 'preference', subject: 'agent' }))
    .metadata['subject_user_id'], undefined)
})

test('a proposed standing instruction with both human and agent citations stays in private recall', () => {
  const { write } = filed(candidate({ subject: 'agent', kind: 'preference', agentDocument: 'instructions',
    content: 'Use the weekly format.', sourceMessageIds: ['m-sam', 'm-agent'] }))
  assert.deepEqual(write.target, { kind: 'person', cardSlot: null, userId: SAM })
  assert.equal(write.text, 'Use the weekly format.')
})

test('learning about an agent or a person stays in its original scope outside the nomination queue', () => {
  for (const subject of ['agent', 'person', null] as const) {
    const plan = planMemoryWrites(candidate({ subject, kind: 'procedure', memoryType: 'procedural' }), messages)
    assert.equal(plan.widen, false)
    assert.deepEqual(plan.writes.map(write => write.target), [{ kind: 'source' }])
  }
})
