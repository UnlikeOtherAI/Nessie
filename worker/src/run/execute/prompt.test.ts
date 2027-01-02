import assert from 'node:assert/strict'
import test from 'node:test'
import { mapMessagesToResponses } from '@nessie/runtime'
import { AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION } from '@nessie/schemas'

import { AGENT_BEHAVIOR_INSTRUCTIONS, AGENT_REPLY_INSTRUCTIONS } from './agent-behavior-prompt.js'
import { buildModelPrompt } from './prompt.js'
import { finalizeProvenancedProviderInput, providerInputAdapterOf } from './provenanced-provider-input.js'
import type { RunContext } from './types.js'
import type { StoredConversationMessage } from './conversation-types.js'
import { ACTING_AGENT_ID, OTHER_AGENT_ID, makeContext, systemContent } from './prompt.fixture.js'

test('acting agent is told its own name in the system prompt', () => {
  const messages = buildModelPrompt([], makeContext('Aria'), 'hi', null)
  assert.match(systemContent(messages), /^You are Aria\./)
})

test('own-agent setup resolves the acting identity without a directory grant', () => {
  for (const id of [ACTING_AGENT_ID, OTHER_AGENT_ID]) {
    const system = systemContent(buildModelPrompt([], makeContext('CTO', id), 'Nastav si trigger', null))
    assert.ok(system.includes(`Your agent ID is ${id}.`))
    assert.ok(!system.includes(id === ACTING_AGENT_ID ? OTHER_AGENT_ID : ACTING_AGENT_ID))
  }
})

test('every agent gets the repeatable-work doorway without needing a to-do inventory', () => {
  const shared = makeContext('Researcher')
  const assistant = makeContext('Assistant')
  const helper = makeContext('Helper')
  assistant.agent.agentKind = 'personal_assistant'
  helper.agent.parentAgentId = shared.agent.id

  for (const context of [shared, assistant, helper]) {
    const messages = buildModelPrompt([], context, 'Zkontroluj další firmu', null)
    const system = systemContent(messages)
    assert.match(system, /Use available To-dos for repeatable multi-step work/)
    assert.match(system, /reuse or propose a template/)
    assert.match(system, /tick off only completed deliverables/)
    assert.doesNotMatch(system, /To-do facts:|templateId=|todoId=/)
    assert.equal(finalizeProvenancedProviderInput(messages).kind, 'ready')
  }
})

test('published skills add only a compact doorway when both readers are available', () => {
  const context = makeContext('Aria')
  for (const request of ['Nastav mi klienty', 'help wiv clients', 'Configure mes clients']) {
    const without = systemContent(buildModelPrompt([], context, request, null))
    const disabled = systemContent(buildModelPrompt([], context, request, null, { hasPlatformSkills: false }))
    const enabled = systemContent(buildModelPrompt([], context, request, null, { hasPlatformSkills: true }))
    assert.equal(disabled, without)
    assert.doesNotMatch(without, /skills_list|skill_read/)
    assert.match(enabled, /skills_list/)
    assert.match(enabled, /skill_read/)
    assert.match(enabled, /linked references only as needed/)
    assert.match(enabled, /Skills grant no permissions/)
    assert.match(enabled, /literal substring filter/)
    assert.match(enabled, /clear query and cursor/)
    assert.match(enabled, /meta.hasMore and meta.nextCursor even when data is empty/)
    assert.match(enabled, /If none is relevant, continue without unrelated reads/)
    assert.ok(enabled.length - without.length < 1_400, 'skill bodies must stay out of the system prompt')
  }
})

