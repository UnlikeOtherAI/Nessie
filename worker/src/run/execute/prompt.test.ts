import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildPromptCacheKey,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import { buildModelPrompt, buildModelPromptLayout, promptCacheMarkers } from './prompt.js'
import { finalizeProvenancedProviderInput } from './provenanced-provider-input.js'
import type { RunContext, StoredConversationMessage } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'

const ACTING_AGENT_ID = '00000000-0000-0000-0000-00000000000a'
const OTHER_AGENT_ID = '00000000-0000-0000-0000-00000000000b'

const makeContext = (name: string, id: string = ACTING_AGENT_ID): RunContext => ({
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

const systemContent = (messages: ProviderMessage[]): string => {
  const system = messages.find((message) => message.role === 'system')
  assert.ok(system, 'expected a system message')
  return system.content ?? ''
}

test('acting agent is told its own name in the system prompt', () => {
  const messages = buildModelPrompt([], makeContext('Aria'), 'hi', null)
  assert.match(systemContent(messages), /^You are Aria\./)
})

test('the PA gets a compact integration doorway instead of every setup guide', () => {
  const without = systemContent(buildModelPrompt([], makeContext('Assistant'), 'ahoj', null))
  const withGuide = systemContent(buildModelPrompt([], makeContext('Assistant'), 'help wiv email', null, {
    hasIntegrationGuide: true,
  }))
  assert.match(withGuide, /tool_catalog to inspect available capabilities/)
  assert.match(withGuide, /Explore relevant guides/)
  assert.doesNotMatch(without, /tool_catalog to inspect/)
  assert.doesNotMatch(withGuide, /Microsoft native mail currently imports/)
  assert.ok(withGuide.length - without.length < 800)
})

test('prompt source adapters cover every ordered provider component', () => {
  const messages = buildModelPrompt([], makeContext('Aria'), 'hi', 'remember this', {
    approvalInstruction: 'The approved action is ready.',
    checkpointNotes: 'Resume only after checking the saved state.',
    emailConversation: 'Inbound mail: a user asked for an update.',
  })
  assert.equal(finalizeProvenancedProviderInput(messages).kind, 'ready')
})

test('the agent’s speaking style lands in the system prompt, once', () => {
  const context = makeContext('Aria')
  const withStyle: RunContext = {
    ...context,
    agent: { ...context.agent, speakingStyle: 'Keep it short and skip the pleasantries.' },
  }
  const system = systemContent(buildModelPrompt([], withStyle, 'hi', null))
  assert.match(system, /How to talk to this person:/)
  assert.match(system, /personality\.md:/)
  assert.match(system, /skip the pleasantries/)
  assert.equal(system.split('How to talk to this person:').length - 1, 1)
})

test('code-owned core is labelled and follows the platform instructions', () => {
  const context = makeContext('Aria')
  context.agent.systemPrompt = 'Investigate carefully.'
  context.agent.speakingStyle = 'Be candid.'

  const system = systemContent(buildModelPrompt([], context, 'hi', null))
  assert.match(system, /AGENTS\.md:\nInvestigate carefully\./)
  assert.match(system, /personality\.md:/)
  assert.ok(system.indexOf('You have access to tools.') < system.indexOf('AGENTS.md:'))
})

test('an agent with no speaking style carries no block at all', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null))
  assert.doesNotMatch(system, /How to talk to this person/)
})

test('the system prompt tells the agent to link to tool-sourced locations, not describe them', () => {
  const messages = buildModelPrompt([], makeContext('Aria'), 'hi', null)
  assert.match(systemContent(messages), /Link to the resource itself using the link returned by its lookup tool/)
  assert.match(systemContent(messages), /use nessie_link with the returned name and identifiers/)
  assert.match(systemContent(messages), /Use names and clickable links, not IDs or GUIDs, unless the person asks/)
})

test('an agent with card_post receives the compact secret-form instruction', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    hasCardTool: true,
  }))
  assert.match(system, /Never ask for, repeat, or put a secret in chat/)
  // The instruction has to name the thing an agent can DO, or it is only a
  // prohibition and no secret ever reaches Secrets.
  assert.match(system, /call card_post with a secret block/)
  assert.match(system, /vault_secret/)
})

// Where the setup prompt sent people before the admin moved: a personal
// account's page, the organisation's page and the tool list.
const RETIRED_SETUP_ADDRESSES = [
  /\/settings\/account\?tab=agents/,
  /\/settings\/organization\?tab=agents/,
  /\/agents\/tools/,
]

