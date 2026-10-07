import assert from 'node:assert/strict'
import test from 'node:test'
import { buildModelPrompt } from './prompt.js'
import type { RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { providerInputAdapterOf } from './provenanced-provider-input.js'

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
  const reply = { ...channel, replyRootMessageId: 'reply-root' }
  const mainMessages = buildModelPrompt([], channel, 'Post here.', null)
  const replyMessages = buildModelPrompt([], reply, 'Reply here.', null)
  const text = mainMessages.map((message) => message.content).join('\n')
  assert.match(text, /Writing the requested content as your answer is how you post it there/)
  assert.match(text, /new top-level/)
  assert.match(text, /No message-sending tool is needed/)
  assert.match(replyMessages.map((message) => message.content).join('\n'), /current message.reply thread/)
  assert.equal(mainMessages[0]?.content, replyMessages[0]?.content, 'delivery context does not split the cache anchor')
})

for (const request of ['try again', 'tak to zkus znovu', 'cmon retry pls']) {
  test(`current delivery facts follow old refusal history and precede the current request: ${request}`, () => {
    const context = makeContext('Morning Joke')
    const now = new Date('2026-10-07T22:08:14.084Z')
    const history = [
      { role: 'user' as const, content: 'Post in the main chat again.' },
      { role: 'assistant' as const, content: 'I cannot post without a sending tool.' },
      { role: 'user' as const, content: request },
    ]
    const messages = buildModelPrompt(history, context, request, null, { now })
    assert.equal(messages.at(-1)?.content, request)
    assert.equal(providerInputAdapterOf(messages.at(-1)!), 'conversation')
    assert.equal(providerInputAdapterOf(messages[0]!), 'prompt_system')
    assert.equal(messages.at(-2)?.role, 'system')
    assert.match(messages.at(-2)?.content ?? '', /Earlier assistant statements.*are incorrect/)
    assert.match(messages.at(-2)?.content ?? '', /new top-level/)
    assert.equal(messages.filter((message) => message.content?.startsWith('Reply delivery for this run')).length, 1)
    assert.equal(messages.filter((message) => message.role === 'user' && message.content === request).length, 1)
    const fresh = buildModelPrompt(history.slice(0, -1), context, request, null, { now })
    assert.equal(providerInputAdapterOf(fresh.at(-1)!), 'direct_prompt')
    const textTurns = (turns: typeof messages) => turns.map(({ role, content }) => ({ role, content }))
    assert.deepEqual(textTurns(fresh), textTurns(messages), 'a separately appended prompt receives the same delivery facts')
  })
}
