import assert from 'node:assert/strict'
import test from 'node:test'

import { buildPromptCacheKey, type ToolSchemaDescriptor } from '@nessie/runtime'
import { buildModelPrompt } from './prompt.js'
import { providerInputAdapterOf, providerInputOriginOf } from './provenanced-provider-input.js'
import type { StoredConversationMessage } from './conversation-types.js'
import { ACTING_AGENT_ID, OTHER_AGENT_ID, makeContext, systemContent } from './prompt.fixture.js'

test('other agents\' turns are name-prefixed; the acting agent\'s own turns are not', () => {
  const conversation: StoredConversationMessage[] = [
    { content: 'What is the status?', role: 'user', authorAgentId: null, authorAgentName: null },
    {
      content: 'I checked the deploy.',
      role: 'assistant',
      authorAgentId: ACTING_AGENT_ID,
      authorAgentName: 'Aria',
    },
    {
      content: 'The migration is still pending.',
      role: 'assistant',
      authorAgentId: OTHER_AGENT_ID,
      authorAgentName: 'Boron',
    },
  ]

  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'follow up', null)

  const ownTurn = messages.find(
    (message) => message.role === 'assistant' && message.content === 'I checked the deploy.',
  )
  assert.ok(ownTurn, 'acting agent\'s own turn should be unprefixed')
  assert.equal(ownTurn.role === 'assistant' && ownTurn.historicalContext, 'assistant')

  const otherTurn = messages.find(
    (message) =>
      message.role === 'assistant' && message.content === 'Boron: The migration is still pending.',
  )
  assert.ok(otherTurn, 'other agent\'s turn should be prefixed with its name')
  assert.equal(otherTurn.role === 'assistant' && otherTurn.historicalContext, 'assistant')

  assert.match(systemContent(messages), /prefixed with its author's name/)
})

test('shared-thread guidance is unconditional; a single-agent thread still gets no prefixes', () => {
  const conversation: StoredConversationMessage[] = [
    { content: 'ping', role: 'user', authorAgentId: null, authorAgentName: null },
    {
      content: 'pong',
      role: 'assistant',
      authorAgentId: ACTING_AGENT_ID,
      authorAgentName: 'Aria',
    },
  ]

  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'again', null)
  // The paragraph is present even with no other agent in the window — keying
  // it on window contents flipped the cacheable anchor's bytes as turns slid
  // in and out of the 20-message window.
  assert.match(systemContent(messages), /prefixed with its author's name/)
  const assistantTurn = messages.find((message) => message.role === 'assistant')
  assert.equal(assistantTurn?.content, 'pong')
})

test('a typed application notice remains distinct from an unrecoverable assistant reply', () => {
  const conversation: StoredConversationMessage[] = [
    { content: 'Please continue.', role: 'user' },
    { content: 'The previous run stopped.', role: 'assistant', applicationNotice: true },
    { content: 'I posted a form.', role: 'assistant' },
  ]
  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'next', null)
  const assistant = messages.filter(message => message.role === 'assistant')
  assert.deepEqual(assistant.map(message => message.historicalContext), ['application_notice', 'assistant'])
})

test('rename is reflected: prefix uses the live author name, not a stale one', () => {
  const conversation: StoredConversationMessage[] = [
    {
      content: 'earlier note',
      role: 'assistant',
      authorAgentId: OTHER_AGENT_ID,
      // Live name resolved via FK join at load time — a rename shows here.
      authorAgentName: 'RenamedAgent',
    },
  ]

  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'x', null)
  const otherTurn = messages.find(
    (message) => message.role === 'assistant' && message.content?.startsWith('RenamedAgent: '),
  )
  assert.ok(otherTurn, 'prefix should use the live (renamed) author name')
})

test('checkpoint notes are injected after the conversation, before the request', () => {
  const conversation: StoredConversationMessage[] = [
    { content: 'earlier question', role: 'user', authorAgentId: null, authorAgentName: null },
  ]
  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'keep going', null, {
    checkpointNotes: 'Working notes from an earlier incomplete run (untrusted notes…)',
  })

  const noteIndex = messages.findIndex((message) =>
    (message.content ?? '').startsWith('Working notes from an earlier incomplete run'))
  const conversationIndex = messages.findIndex((message) => message.content === 'earlier question')
  const requestIndex = messages.findIndex((message) => message.content === 'keep going')

  assert.equal(conversationIndex, 1, 'the conversation comes straight after the system prompt')
  assert.equal(messages[noteIndex]?.role, 'user')
  assert.ok(noteIndex > conversationIndex, 'notes must follow the conversation window')
  assert.ok(noteIndex < requestIndex, 'and precede the request they are about')
})