test('the PA gets a compact integration doorway instead of every setup guide', () => {
  const without = systemContent(buildModelPrompt([], makeContext('Assistant'), 'ahoj', null))
  const withGuide = systemContent(buildModelPrompt([], makeContext('Assistant'), 'help wiv email', null, {
    hasIntegrationGuide: true,
  }))
  assert.match(withGuide, /tool_catalog to find and load the operations a task needs/)
  assert.match(withGuide, /Call tools already shown directly/)
  assert.match(withGuide, /load it in one call/)
  assert.match(withGuide, /Explore relevant guides/)
  assert.doesNotMatch(without, /tool_catalog to find/)
  assert.doesNotMatch(withGuide, /Microsoft native mail currently imports/)
  assert.ok(withGuide.length - without.length < 800)
})

test('prompt source adapters cover every ordered provider component', () => {
  const messages = buildModelPrompt([], makeContext('Aria'), 'hi', 'remember this', {
    approvalInstruction: 'The approved action is ready.',
    checkpointNotes: 'Resume only after checking the saved state.',
    emailConversation: 'Inbound mail: a user asked for an update.',
  })
  const correspondence = messages.find(message => message.content === 'Inbound mail: a user asked for an update.')
  assert.ok(correspondence)
  assert.equal(correspondence.role, 'user')
  assert.equal(providerInputAdapterOf(correspondence), 'conversation_update')
  assert.equal(messages.at(-1)?.content, 'hi')
  assert.equal(finalizeProvenancedProviderInput(messages).kind, 'ready')
})

