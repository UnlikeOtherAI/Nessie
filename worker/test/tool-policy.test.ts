import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BUILTIN_TOOL_DEFINITIONS,
  BUILTIN_TOOL_IDS,
  CALL_START_TOOL_ID,
  CLOUD_BROWSER_TOOL_IDS,
  MEETING_LINK_CREATE_TOOL_ID,
  type BuiltinToolDefinition,
} from '@nessie/runtime'
import {
  authorizeToolCall,
  PA_PRESENCE_PRIVATE_READ_TOOL_IDS,
  resolveAgentTools,
} from '../src/run/tool-policy.js'

const definitions = [
  {
    description: 'Search the web.',
    id: 'web_search',
    summary: 'Search the web.',
    label: 'Web search',
    parameters: { properties: {}, type: 'object' },
    safe: true,
  },
  {
    description: 'Spawn a delegated agent.',
    id: 'spawn_subtask',
    summary: 'Spawn a delegated agent.',
    label: 'Spawn subtask',
    parameters: { properties: {}, type: 'object' },
    safe: false,
  },
  {
    description: 'Send a message as the current user.',
    id: 'send_message',
    summary: 'Send a message as the current user.',
    label: 'Send message',
    parameters: { properties: {}, type: 'object' },
    requiresExplicitGrant: true,
    safe: false,
  },
] satisfies BuiltinToolDefinition[]

test('resolveAgentTools does not let agent policy allow ungranted tools', () => {
  const resolved = resolveAgentTools(
    new Set(['web_search']),
    definitions,
    { spawn_subtask: true },
    null,
    'shared',
  )

  assert.deepEqual([...resolved.allowedIds].sort(), ['web_search'])
})

test('resolveAgentTools lets agent policy deny a granted tool', () => {
  const resolved = resolveAgentTools(
    new Set(['spawn_subtask', 'web_search']),
    definitions,
    { web_search: false },
    null,
    'shared',
  )

  assert.deepEqual([...resolved.allowedIds], ['spawn_subtask'])
})

test('resolveAgentTools exposes a granted message send tool to a shared agent', () => {
  const resolved = resolveAgentTools(
    new Set(['web_search', 'send_message']),
    definitions,
    { send_message: true },
    null,
    'shared',
  )

  assert.deepEqual([...resolved.allowedIds].sort(), ['send_message', 'web_search'])
})

test('resolveAgentTools grants personal-assistant-only tools to the personal assistant', () => {
  const resolved = resolveAgentTools(
    new Set(['web_search', 'send_message']),
    definitions,
    { send_message: true },
    null,
    'personal_assistant',
  )

  assert.deepEqual([...resolved.allowedIds].sort(), ['send_message', 'web_search'])
})

test('a PA presence withholds owner-scoped reads and communication mutations', () => {
  const presenceDefinitions = [
    ...definitions,
    ...['team_search', 'kb_search', 'kb_page_activity', 'message_edit', 'message_delete', 'react'].map((id) => ({
      description: id,
      id,
      label: id,
      parameters: { properties: {}, type: 'object' as const },
      safe: false,
    })),
  ] satisfies BuiltinToolDefinition[]
  const resolved = resolveAgentTools(
    new Set(presenceDefinitions.map((tool) => tool.id)),
    presenceDefinitions,
    null,
    null,
    'personal_assistant',
    { isPersonalAssistantPresence: true },
  )

  for (const withheld of [
    'send_message',
    'team_search',
    'kb_search',
    'kb_page_activity',
    'message_edit',
    'message_delete',
    'react',
  ]) {
    assert.equal(resolved.allowedIds.has(withheld), false, `${withheld} must be withheld`)
  }
  assert.equal(resolved.allowedIds.has('web_search'), true)
})

test('authorizeToolCall reports structured denial reasons', () => {
  assert.deepEqual(
    authorizeToolCall('web_search', new Set(['web_search']), definitions, { web_search: false }, null, 'shared'),
    { allowed: false, reason: 'agent_policy_denied' },
  )
  assert.deepEqual(
    authorizeToolCall('agent_specialist_delegate', new Set(['agent_specialist_delegate']),
      BUILTIN_TOOL_DEFINITIONS, null, 'parent-1', 'shared'),
    { allowed: false, reason: 'parent_agent_subtask_denied' },
  )
  assert.deepEqual(
    authorizeToolCall('spawn_subtask', new Set(['spawn_subtask']), definitions, null, 'parent-1', 'shared'),
    { allowed: true },
  )
  assert.deepEqual(
    authorizeToolCall('web_search', new Set(), definitions, null, null, 'shared'),
    { allowed: false, reason: 'tool_not_granted' },
  )
  assert.deepEqual(
    authorizeToolCall('missing_tool', new Set(['missing_tool']), definitions, null, null, 'shared'),
    { allowed: false, reason: 'unknown_tool' },
  )
})