test('stored details retain their source in the raw provider input', () => {
  const memory = 'The preferred report format is a table.'
  const scope = 'Prepare the report for the Wednesday review.'
  const name = 'Wednesday review workstation'
  const messages = buildModelPrompt([], makeContext('Aria'), 'Draft the report.', memory, {
    executorReach: { kind: 'operations', executorLabel: name, toolNames: ['list_files'] },
    outcomeJobs: {
      jobId: 'job-id', agreedScope: scope, hasStart: false, hasOpen: false, hasDiscover: false,
      hasDesign: false, hasPropose: false, hasPresent: false, hasArtifact: false, hasAccessBlock: false,
      hasFinish: false, hasStop: false, hasSaveTeam: false,
    },
  })
  for (const value of [memory, scope, name]) {
    const sources = messages.filter(message => message.content?.includes(value))
    assert.equal(sources.length, 1)
    assert.equal(sources[0]?.role, 'user')
    assert.equal(providerInputAdapterOf(sources[0]!), value === memory ? 'memory' : 'generated_utility')
    assert.equal(providerInputOriginOf(sources[0]!), value === memory ? 'memory' : 'run_facts')
  }
  assert.equal(messages.at(-1)?.content, 'Draft the report.')
})

test('a later run opens with the bytes the earlier run opened with', () => {
  const turn = (content: string, role: 'assistant' | 'user'): StoredConversationMessage =>
    ({ content, role, authorAgentId: null, authorAgentName: null })
  const earlier = [turn('what is the plan?', 'user'), turn('Ship on Friday.', 'assistant'),
    turn('and the risk?', 'user')]
  const later = [...earlier, turn('The vendor.', 'assistant'), turn('who owns it?', 'user')]

  const first = buildModelPrompt(earlier, makeContext('Aria'), 'and the risk?', 'Relevant memories:\n- risk', {
    executorReach: { kind: 'unbound' },
    now: new Date('2026-09-27T09:12:00.000Z'),
    replyPlan: 'Plan for the first reply.',
  })
  const second = buildModelPrompt(later, makeContext('Aria'), 'who owns it?', 'Relevant memories:\n- owner', {
    checkpointNotes: 'Working notes from an earlier incomplete run',
    now: new Date('2026-09-27T11:40:00.000Z'),
    replyPlan: 'Plan for the second reply.',
  })

  // The anchor and the two turns that were already history. Memory, the clock,
  // machine reach and the reply plan all differ between the runs, and none of
  // them sits in front of what the runs share.
  const shared = 1 + 2
  assert.deepEqual(second.slice(0, shared), first.slice(0, shared))
  assert.deepEqual(second.slice(0, shared + 1).at(-1), { content: 'and the risk?', role: 'user' })
  for (const message of second.slice(0, shared + 2)) {
    assert.doesNotMatch(message.content ?? '', /Relevant memories|Current date and time|Plan for the/)
  }
  assert.equal(second.at(-1)?.content, 'who owns it?')
})

test('missing author name falls back without dropping the message', () => {
  const conversation: StoredConversationMessage[] = [
    {
      content: 'orphaned turn',
      role: 'assistant',
      authorAgentId: OTHER_AGENT_ID,
      authorAgentName: null,
    },
  ]

  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'x', null)
  const otherTurn = messages.find(
    (message) => message.role === 'assistant' && message.content === 'Another agent: orphaned turn',
  )
  assert.ok(otherTurn, 'unnamed other-agent turn should fall back to a generic label')
})

test('an image posted in the thread reaches the model as image bytes on that turn', () => {
  const conversation: StoredConversationMessage[] = [
    {
      content: '',
      role: 'user',
      authorAgentId: null,
      authorAgentName: null,
      attachmentNote: '[attached: gallus.png (image/png, 812 KB, id=att-1)]',
      images: [{ mime: 'image/png', dataBase64: 'AAEC' }],
    },
    {
      content: 'what is on this image?',
      role: 'user',
      authorAgentId: null,
      authorAgentName: null,
    },
  ]

  const messages = buildModelPrompt(
    conversation,
    makeContext('Aria'),
    'what is on this image?',
    null,
  )

  const imageTurn = messages.find(
    (message) => message.role === 'user' && message.images !== undefined,
  )
  assert.ok(imageTurn, 'the turn that carried the image must carry its bytes')
  assert.equal(imageTurn.role === 'user' ? imageTurn.images?.length : 0, 1)
  // An image-only post is not an empty turn: it names what it carried.
  assert.equal(imageTurn.content, '[attached: gallus.png (image/png, 812 KB, id=att-1)]')

  // The question is already the last turn of the window; it must not be appended twice.
  const asked = messages.filter((message) => message.content === 'what is on this image?')
  assert.equal(asked.length, 1)
})

