import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import type { AgentRecord } from '../src/lib/api-client'
import {
  buildAgentMentionEntities,
  buildPersonalAssistantMentionEntities,
} from '../src/components/features/channels/workspace/useChannelMentions.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const agent = (id: string, name: string, visibility: 'private' | 'team'): AgentRecord => ({
  channelIds: [],
  createdAt: '2026-08-31T00:00:00.000Z',
  id,
  lastActivityAt: '2026-08-31T00:00:00.000Z',
  name,
  role: 'assistant',
  status: 'idle',
  updatedAt: '2026-08-31T00:00:00.000Z',
  visibility,
}) as AgentRecord

test('agent mentions trust the server-entitled list without a client visibility filter', () => {
  const teamAgent = agent('00000000-0000-4000-8000-000000000001', 'Team', 'team')
  const privateAgent = agent('00000000-0000-4000-8000-000000000002', 'Private', 'private')

  assert.deepEqual(
    buildAgentMentionEntities([teamAgent, privateAgent]).map((entity) => ({
      id: entity.id,
      visibility: entity.agentVisibility,
    })),
    [
      { id: teamAgent.id, visibility: 'team' },
      { id: privateAgent.id, visibility: 'private' },
    ],
    'the owner-provided, server-entitled private agent stays mentionable',
  )
  assert.deepEqual(
    buildAgentMentionEntities([teamAgent]).map((entity) => entity.id),
    [teamAgent.id],
    'a non-owner never receives a private agent to mention',
  )
})

test('a PA mention picker projects its name but inserts the public structured address', () => {
  const agentId = '00000000-0000-4000-8000-000000000003'
  const principalUserId = '00000000-0000-4000-8000-000000000004'

  assert.deepEqual(
    buildPersonalAssistantMentionEntities([{
      agentId,
      displayName: 'Personal Assistant',
      id: '00000000-0000-4000-8000-000000000005',
      isPersonalAssistant: true,
      mentionName: 'Owner – PA',
      principalUserId,
    }]),
    [{
      id: agentId,
      insertName: 'Owner – PA',
      name: 'Personal Assistant',
      principalUserId,
      trigger: '@',
      type: 'agent',
    }],
  )
  assert.equal(buildPersonalAssistantMentionEntities([{
    agentId,
    displayName: 'Personal Assistant',
    id: '00000000-0000-4000-8000-000000000005',
    isPersonalAssistant: true,
    mentionName: 'Owner – PA',
    principalUserId,
  }], principalUserId, 'Asistente personal')[0]?.name, 'Asistente personal')
  assert.equal(buildPersonalAssistantMentionEntities([{
    agentId,
    displayName: 'Owner’s assistant',
    id: '00000000-0000-4000-8000-000000000005',
    isPersonalAssistant: true,
    mentionName: 'Owner – PA',
    principalUserId,
  }], '00000000-0000-4000-8000-000000000099', 'Asistente personal')[0]?.name,
  'Owner’s assistant')
})

test('an agent mention opens its direct-message conversation rather than the agent designer', () => {
  const source = readSource('../src/components/features/channels/workspace/useChannelMentions.tsx')

  assert.match(source, /useNavigateToAgentDm/)
  const userBranch = /if \(target\.kind === 'user'\) navigateToDm\(target\.id\)/
  const agentBranch = /else navigateToAgentDm\(target\.id\)/
  assert.match(source, new RegExp(userBranch.source + '\\s+' + agentBranch.source))
  assert.match(source, /t\('channels\.messageRecipient', \{ recipient: target\.name \}\)/)
  assert.doesNotMatch(source, /\/agents\/designer\//)
})
