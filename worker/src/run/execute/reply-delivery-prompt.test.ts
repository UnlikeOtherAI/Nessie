import assert from 'node:assert/strict'
import test from 'node:test'
import { buildModelPrompt } from './prompt.js'
import type { RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'

const makeContext = (name: string, id: string = '00000000-0000-0000-0000-00000000000a'): RunContext => ({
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


test('delivery location is platform context and never requires a sending tool', () => {
  const channel = makeContext('Morning Joke')
  channel.replyRootMessageId = null
  const reply = { ...channel, replyRootMessageId: 'reply-root' }
  const mainMessages = buildModelPrompt([], channel, 'Post here.', null)
  const replyMessages = buildModelPrompt([], reply, 'Reply here.', null)
  const text = mainMessages.map((message) => message.content).join('\n')
  assert.match(text, /automatically posts your final answer/)
  assert.match(text, /new top-level/)
  assert.match(text, /No message-sending tool is needed/)
  assert.match(replyMessages.map((message) => message.content).join('\n'), /current message.reply thread/)
  assert.equal(mainMessages[0]?.content, replyMessages[0]?.content, 'delivery context does not split the cache anchor')
})