test('an attachment note annotates a turn without altering what the human wrote', () => {
  const conversation: StoredConversationMessage[] = [
    {
      content: 'have a look',
      role: 'user',
      authorAgentId: null,
      authorAgentName: null,
      attachmentNote: '[attached: spec.pdf (application/pdf, 40 KB, id=att-9)]',
    },
  ]

  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'have a look', null)
  const turn = messages.find((message) => message.role === 'user')
  assert.equal(
    turn?.content,
    'have a look\n[attached: spec.pdf (application/pdf, 40 KB, id=att-9)]',
  )
  assert.equal(messages.filter((message) => message.role === 'user').length, 1)
})

test('the stable anchor and prompt cache key are identical across runs an hour apart', () => {
  const tools: ToolSchemaDescriptor[] = [
    { toolName: 'web_search', description: 'Search the web', inputSchema: {} },
  ]
  const early = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    now: new Date('2026-08-31T09:12:45.678Z'),
  })
  const late = buildModelPrompt([], makeContext('Aria'), 'what changed?', null, {
    now: new Date('2026-08-31T10:12:45.678Z'),
  })
  assert.deepEqual(early[0], late[0])
  const earlyKey = buildPromptCacheKey('kimi-for-coding', early, tools)
  assert.ok(earlyKey)
  assert.equal(earlyKey, buildPromptCacheKey('kimi-for-coding', late, tools))
})

test('memory and checkpoint variance does not change the stable anchor or its key', () => {
  const now = new Date('2026-08-31T09:12:45.678Z')
  const bare = buildModelPrompt([], makeContext('Aria'), 'hi', null, { now })
  const loaded = buildModelPrompt(
    [],
    makeContext('Aria'),
    'hi',
    'Relevant memories:\n- the user prefers tea',
    { checkpointNotes: 'Working notes from an earlier incomplete run', now },
  )
  assert.deepEqual(bare[0], loaded[0])
  assert.equal(
    buildPromptCacheKey('m', bare, undefined),
    buildPromptCacheKey('m', loaded, undefined),
  )
})

test('the exact preparation clock rides in a trailing system message', () => {
  const conversation: StoredConversationMessage[] = [
    { content: 'earlier question', role: 'user', authorAgentId: null, authorAgentName: null },
  ]
  const messages = buildModelPrompt(
    conversation,
    makeContext('Aria'),
    'keep going',
    'Relevant memories:\n- a fact',
    {
      checkpointNotes: 'Working notes from an earlier incomplete run',
      now: new Date('2026-08-31T09:12:45.678Z'),
    },
  )

  assert.doesNotMatch(systemContent(messages), /Current date and time/)

  const timeIndex = messages.findIndex((message) =>
    (message.content ?? '').startsWith('Current date and time:'))
  const memoryIndex = messages.findIndex((message) =>
    (message.content ?? '').startsWith('Relevant memories:'))
  const noteIndex = messages.findIndex((message) =>
    (message.content ?? '').startsWith('Working notes'))
  const conversationIndex = messages.findIndex(
    (message) => message.content === 'earlier question',
  )

  const requestIndex = messages.findIndex((message) => message.content === 'keep going')

  assert.equal(messages[timeIndex]?.role, 'system')
  assert.ok(memoryIndex > conversationIndex, 'memory comes after the conversation window')
  assert.ok(timeIndex > memoryIndex, 'clock comes after the memory injection')
  assert.ok(timeIndex > noteIndex, 'clock comes after the checkpoint notes')
  assert.ok(timeIndex < requestIndex, 'clock precedes the request')
  // With no zone the run keeps UTC, and the exact instant is kept beside the wall clock.
  assert.match(messages[timeIndex]?.content ?? '',
    /^Current date and time: Monday 31 August 2026, 09:12 UTC; exactly 2026-08-31T09:12:45\.678Z, at run preparation\./)
  assert.doesNotMatch(messages[timeIndex]?.content ?? '', /09:00:00/)
})

test('an empty prompt never appends an empty trailing user turn', () => {
  const conversation: StoredConversationMessage[] = [
    {
      content: '',
      role: 'user',
      authorAgentId: null,
      authorAgentName: null,
      attachmentNote: '[attached: photo.jpg (image/jpeg, 200 KB, id=att-2)]',
    },
  ]

  const messages = buildModelPrompt(conversation, makeContext('Aria'), '', null)
  assert.equal(messages.filter((message) => message.role === 'user').length, 1)
})

