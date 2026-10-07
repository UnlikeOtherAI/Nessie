import assert from 'node:assert/strict'
import type { ProviderMessage } from '@nessie/runtime'
import type { RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'

export const ACTING_AGENT_ID = '00000000-0000-0000-0000-00000000000a'
export const OTHER_AGENT_ID = '00000000-0000-0000-0000-00000000000b'

export const makeContext = (name: string, id: string = ACTING_AGENT_ID): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'medium',
    executionMode: 'inference',
    id,
    model: null,
    name,
    parentAgentId: null,
    provider: null,
    systemPrompt: null,
  },
  boundAgentIds: [],
  channel: {
    id: 'c',
    organizationId: 'o',
    projectId: 'p',
    teamId: 't',
    systemChannelType: null,
    visibility: 'public',
  },
  consumedSources: createConsumedSourceSink(),
  run: {
    id: 'r',
    threadId: 't',
    createdAt: new Date('2026-07-23T00:00:00Z'),
    replyPlacement: null,
  },
  task: { id: 'task' },
})

export const systemContent = (messages: ProviderMessage[]): string => {
  const system = messages.find((message) => message.role === 'system')
  assert.ok(system, 'expected a system message')
  return system.content ?? ''
}