test('every agent can describe Browserbase setup, but only card_post can collect its masked key', () => {
  const noCard = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    hasCardTool: false,
  }))
  assert.match(noCard, /Browserbase account/)
  assert.match(noCard, /Your settings › Connected accounts › Browsers/)
  assert.match(noCard, /Admin › Company connections/)
  assert.match(noCard, /Admin › Advanced › Tool registry/)
  assert.match(noCard, /\/settings\/accounts\?tab=browsers/)
  assert.match(noCard, /\/admin\/connections/)
  assert.match(noCard, /\/admin\/advanced\/tools/)
  // The retired addresses resolve to nothing, so one printed beside the
  // current address would still send a person to a dead page.
  for (const retired of RETIRED_SETUP_ADDRESSES) assert.doesNotMatch(noCard, retired)
  assert.match(noCard, /cannot collect a Browserbase API key in this conversation/)
  assert.doesNotMatch(noCard, /destination\.kind` `browserbase_connection/)
  assert.doesNotMatch(noCard, /You can post an interactive card/)

  const withCard = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    hasBrowserLoginRequestTool: true,
    hasCardTool: true,
  }))
  assert.match(withCard, /destination\.kind` `browserbase_connection/)
  assert.match(withCard, /masked card secret field/)
  assert.match(withCard, /explicitly grant the named agent/)
  assert.match(withCard, /Only `browser_login_request` can request temporary personal browser access/)
  assert.match(withCard, /exact selected HTTPS origins for one task/)
  assert.match(withCard, /A `card_post` card or chat text cannot grant browser access/)
  for (const retired of RETIRED_SETUP_ADDRESSES) assert.doesNotMatch(withCard, retired)
})

test('a run holding the grant verb is not told, in its main prompt, that an owner must grant', () => {
  // The Designer's catalogue (a later system message) said "you grant it with
  // agent_tool_access_set"; this block, rendered for every agent without the
  // fact, said "an owner must explicitly grant … at the Tool registry" — and the
  // Designer quoted the refusal. Same facts, from the resolved toolset.
  const designer = systemContent(buildModelPrompt([], makeContext('Agent Designer'), 'hi', null, {
    canGrantBrowserTools: true,
    hasCardTool: true,
    ownToolsetFixed: true,
  }))
  assert.match(designer, /you grant to the named agent with `agent_tool_access_set`/)
  assert.match(designer, /The grant does not wait for the account/)
  assert.doesNotMatch(designer, /An owner must explicitly grant the named agent the browser tools/)
  // Its own toolset is the deployment's: nobody can enable `browser_login_request` on it.
  assert.match(designer, /not yours to request/)
  assert.doesNotMatch(designer, /enable `browser_login_request` at Admin › Advanced › Tool registry/)
})

test('an adopted temporary browser grant tells the successor to continue within its exact scope', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'continue', null, {
    temporaryBrowserAccess: {
      expiresAt: new Date('2026-09-07T13:00:00.000Z'),
      grantId: '00000000-0000-0000-0000-0000000000b1',
      origins: ['https://signin.example.test', 'https://app.example.test'],
    },
  }))

  assert.match(system, /Temporary private browser access is active for this exact run/)
  assert.match(system, /00000000-0000-0000-0000-0000000000b1/)
  assert.match(system, /https:\/\/signin\.example\.test, https:\/\/app\.example\.test/)
  assert.match(system, /2026-09-07T13:00:00\.000Z/)
  assert.match(system, /Do not call browser_login_request again for these approved origins/)
  assert.match(system, /outside this list or this grant has expired or been revoked/)
})

test('the provider boundary replaces bypassed secrets with a safe prefix and bullets', () => {
  const token = ['sk', 'live', '1234567890abcdefghijklmnop'].join('_')
  const messages = buildModelPrompt(
    [{
      authorAgentId: null,
      authorAgentName: null,
      content: `Use ${token}`,
      role: 'user',
    }],
    makeContext('Aria'),
    `Use ${token}`,
    `Relevant memory: ${token}`,
  )
  const serialized = JSON.stringify(messages)

  assert.doesNotMatch(serialized, /1234567890abcdefghijklmnop/)
  assert.match(serialized, new RegExp(`sk_live_${'•'.repeat(12)}`))
})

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

  const otherTurn = messages.find(
    (message) =>
      message.role === 'assistant' && message.content === 'Boron: The migration is still pending.',
  )
  assert.ok(otherTurn, 'other agent\'s turn should be prefixed with its name')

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