test('machine-reach facts ride behind the clock and never touch the anchor or its key', () => {
  const now = new Date('2026-09-23T19:12:00.000Z')
  const conversation: StoredConversationMessage[] = [
    { content: 'open the site again', role: 'user', authorAgentId: null, authorAgentName: null },
  ]
  const bare = buildModelPrompt(conversation, makeContext('Aria'), 'open the site again', null, { now })
  const variants = [
    {
      executorLabel: null,
      kind: 'bound' as const,
      leaseExpiresAt: new Date('2026-09-23T21:40:00.000Z'),
      servers: ['kelpie'],
    },
    { kind: 'refused' as const, reason: 'actor_not_holder' as const },
    { kind: 'unbound' as const },
  ]
  for (const executorReach of variants) {
    const messages = buildModelPrompt(conversation, makeContext('Aria'), 'open the site again', null, {
      executorReach,
      now,
    })
    assert.deepEqual(messages[0], bare[0], executorReach.kind)
    assert.equal(buildPromptCacheKey('m', messages, undefined), buildPromptCacheKey('m', bare, undefined))
    assert.doesNotMatch(systemContent(messages), /machine tools|executor_mcp_tools/)

    const timeIndex = messages.findIndex((message) =>
      (message.content ?? '').startsWith('Current date and time:'))
    const factsIndex = messages.findIndex((message) =>
      /machine tools this turn|programs on the person's machine/.test(message.content ?? ''))
    const conversationIndex = messages.findIndex((message) => message.content === 'open the site again')
    assert.equal(messages[factsIndex]?.role, 'user', executorReach.kind)
    assert.equal(factsIndex, timeIndex + 1, 'the facts come straight after the clock')
    assert.ok(factsIndex < conversationIndex, 'and before the request they are about')
  }
  assert.equal(
    buildModelPrompt(conversation, makeContext('Aria'), 'open the site again', null, { executorReach: null, now })
      .length,
    bare.length,
    'no facts, no message',
  )
})

// A turn's thread label opens its first line (docs/standards/reply-threads.md
// → "Reply threads (#233)"), ahead of everything the prompt adds to it.
test('the thread label opens a turn, ahead of an author name and an attachment note', () => {
  const conversation: StoredConversationMessage[] = [
    { content: '', role: 'user', threadLabel: '[#a3f9c1]',
      attachmentNote: '[attached: receipts.png (image/png, 80 KB, id=att-3)]' },
    { content: 'have a look', role: 'user', threadLabel: '[in #a3f9c1]',
      attachmentNote: '[attached: spec.pdf (application/pdf, 40 KB, id=att-9)]' },
    { content: 'The migration is still pending.', role: 'assistant', threadLabel: '[in #a3f9c1]',
      authorAgentId: OTHER_AGENT_ID, authorAgentName: 'Boron' },
    { content: 'I checked the deploy.', role: 'assistant', threadLabel: '[#b7e2d4]', authorAgentId: ACTING_AGENT_ID },
  ]
  const messages = buildModelPrompt(conversation, makeContext('Aria'), 'what next?', null)
  assert.deepEqual(messages.slice(1, 5).map((message) => message.content), [
    '[#a3f9c1] [attached: receipts.png (image/png, 80 KB, id=att-3)]',
    '[in #a3f9c1] have a look\n[attached: spec.pdf (application/pdf, 40 KB, id=att-9)]',
    '[in #a3f9c1] Boron: The migration is still pending.',
    '[#b7e2d4] I checked the deploy.',
  ])
})

test('the request is found by its raw content and labelled alike whether it is kept or appended', () => {
  const trigger = { id: 'c0ffee11-0000-4000-8000-000000000003', rootMessageId: 'a3f9c1d2-0000-4000-8000-000000000001' }
  const earlier: StoredConversationMessage = { content: 'Here are the receipts.', role: 'user', threadLabel: '[#a3f9c1]' }
  const asked: StoredConversationMessage = { content: 'Sort them.', role: 'user', threadLabel: '[in #a3f9c1]' }

  // In the window as its last turn: matched on what the person wrote, so it is
  // not appended a second time.
  const kept = buildModelPrompt([earlier, asked], makeContext('Aria'), 'Sort them.', null, { trigger })
  assert.equal(kept.filter((message) => message.role === 'user' && message.content?.endsWith('Sort them.')).length, 1)
  assert.equal(kept.at(-1)?.content, '[in #a3f9c1] Sort them.')

  // Not in the window: appended from the prompt with the same label.
  const appended = buildModelPrompt([earlier], makeContext('Aria'), 'Sort them.', null, { trigger })
  assert.equal(appended.at(-1)?.content, '[in #a3f9c1] Sort them.')
  assert.equal(appended.filter((message) => message.role === 'user').length, 2)

  // A top-level request carries its own token.
  const topLevel = buildModelPrompt([], makeContext('Aria'), 'Sort them.', null, {
    trigger: { id: trigger.id, rootMessageId: null },
  })
  assert.equal(topLevel.at(-1)?.content, '[#c0ffee] Sort them.')
})
