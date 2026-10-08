import assert from 'node:assert/strict'
import test from 'node:test'
import { triggerTargetChannels, getEditState } from '../src/components/features/triggers/trigger-config'
import { buildTicketConfig, getDefaultTicketState } from '../src/components/features/triggers/ticket-trigger-form'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../src/lib/api-client'

const PROJECT = '10000000-0000-4000-8000-000000000001'
const BOARD = '10000000-0000-4000-8000-000000000002'

test('private ticket targets offer bound private home only while shared workflows retain public project channels', () => {
  const channels = [
    { id: 'home', type: 'dm', visibility: 'private' },
    { id: 'foreign-home', type: 'dm', visibility: 'private' },
    { id: 'group', type: 'dm', visibility: 'private', isGroupDm: true },
    { id: 'dev', type: 'standard', visibility: 'public', projectId: PROJECT, systemChannelType: null },
  ] as unknown as ChannelRecord[]
  const agent = { channelIds: ['home', 'group', 'dev'], visibility: 'private' } as AgentRecord
  assert.deepEqual(triggerTargetChannels(channels, agent, 'ticket_changed').map(row => row.id), ['home'])
  assert.deepEqual(triggerTargetChannels(channels, { ...agent, visibility: 'team' }, 'ticket_changed')
    .map(row => row.id), ['dev'])
  assert.deepEqual(triggerTargetChannels(channels, agent, 'document_changed').map(row => row.id), ['dev'])
})

test('explicit work project is draft state, board remains the posted authority and edits restore the authorized project', () => {
  const ticket = { ...getDefaultTicketState({ boardId: BOARD }), projectId: PROJECT,
    instructions: { general: 'Keep the internal process private.' } }
  const built = buildTicketConfig(ticket)
  assert.ok('config' in built)
  assert.equal(built.config.onAssignment, true)
  assert.equal(built.config.pickup, null)
  assert.equal('projectId' in built.config, false)
  const trigger = { id: 'trigger', agentId: 'agent', type: 'ticket_changed', enabled: true,
    config: built.config, scopeProjectId: PROJECT, targetChannelId: 'home' } as unknown as AgentTriggerRecord
  assert.equal(getEditState(trigger, []).ticket?.projectId, PROJECT)
})