test('email correspondence stays source data on the Responses wire, with or without chat history', () => {
  const emailConversation = 'Our meeting starts at ten.'
  const histories: StoredConversationMessage[][] = [[], [{ role: 'user', content: 'Earlier meeting notes' }]]
  for (const history of histories) {
    const messages = buildModelPrompt(history, makeContext('Aria'), 'Summarize the mail', null, { emailConversation })
    const wire = mapMessagesToResponses(messages, { vision: false })
    assert.ok(!wire.instructions?.includes(emailConversation))
    assert.deepEqual(wire.input.filter(item => JSON.stringify(item).includes(emailConversation)), [
      { role: 'user', content: [{ type: 'input_text', text: emailConversation }] },
    ])
  }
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

test('human reference guidance covers shared, personal and delegated agents without stripping tool references', () => {
  for (const variant of ['shared', 'personal_assistant', 'delegated'] as const) {
    const context = makeContext('Aria')
    if (variant === 'personal_assistant') context.agent.agentKind = 'personal_assistant'
    if (variant === 'delegated') context.agent.parentAgentId = 'parent-agent'
    const event = 'Mailbox arrival: connectionId=opaque-connection; uidValidity=718484503; uid=173'
    const messages = buildModelPrompt([], context, 'Vyřiď nové zprávy', null, { emailConversation: event })
    const instruction = systemContent(messages)
    assert.equal(instruction.split(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION).length - 1, 1)
    assert.match(instruction, /email UIDs.*provider message or thread IDs/)
    assert.match(instruction, /subject or earlier chat is not a request to show it/)
    assert.ok(messages.some((message) => message.content === event), 'tools still need exact machine references')
  }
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

test('card-only replies are supported for shared and personal agents without requiring card_post', () => {
  for (const agentKind of ['shared', 'personal_assistant'] as const) {
    const context = makeContext('Assistant')
    context.agent.agentKind = agentKind
    for (const hasCardTool of [true, false]) {
      const system = systemContent(buildModelPrompt([], context, 'ukaž mail', null, { hasCardTool }))
      assert.match(system, /a self-contained card can deliver that result without another written reply/)
      assert.match(system, /A posted card is already a reply/)
      assert.match(system, /Add chat text only when it supplies missing context or a necessary next action/)
    }
  }
})

test('saved watches receive a silent completion protocol without forcing routine replies', () => {
  const context = makeContext('Assistant')
  context.agent.agentKind = 'personal_assistant'
  context.run.triggerId = 'saved-mail-watch'
  const messages = buildModelPrompt([], context, 'Zkontroluj mail, když nic není tak nepiš.', null)
  const allSystem = messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
  assert.match(allSystem, /system does not require a written reply/)
  assert.match(allSystem, /finish with just ✅: Nessie completes the run without posting that mark or a chat message/)
  assert.match(allSystem, /Report real failures or necessary next actions in words/)
  assert.doesNotMatch(allSystem, /say so in a line/)
  assert.doesNotMatch(buildModelPrompt([], makeContext('Assistant'), 'any new mail?', null)
    .map(message => message.content).join('\n'), /This run is saved trigger work/)
  const restarted = buildModelPrompt([], context, 'Try that saved check again.', null, { interactive: true })
  assert.doesNotMatch(restarted.map(message => message.content).join('\n'), /This run is saved trigger work/,
    'an interactive restart must not be told its completion mark will be suppressed')
})

// Where the setup prompt sent people before the admin moved: a personal
// account's page, the organisation's page and the tool list.
const RETIRED_SETUP_ADDRESSES = [
  /\/settings\/account\?tab=agents/,
  /\/settings\/organization\?tab=agents/,
  /\/agents\/tools/,
]

test('every agent points provider setup to instance superusers and never collects a Browserbase key', () => {
  for (const hasCardTool of [false, true]) {
    const prompt = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null, {
      hasCardTool, hasBrowserLoginRequestTool: true,
    }))
    assert.match(prompt, /one centrally managed Browserbase connection/)
    assert.match(prompt, /Only an instance superuser can configure it/)
    assert.match(prompt, /Never ask a person for a Browserbase key/)
    assert.match(prompt, /\/admin\/advanced\/browsers/)
    assert.match(prompt, /An organisation owner or admin grants browser tools/)
    assert.match(prompt, /Only `browser_login_request` can request temporary personal browser access/)
    assert.match(prompt, /A `card_post` card or chat text cannot grant browser access/)
    assert.doesNotMatch(prompt, /collect.*Browserbase|destination\.kind` `browserbase_connection/)
    for (const retired of RETIRED_SETUP_ADDRESSES) assert.doesNotMatch(prompt, retired)
  }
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
  assert.match(designer, /Grant browser tools to the named agent with `agent_tool_access_set`/)
  assert.match(designer, /The grant does not wait for the account/)
  assert.doesNotMatch(designer, /An owner must explicitly grant the named agent the browser tools/)
  // Its own toolset is the deployment's: nobody can enable `browser_login_request` on it.
  assert.match(designer, /not yours to request/)
  assert.doesNotMatch(designer, /enable `browser_login_request` at Admin › Advanced › Tool registry/)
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

test('the research routing block rides in the system prompt when tools allow it', () => {
  const withResearch = buildModelPrompt([], makeContext('Aria'), 'hi', null, {
    routing: {
      hasDelegate: false,
      researchTools: new Set(['research_scope_start', 'research_scope_launch']),
      hasCardPost: true,
      hasWebSearch: true,
      hasWebFetch: false,
      hasCapabilityUse: false,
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
      hasWebFetch: false,
      hasCapabilityUse: false,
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

  assert.doesNotMatch(system, /Weekly check|This week/)
  assert.match(system, /To-dos through/)
  const inventory = messages.find(message => message.role === 'user' && message.content?.startsWith('To-do facts:'))?.content ?? ''
  assert.match(inventory, /Weekly check/)
  assert.match(inventory, /templateId=template-1/)
  assert.match(inventory, /progress=2\/4/)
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

test('the shared main prompt guides proportionate completion without a token rule', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null))
  assert.match(system, /perform the authorized work with the available tools before ending/)
  // Length is the reply section's guidance, present once; no rule in code caps it.
  assert.equal(system.split(AGENT_REPLY_INSTRUCTIONS).length - 1, 1)
  assert.doesNotMatch(system, /output-token cap/)
})

test('every agent receives the tool-confirmed readiness rule once', () => {
  const system = systemContent(buildModelPrompt([], makeContext('Aria'), 'hi', null))
  const rule = 'Say something is done only when a tool result confirmed it. '
    + 'Work is ready or complete only when its required inputs, preparation and approvals are confirmed; '
    + 'saving a plan alone does not finish the work.'
  assert.equal(system.split(rule).length - 1, 1)
})

test('the anchor opens with how to work and closes with how to reply, after every tool block', () => {
  const context = makeContext('Aria')
  const system = systemContent(buildModelPrompt([], context, 'hi', null, {
    hasIntegrationGuide: true, hasCardTool: true, memory: { hasSave: true, hasSearch: true, hasRead: true },
  }))
  assert.ok(system.startsWith(['You are Aria.', ...AGENT_BEHAVIOR_INSTRUCTIONS].join('\n\n')),
    'the behaviour list opens the anchor, straight after the name')
  assert.ok(system.endsWith(`\n\n${AGENT_REPLY_INSTRUCTIONS}`), 'the reply instructions close it')
  assert.equal(system.split(AGENT_REPLY_INSTRUCTIONS).length - 1, 1)
  for (const block of [/tool_catalog to find/, /memory_save/, /Never ask for, repeat, or put a secret in chat/]) {
    const at = system.search(block)
    assert.ok(at > 0 && at < system.indexOf(AGENT_REPLY_INSTRUCTIONS), `${block} comes before the reply instructions`)
  }
  assert.ok(!AGENT_BEHAVIOR_INSTRUCTIONS.includes(AGENT_REPLY_INSTRUCTIONS))
  assert.ok(AGENT_REPLY_INSTRUCTIONS.includes(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION),
    'the identifier rule is part of how to reply')
  assert.ok(!AGENT_BEHAVIOR_INSTRUCTIONS.includes(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION))
  assert.doesNotMatch(AGENT_BEHAVIOR_INSTRUCTIONS.join('\n'), /How you reply:/)
})

test('a ticket.work prompt omits chat, Browserbase, specialist and spreadsheet boilerplate while keeping safety invariants', () => {
  const system = systemContent(buildModelPrompt([], makeContext('CTO'), 'Check ticket progress', null, {
    ticketWork: true,
    hasCardTool: true,
    hasBrowserLoginRequestTool: true,
    handoff: { hasHandoffTool: true },
    specialists: { hasDelegate: true, hasHistoryLookup: true, hasSpawnSubtask: true, hasSpecialistDelegate: true,
      hasSpecialistHire: true, hasSpecialistStatus: true },
    documents: { spaceId: 'space-1', title: 'CTO — Documents', toolIds: new Set(['kb_page_read', 'sheet_create']) },
  }))
  assert.doesNotMatch(system, /Browserbase/)
  assert.doesNotMatch(system, /Built-in specialists:/)
  assert.doesNotMatch(system, /mail_present/)
  assert.doesNotMatch(system, /Before charging money/)
  assert.doesNotMatch(system, /sheet_create/)
  assert.doesNotMatch(system, /How you reply:/)
  assert.match(system, /Never invent a tool result/)
  assert.match(system, /Never ask for, repeat, or put a secret in chat/)
  assert.match(system, /Home space `space-1` \(CTO — Documents\)/)
})

test('a run hears its credit cap as advice, never as a limit, and an uncapped run hears nothing', () => {
  const context = makeContext('Aria')
  const contentOf = (messages: ReturnType<typeof buildModelPrompt>) =>
    messages.map((message) => typeof message.content === 'string' ? message.content : '').join('\n')
  const capped = contentOf(buildModelPrompt([], context, 'Udělej rešerši trhu', null, { creditCap: '2.5' }))
  assert.match(capped, /stay within about 2\.5 credits/)
  assert.match(capped, /guidance, not a limit/)
  assert.match(capped, /finish the work/)
  const uncapped = contentOf(buildModelPrompt([], context, 'Udělej rešerši trhu', null))
  assert.doesNotMatch(uncapped, /credits/)
})