test('one cloud-browser grant covers every cloud-browser verb, and its absence refuses them all', () => {
  const verbs = BUILTIN_TOOL_DEFINITIONS.filter((tool) =>
    (CLOUD_BROWSER_TOOL_IDS as readonly string[]).includes(tool.id))
  assert.ok(verbs.length >= 6)
  const granted = new Set(verbs.map((tool) => tool.id))
  for (const verb of verbs) {
    assert.deepEqual(
      authorizeToolCall(verb.id, granted, BUILTIN_TOOL_DEFINITIONS,
        { browser_open: true }, null, 'shared', { liveRequester: true }),
      { allowed: true },
      verb.id,
    )
    // A verb's own key grants nothing without the browser grant.
    const policy = { [verb.id]: true, browser_open: false }
    assert.equal(
      authorizeToolCall(verb.id, granted, BUILTIN_TOOL_DEFINITIONS,
        policy, null, 'shared', { liveRequester: true }).allowed,
      false,
      verb.id,
    )
  }
})

test('authorizeToolCall allows a granted message send tool for a shared agent', () => {
  assert.deepEqual(
    authorizeToolCall(
      'send_message', new Set(['send_message']), definitions, { send_message: true }, null, 'shared',
    ),
    { allowed: true },
  )
  assert.deepEqual(
    authorizeToolCall(
      'send_message', new Set(['send_message']), definitions, { send_message: true }, null, 'personal_assistant',
    ),
    { allowed: true },
  )
})

test('every PA_PRESENCE_PRIVATE_READ_TOOL_IDS entry names a real builtin tool', () => {
  for (const toolId of PA_PRESENCE_PRIVATE_READ_TOOL_IDS) {
    assert.ok(
      BUILTIN_TOOL_IDS.has(toolId),
      `${toolId} in PA_PRESENCE_PRIVATE_READ_TOOL_IDS does not match any BUILTIN_TOOL_IDS entry`,
    )
  }
})

test('meeting link and call start tools are PA-only without an explicit grant', () => {
  const callToolIds = [CALL_START_TOOL_ID, MEETING_LINK_CREATE_TOOL_ID]
  const callTools = BUILTIN_TOOL_DEFINITIONS.filter((tool) => callToolIds.includes(tool.id))
  const shared = resolveAgentTools(
    new Set(callToolIds),
    BUILTIN_TOOL_DEFINITIONS,
    null,
    null,
    'shared',
  )

  assert.deepEqual(callTools.map((tool) => tool.id).sort(), callToolIds.sort())
  for (const tool of callTools) {
    assert.equal(tool.personalAssistantOnly, true)
    assert.notEqual(tool.requiresExplicitGrant, true)
    assert.deepEqual(
      authorizeToolCall(tool.id, new Set([tool.id]), BUILTIN_TOOL_DEFINITIONS, null, null, 'shared'),
      { allowed: false, reason: 'personal_assistant_only' },
    )
    assert.equal(shared.allowedIds.has(tool.id), false)
  }
})