test('the research routing block rides in the system prompt when tools allow it', () => {
  const withResearch = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    routing: {
      hasDelegate: false,
      researchTools: new Set(['research_scope_start', 'research_scope_launch']),
      hasCardPost: true,
      hasWebSearch: true,
      isHandoffTurn: false,
    },
  })
  assert.match(systemContent(withResearch), /Research routing:/)

  const handoffTurn = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    routing: {
      hasDelegate: true,
      researchTools: new Set(['research_scope_start', 'research_scope_launch']),
      hasCardPost: true,
      hasWebSearch: true,
      isHandoffTurn: true,
    },
  })
  assert.doesNotMatch(systemContent(handoffTurn), /Research routing:/)

  // No routing facts supplied (e.g. a caller that does not assemble tools) is
  // simply no block — never a default suggestion.
  assert.doesNotMatch(systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null)), /Research routing:/)
})

test('the to-do facts block is structural and never copies the conversation into the system prompt', () => {
  const conversation: StoredConversationMessage[] = [
    {
      authorAgentId: null,
      authorAgentName: null,
      content: 'On va le faire à l\'arrache ce soir, frère.',
      role: 'user',
    },
  ]
  const messages = buildModelPrompt(conversation, makeContext('Aria'), conversation[0]?.content ?? '', null, {
    todoFacts: {
      activeTemplateCount: 1,
      activeTemplates: [{ id: 'template-1', name: 'Weekly check' }],
      openInstanceCount: 1,
      openInstances: [{ completedStepCount: 2, id: 'todo-1', stepCount: 4, title: 'This week' }],
      proposalDraftCount: 0,
      proposalDrafts: [],
    },
  })
  const system = systemContent(messages)

  assert.match(system, /To-do facts:/)
  assert.match(system, /templateId=template-1/)
  assert.match(system, /progress=2\/4/)
  assert.doesNotMatch(system, /à l'arrache/)
})

test('the documents home block names on-demand reads and only advertises writes when present', () => {
  const withDocuments = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    documents: {
      spaceId: '00000000-0000-0000-0000-0000000000d0',
      title: 'Aria — Documents',
      toolIds: new Set(['kb_list', 'kb_search', 'kb_page_read']),
    },
  })
  assert.match(systemContent(withDocuments), /Your documents:/)
  assert.match(systemContent(withDocuments), /00000000-0000-0000-0000-0000000000d0/)
  assert.match(systemContent(withDocuments), /Aria — Documents/)
  assert.match(systemContent(withDocuments), /kb_list/)
  assert.match(systemContent(withDocuments), /kb_search/)
  assert.match(systemContent(withDocuments), /kb_page_read/)
  assert.match(systemContent(withDocuments), /versionId and nextOffset/)
  assert.doesNotMatch(systemContent(withDocuments), /kb_document_compose/)
  assert.doesNotMatch(systemContent(withDocuments), /kb_document_edit/)

  const withWrites = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    documents: {
      spaceId: '00000000-0000-0000-0000-0000000000d0',
      title: 'Aria — Documents',
      toolIds: new Set(['kb_list', 'kb_search', 'kb_page_read', 'kb_document_compose', 'kb_document_edit']),
    },
  })
  assert.match(systemContent(withWrites), /kb_document_compose/)
  assert.match(systemContent(withWrites), /kb_document_edit/)
  assert.match(systemContent(withWrites), /AGENTS\.md and personality\.md/)

  const withoutTools = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    documents: {
      spaceId: '00000000-0000-0000-0000-0000000000d0',
      title: 'Aria — Documents',
      toolIds: new Set(),
    },
  })
  assert.doesNotMatch(systemContent(withoutTools), /Your documents:/)

  assert.doesNotMatch(
    systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null)),
    /Your documents:/,
  )
})