test('the Personal Assistant automatically holds eligible builtins, while protected grants stay explicit', () => {
  const allIds = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
  // A policy that switches everything off and grants nothing.
  const denyAll = Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, false]))
  const resolved = resolveAgentTools(allIds, BUILTIN_TOOL_DEFINITIONS, denyAll, null, 'personal_assistant')

  for (const tool of BUILTIN_TOOL_DEFINITIONS) {
    const held = resolved.allowedIds.has(tool.id)
    if (tool.identityDelegatedOnly || tool.sharedAgentOnly || tool.requiresPersonalAssistantGrant) {
      assert.equal(held, false, `${tool.id} is outside the automatic Personal Assistant grant`)
    } else if (tool.requiresLiveRequester) {
      // Standing work waits for a person's own turn on every arm.
      assert.equal(held, false, `${tool.id} needs a live requester`)
    } else {
      assert.equal(held, true, `the Personal Assistant must hold ${tool.id}`)
    }
  }
  // A live turn opens eligible standing work, but cannot replace an explicit protected grant.
  const live = resolveAgentTools(allIds, BUILTIN_TOOL_DEFINITIONS, denyAll, null, 'personal_assistant', {
    liveRequester: true,
  })
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((candidate) => candidate.requiresLiveRequester)) {
    assert.equal(live.allowedIds.has(tool.id),
      !tool.identityDelegatedOnly && !tool.sharedAgentOnly && !tool.requiresPersonalAssistantGrant, tool.id)
  }
})

test('the Personal Assistant needs no explicit allow and ignores a stored deny', () => {
  for (const toolId of ['ticket_board_create', 'ticket_create', 'gmail_search', 'browser_open', 'send_message']) {
    assert.deepEqual(
      authorizeToolCall(toolId, new Set([toolId]), BUILTIN_TOOL_DEFINITIONS, { [toolId]: false }, null, 'personal_assistant'),
      { allowed: true },
      toolId,
    )
  }
  // An ordinary agent is unchanged: explicit tools wait for their allow, and
  // a deny still denies.
  assert.deepEqual(
    authorizeToolCall('gmail_search', new Set(['gmail_search']), BUILTIN_TOOL_DEFINITIONS, null, null, 'shared'),
    { allowed: false, reason: 'tool_not_granted' },
  )
  assert.deepEqual(
    authorizeToolCall('web_search', new Set(['web_search']), BUILTIN_TOOL_DEFINITIONS, { web_search: false }, null, 'shared'),
    { allowed: false, reason: 'agent_policy_denied' },
  )
})

test('the Personal Assistant is still bounded by structure, not policy', () => {
  // The organisation's registry switch.
  assert.deepEqual(
    authorizeToolCall('ticket_create', new Set(), BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant'),
    { allowed: false, reason: 'tool_not_granted' },
  )
  // A specialist's verb, and an ordinary agent's own verb even when allowed.
  assert.deepEqual(
    authorizeToolCall('agent_create', new Set(['agent_create']), BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant'),
    { allowed: false, reason: 'personal_assistant_only' },
  )
  assert.deepEqual(
    authorizeToolCall(
      'agent_peer_delegate',
      new Set(['agent_peer_delegate']),
      BUILTIN_TOOL_DEFINITIONS,
      { agent_peer_delegate: true },
      null,
      'personal_assistant',
    ),
    { allowed: false, reason: 'shared_agent_only' },
  )
  // A presence in a shared room keeps the owner-scoped tools out.
  const presence = resolveAgentTools(
    new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id)),
    BUILTIN_TOOL_DEFINITIONS,
    null,
    null,
    'personal_assistant',
    { isPersonalAssistantPresence: true },
  )
  assert.equal(presence.allowedIds.has('send_message'), false)
  assert.equal(presence.allowedIds.has('ticket_create'), false)
})

test('a PA presence acts for its principal, so it gains none of the explicit-grant tools', () => {
  // Anyone in the room may be the one asking, while the tools would act on
  // the principal's own Google account, mailboxes and signed-in browser.
  const all = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
  const presence = (policy: Record<string, boolean> | null) => resolveAgentTools(
    all, BUILTIN_TOOL_DEFINITIONS, policy, null, 'personal_assistant', { isPersonalAssistantPresence: true },
  )
  const withheld = ['calendar_event_respond', 'gmail_organise', 'gmail_search', 'mailbox_read', 'browser_open']
  for (const toolId of withheld) {
    assert.equal(presence(null).allowedIds.has(toolId), false, toolId)
  }
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((candidate) => candidate.requiresExplicitGrant)) {
    assert.equal(presence(null).allowedIds.has(tool.id), false, tool.id)
  }
  // Exactly as before: an explicit per-agent allow still reaches a presence…
  assert.equal(presence({ gmail_search: true }).allowedIds.has('gmail_search'), true)
  // …and the PA in its own conversation holds them all without one.
  const own = resolveAgentTools(all, BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant')
  for (const toolId of withheld) assert.equal(own.allowedIds.has(toolId), true, toolId)
})