test('a delegated assignment remains beside the exact AGENTS.md and personality.md snapshot', () => {
  const context = makeContext('Aria')
  context.agent.parentAgentId = 'parent-agent'
  context.agent.systemPrompt = 'Work only on the delegated release audit.'
  context.agent.speakingStyle = 'This legacy column must not override the snapshot.'
  context.coreDocuments = [
    { markdown: 'Question assumptions and cite concrete evidence.', role: 'identity', versionId: 'v1' },
    { markdown: 'Be candid and concise.', role: 'working_rules', versionId: 'v2' },
  ]

  const system = systemContent(buildModelPrompt([], context, 'hi', null))
  assert.match(system, /Work only on the delegated release audit\./)
  assert.match(system, /AGENTS\.md:\nQuestion assumptions/)
  assert.match(system, /personality\.md:\nBe candid and concise\./)
  assert.doesNotMatch(system, /legacy column must not override/)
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
  assert.equal(messages[noteIndex]?.role, 'system')
  assert.ok(noteIndex > conversationIndex, 'notes must follow the conversation window')
  assert.ok(noteIndex < requestIndex, 'and precede the request they are about')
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

/**
 * The layout the whole cache rests on (docs/plans/2026-09-29-prepared-runs/
 * prompt-layout.md → "The prefix"): the anchor and the conversation are the
 * cross-run prefix, the run's own block follows, the delivery fact and the
 * request close it, and the breakpoints sit on the anchor, on the end of the
 * conversation and on the last message.
 */
test('the layout is anchor, conversation, the run’s own block, then the turn, with breakpoints on each prefix end', () => {
  const conversation: StoredConversationMessage[] = [
    { content: 'first question', role: 'user', authorAgentId: null, authorAgentName: null },
    { content: 'first answer', role: 'assistant', authorAgentId: ACTING_AGENT_ID, authorAgentName: 'Aria' },
  ]
  const layout = buildModelPromptLayout(conversation, makeContext('Aria'), 'second question', 'Recalled: tea', {
    now: new Date('2026-09-29T09:12:45.678Z'),
  })
  assert.deepEqual(layout.segments.map((segment) => [segment.id, segment.stability, segment.end - segment.start]), [
    ['anchor', 'prefix', 1],
    ['conversation', 'prefix', 2],
    ['run', 'run', 2],
    ['turn', 'turn', 2],
  ])
  assert.deepEqual(layout.cacheBreakpoints, [0, 2, 6])
  const markers = promptCacheMarkers(layout)
  assert.deepEqual(markers.map((message) => message.content), [layout.messages[0]!.content, 'first answer'])
  assert.equal(markers[1], layout.messages[2], 'a marker is the laid-out message itself, by identity')
})

test('two consecutive runs of a conversation open on identical bytes up to the last prefix breakpoint', () => {
  const opening: StoredConversationMessage[] = [
    { content: 'first question', role: 'user', authorAgentId: null, authorAgentName: null },
    { content: 'first answer', role: 'assistant', authorAgentId: ACTING_AGENT_ID, authorAgentName: 'Aria' },
  ]
  const first = buildModelPromptLayout(opening, makeContext('Aria'), 'second question', null, {
    now: new Date('2026-09-29T09:12:45.678Z'),
  })
  const second = buildModelPromptLayout(
    [
      ...opening,
      { content: 'second question', role: 'user', authorAgentId: null, authorAgentName: null },
      { content: 'second answer', role: 'assistant', authorAgentId: ACTING_AGENT_ID, authorAgentName: 'Aria' },
    ],
    makeContext('Aria'),
    'third question',
    'Recalled memories:\n- the user prefers tea',
    { checkpointNotes: 'Working notes from an earlier incomplete run', now: new Date('2026-09-29T11:00:00.000Z') },
  )
  const prefixEnd = first.cacheBreakpoints[1]!
  assert.equal(prefixEnd, 2)
  assert.deepEqual(
    JSON.stringify(second.messages.slice(0, prefixEnd + 1)),
    JSON.stringify(first.messages.slice(0, prefixEnd + 1)),
    'the earlier run’s prefix is a byte-identical prefix of the later run’s',
  )
  assert.equal(first.promptCacheKey('m', ['web_search']), second.promptCacheKey('m', ['web_search']))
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

test('the clock rides in a trailing system message, rounded down to the hour', () => {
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
  assert.match(messages[timeIndex]?.content ?? '', /2026-08-31T09:00:00\.000Z/)
  assert.doesNotMatch(messages[timeIndex]?.content ?? '', /09:12/)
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

test('the shared main prompt guides proportionate completion without a token rule', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null))
  assert.match(system, /perform the authorized work with the available tools before ending/)
  assert.match(system, /add detail when it helps the person act or when they ask for it/)
  assert.doesNotMatch(system, /output-token cap/)
})

test('every agent is told to report only what its tool calls returned, once', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null))
  const rule = 'Report only what your tool calls returned. Never say you started, ran or finished something you did not.'
  assert.equal(system.split(rule).length - 1, 1)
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
    assert.equal(messages[factsIndex]?.role, 'system', executorReach.kind)
    assert.match(messages[factsIndex]?.content ?? '',
      /^Executors are connected computers on which your assigned tools run commands and local apps\./)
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
