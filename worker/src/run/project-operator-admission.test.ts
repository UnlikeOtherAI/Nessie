import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  BUILTIN_TOOL_IDS,
  findProtectedExplicitToolPolicyKeys,
  PROJECT_CREATOR_CAPABILITY_ID,
  PROJECT_CREATOR_TOOL_IDS,
  PROJECT_OPERATOR_CAPABILITY_ID,
  PROJECT_OPERATOR_TOOL_IDS,
  RESEARCH_SEARCH,
  SYSTEM_TOOL_DEFINITIONS,
} from '@nessie/runtime'
import { RETAINED_IMPORT_TOOL_OPERATIONS, TICKET_WORK_PURPOSE } from '@nessie/schemas'

import {
  admittedProjectOperatorToolIds,
  isLiveRequesterRun,
  isLiveRequesterTurn,
  isPersonsOwnTurn,
  liveTurnDenialMessage,
  OWN_TRIGGER_TOOL_IDS,
  ownTriggerRefusal,
  PROJECT_OPERATOR_LIVE_TURN_REFUSAL,
  projectCreatorRefusal,
  projectOperatorRefusal,
  type LiveRequesterRunFacts,
  type ProjectOperatorFacts,
  type RequesterMessage,
} from './project-operator-admission.js'
import { authorizeToolCall, resolveAgentTools } from './tool-policy.js'

/**
 * The project-operator arm, pinned without a database: which runs are a live
 * requester's, which turns are the person's own, what the grant opens, and
 * that the gate admits operator verbs on that arm alone. The live-row half —
 * each verb acting as the requester, each refused shape through the real
 * loader — is `worker/test/db/project-operator.test.ts`.
 */

const PERSON = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const THREAD = '00000000-0000-4000-8000-0000000000f1'
const MESSAGE = '00000000-0000-4000-8000-0000000000e1'

// A person's own turn with an ordinary shared agent in a project room.
const live: LiveRequesterRunFacts = {
  actorId: PERSON,
  actorType: 'user',
  agentKind: 'shared',
  channel: { dmKey: null, systemChannelType: null },
  effectiveUserId: null,
  interactive: true,
  parentAgentId: null,
  purpose: undefined,
  systemManaged: false,
  systemSlug: null,
}

test('a person\'s own turn in a project room is a live-requester run', () => {
  assert.equal(isLiveRequesterRun(live), true)
  // The run may carry the person as its effective user, as a stamped wake does.
  assert.equal(isLiveRequesterRun({ ...live, effectiveUserId: PERSON }), true)
})

test('no unattended or borrowed run is a live-requester run', () => {
  const refused: Array<[string, Partial<LiveRequesterRunFacts>]> = [
    // A trigger fire acts as the agent, not a person.
    ['a trigger fire', { actorType: 'agent', actorId: '00000000-0000-4000-8000-0000000000aa' }],
    // A scheduled fire reconstructs its creator as the effective user, but
    // nobody is there: it is never interactive.
    ['a scheduled fire', { actorType: 'agent', effectiveUserId: PERSON, interactive: false }],
    ['a worker continuation of a long turn', { interactive: false }],
    ['ticket work', { purpose: TICKET_WORK_PURPOSE }],
    ['a peer delegation', { purpose: 'agent.peer_delegation' }],
    ['channel-policy work', { purpose: 'channel.policy' }],
    ['a global-agent brief', { purpose: 'global_agent.brief' }],
    ['another person\'s identity riding along', { effectiveUserId: OTHER }],
    ['the Personal Assistant', { agentKind: 'personal_assistant' }],
    ['a system-managed agent', { systemManaged: true }],
    ['a global agent', { systemSlug: 'agent-designer' }],
    ['a spawned child', { parentAgentId: '00000000-0000-4000-8000-0000000000bb' }],
    ['a system conversation', { channel: { systemChannelType: 'system_agent' } }],
    ['a direct message', { channel: { dmKey: 'dm:a:b' } }],
  ]
  for (const [name, override] of refused) {
    assert.equal(isLiveRequesterRun({ ...live, ...override }), false, name)
  }
})

const composed = (overrides: Partial<RequesterMessage> = {}): RequesterMessage => ({
  deletedAt: null,
  id: MESSAGE,
  metadata: { authorship: 'person' },
  role: 'user',
  threadId: THREAD,
  userId: PERSON,
  ...overrides,
})
const firstRun = { continuationOfRunId: null, restartOfRunId: null, triggerMessageId: MESSAGE }
const turn = (overrides: Partial<Parameters<typeof isPersonsOwnTurn>[0]> = {}) => isPersonsOwnTurn({
  actorId: PERSON,
  messageId: MESSAGE,
  messages: [composed()],
  run: firstRun,
  threadId: THREAD,
  ...overrides,
})

test('a turn is the person\'s own only when every message it answers is theirs, and any replay was their press', () => {
  assert.equal(turn(), true)
  const BATCHED = '00000000-0000-4000-8000-0000000000e2'
  const refused: Array<[string, Partial<Parameters<typeof isPersonsOwnTurn>[0]>]> = [
    // A Restart of a webhook, cron or ticket-work run replays its kickoff.
    ['a replayed server kickoff', { messages: [composed({ metadata: {}, role: 'system', userId: null })] }],
    // A Restart or Continue by B of A's run: B is the actor, A wrote the input.
    ['somebody else\'s message replayed', { messages: [composed({ userId: OTHER })] }],
    ['a relayed post', { messages: [composed({ metadata: { delegatedByAgentId: 'pa' } })] }],
    ['a deleted message', { messages: [composed({ deletedAt: new Date() })] }],
    ['a message from another conversation', { messages: [composed({ threadId: 'another-thread' })] }],
    ['a job naming a message the run was not started on', { run: { ...firstRun, triggerMessageId: BATCHED } }],
    ['no run row', { run: null }],
    // A card or approval somebody else answered resumes as the parked actor.
    ['a continuation somebody else pressed', {
      resumedByUserId: OTHER, run: { ...firstRun, continuationOfRunId: 'parked' },
    }],
    ['a continuation that names no presser', { run: { ...firstRun, continuationOfRunId: 'parked' } }],
    ['a restart that names no presser', { run: { ...firstRun, restartOfRunId: 'failed' } }],
    // A drain takes the latest person's actor and folds in others' messages.
    ['a drain that folded in another member\'s message', {
      batchMessageIds: [BATCHED, MESSAGE],
      messages: [composed(), composed({ id: BATCHED, userId: OTHER })],
    }],
    ['a drain whose batch does not include its own trigger', { batchMessageIds: [BATCHED] }],
  ]
  for (const [name, override] of refused) assert.equal(turn(override), false, name)
  // The person's own press of their own turn is theirs, and so is a drain of theirs.
  assert.equal(turn({ resumedByUserId: PERSON, run: { ...firstRun, continuationOfRunId: 'parked' } }), true)
  assert.equal(turn({ resumedByUserId: PERSON, run: { ...firstRun, restartOfRunId: 'failed' } }), true)
  assert.equal(turn({
    batchMessageIds: [BATCHED, MESSAGE],
    messages: [composed(), composed({ id: BATCHED })],
  }), true)
})

// Facts as the loader returns them, for a bound CTO in #eng of a real project.
const facts = (overrides: Partial<ProjectOperatorFacts> = {}): ProjectOperatorFacts => ({
  agent: {
    agentKind: 'shared', parentAgentId: null, systemManaged: false, systemSlug: null,
    toolPolicy: { [PROJECT_OPERATOR_CAPABILITY_ID]: true },
  },
  bindings: 1,
  capabilityEnabled: true,
  creatorCapabilityEnabled: true,
  channel: {
    archivedAt: null, deletedAt: null, dmKey: null, projectId: 'project', systemChannelType: null, type: 'standard',
    project: { channelRoot: false, deletedAt: null },
  },
  input: {
    actorId: PERSON, actorType: 'user', agentId: 'cto', channelId: 'eng', interactive: true, messageId: MESSAGE,
    organizationId: 'org', runId: 'run', threadId: THREAD,
  },
  messages: [composed()],
  run: firstRun,
  ...overrides,
}) as ProjectOperatorFacts

test('the arm opens on a live person\'s own turn in a bound project room, and names why it stays shut', () => {
  assert.equal(projectOperatorRefusal(facts()), null)
  const base = facts()
  const channel = base.channel!
  const refused: Array<[string, Partial<ProjectOperatorFacts>, string]> = [
    ['no grant', { agent: { ...base.agent!, toolPolicy: {} } }, 'no_grant'],
    ['a revoked grant', { agent: { ...base.agent!, toolPolicy: { [PROJECT_OPERATOR_CAPABILITY_ID]: false } } }, 'no_grant'],
    ['switched off for the organisation', { capabilityEnabled: false }, 'switched_off'],
    ['a worker continuation', { input: { ...base.input, interactive: false } }, 'not_a_live_turn'],
    ['an organisation-wide channel', {
      channel: { ...channel, project: { channelRoot: true, deletedAt: null } },
    }, 'not_a_project_room'],
    ['an archived channel', { channel: { ...channel, archivedAt: new Date() } }, 'not_a_project_room'],
    ['a deleted project', { channel: { ...channel, project: { channelRoot: false, deletedAt: new Date() } } }, 'not_a_project_room'],
    ['a direct-message type', { channel: { ...channel, type: 'dm' } }, 'not_a_project_room'],
    ['a system conversation', { channel: { ...channel, systemChannelType: 'system_agent' } }, 'not_a_project_room'],
    ['a direct message', { channel: { ...channel, dmKey: 'dm:a:b' } }, 'not_a_project_room'],
    ['not bound', { bindings: 0 }, 'not_bound'],
    [
      'somebody else\'s replayed message',
      { messages: [composed({ userId: OTHER })] as ProjectOperatorFacts['messages'] },
      'not_the_persons_own_turn',
    ],
  ]
  for (const [name, override, reason] of refused) {
    assert.equal(projectOperatorRefusal(facts(override)), reason, name)
  }
})

const workflowWrites = ['workflow_approval_request', 'workflow_binding_set', 'workflow_cancel', 'workflow_clone',
  'workflow_create', 'workflow_install', 'workflow_pause', 'workflow_plan_update', 'workflow_publish', 'workflow_resume',
  'workflow_retry', 'workflow_rollback', 'workflow_run', 'workflow_trigger_create', 'workflow_update']

test('the operator verbs are the plan\'s set, and the capability is a grant, never a tool', () => {
  assert.deepEqual([...PROJECT_OPERATOR_TOOL_IDS].sort(), [
    'agent_trigger_create', 'agent_trigger_delete', 'agent_trigger_list', 'agent_trigger_update', 'channel_create', 'kb_space_create',
    'project_create', 'project_list', 'project_setup_read', 'project_structure_read', 'team_create', 'ticket_board_column_create',
    'ticket_board_column_update', 'ticket_board_create', 'ticket_label_create', ...workflowWrites,
  ])
  // Project membership is never in it.
  for (const id of ['agent_bind_channel', 'agent_unbind_channel', 'channel_join', 'pa_join_channel']) {
    assert.equal(PROJECT_OPERATOR_TOOL_IDS.has(id), false, id)
  }
  // Registered and protected like an explicit grant, offered to no model.
  const capability = SYSTEM_TOOL_DEFINITIONS.find((tool) => tool.id === PROJECT_OPERATOR_CAPABILITY_ID)
  assert.equal(capability?.requiresExplicitGrant, true)
  assert.equal(BUILTIN_TOOL_IDS.has(PROJECT_OPERATOR_CAPABILITY_ID), false)
  // Every operator verb acts as a person, so it is PA-only apart from this arm.
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((definition) => definition.projectOperator)) {
    assert.equal(tool.personalAssistantOnly, true, tool.id)
  }
})

test('a generic agent write can never grant project_operator', async () => {
  // No registry uuid is named, so the gate reads nothing from the database.
  const prisma = {} as Parameters<typeof findProtectedExplicitToolPolicyKeys>[0]
  const protectedKeys = await findProtectedExplicitToolPolicyKeys(prisma, {
    [PROJECT_OPERATOR_CAPABILITY_ID]: true,
    web_search: true,
  })
  assert.deepEqual([...protectedKeys], [PROJECT_OPERATOR_CAPABILITY_ID])
})

const allEnabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
const allowed = (
  toolId: string,
  options: Parameters<typeof authorizeToolCall>[6],
  policy: Record<string, boolean> | null = null,
  kind: 'personal_assistant' | 'shared' = 'shared',
) =>
  authorizeToolCall(toolId, allEnabled, BUILTIN_TOOL_DEFINITIONS, policy, null, kind, options).allowed

test('the gate admits an operator verb to a shared agent on the operator arm alone', () => {
  const operator = { liveRequester: true, projectOperatorToolIds: PROJECT_OPERATOR_TOOL_IDS }
  for (const toolId of ['project_create', 'channel_create', 'workflow_trigger_create', 'kb_space_create']) {
    assert.equal(allowed(toolId, operator), true, toolId)
    assert.equal(allowed(toolId, { liveRequester: true }), false, `${toolId} without the arm`)
  }
  // `ticket_board_create` is an explicit grant of its own; on the operator arm
  // the `project_operator` grant stands for it, on no other arm.
  assert.equal(allowed('ticket_board_create', operator), true)
  assert.equal(allowed('ticket_board_create', { liveRequester: true }), false)
  // The arm opens operator verbs only: other act-as-user tools stay shut.
  for (const toolId of [
    'agent_create', 'agent_design_discover', 'agent_bind_channel', 'send_message',
  ]) {
    assert.equal(allowed(toolId, operator), false, toolId)
  }
  // An explicit deny still wins.
  assert.equal(allowed('project_create', operator, { project_create: false }), false)
})

test('standing work and account discovery run only on a live person\'s turn, on every arm', () => {
  const explicitGrantTools: string[] = [RESEARCH_SEARCH, ...RETAINED_IMPORT_TOOL_OPERATIONS.map(op => op.name)]
  const sharedOnly = ['clients_identity_lookup', 'clients_identity_crm_search', 'clients_identity_assign',
    'clients_affiliation_prepare', 'clients_affiliation_create', 'clients_affiliation_confirm',
    'clients_crm_suggestions', 'clients_crm_suggestion_decide', 'clients_crm_suggestion_confirm', 'clients_tasks',
    'clients_support_report',
    // An agent adds to its own team only when the person it is talking to asks.
    'agent_specialist_hire']
  const live = ['agent_trigger_create', 'agent_conversation_move',
    ...workflowWrites,
    'ticket_board_column_create', 'ticket_board_column_update', 'kb_space_create', 'account_connections_list',
    'kelpie_browsers', 'kelpie_browser', 'kelpie_collect', 'kelpie_job',
      'email_account_actions_set', 'email_account_clients_access', 'email_account_sync_settings',
      'email_account_update', 'project_delete',
      'member_guidance_add',
      'clients_service_configure', 'clients_crm_record_write', 'clients_crm_schema_write',
      'clients_crm_watch', 'clients_crm_profile_read', 'clients_crm_profile_write',
      'clients_outreach_manage', 'clients_template_manage', 'clients_email_account_manage',
      'clients_workspace_read', 'clients_workspace_change',
      'code_reviews_read', 'code_reviews_change',
      'email_trigger_setup_read', 'email_trigger_setup',
      'email_trigger_reply_permission_read', 'email_trigger_reply_permission_request', 'email_trigger_reply_permission_revoke']
  assert.deepEqual(
    BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresLiveRequester).map((tool) => tool.id).sort(),
    [...live, ...sharedOnly, ...explicitGrantTools, 'agent_design_discover', 'project_setup_read', 'app_connect_request',
      'nessie_help', 'nessie_open_page', 'nessie_report_offer',
      'create_goal', 'outcome_job_open', 'outcome_job_save_team', 'outcome_job_start', 'outcome_job_stop'].sort(),
  )
  for (const verb of ['create_goal', 'outcome_job_open', 'outcome_job_save_team', 'outcome_job_start', 'outcome_job_stop']) {
    assert.equal(allowed(verb, { liveRequester: false }, { [verb]: true }), false, verb)
    assert.equal(allowed(verb, { liveRequester: true }, { [verb]: true }), true, verb)
  }
  assert.equal(allowed('project_setup_read', { liveRequester: true }, null, 'personal_assistant'), false)
  const manager = { identityToolIds: new Set(['project_setup_read']) }
  assert.equal(allowed('project_setup_read', { ...manager, liveRequester: true }), true)
  assert.equal(allowed('project_setup_read', { ...manager, liveRequester: false }), false)
  // Designer discovery also needs a live requester, but never opens the PA arm.
  assert.equal(allowed('agent_design_discover', { liveRequester: true }, null, 'personal_assistant'), false)
  assert.equal(allowed('clients_tasks', { liveRequester: true }), false, 'client tasks need their explicit grant')
  for (const toolId of [...live, ...sharedOnly, ...explicitGrantTools]) {
    const policy = ['clients_tasks', 'clients_support_report', ...explicitGrantTools].includes(toolId)
      ? { [toolId]: true } : null
    if (explicitGrantTools.includes(toolId)) {
      assert.equal(allowed(toolId, { liveRequester: true }, null, 'personal_assistant'), false,
        `${toolId} still needs its explicit grant on a live turn`)
    }
    // Each tool opens only on its own live-requester agent arm.
    assert.equal(allowed(toolId, { liveRequester: true }, policy,
      sharedOnly.includes(toolId) ? 'shared' : 'personal_assistant'), true, toolId)
    if (sharedOnly.includes(toolId)) {
      assert.equal(allowed(toolId, { liveRequester: true }, policy, 'personal_assistant'), false, toolId)
    }
    assert.deepEqual(
      authorizeToolCall(toolId, allEnabled, BUILTIN_TOOL_DEFINITIONS, policy, null, 'personal_assistant', {}),
      { allowed: false, reason: sharedOnly.includes(toolId)
        ? 'shared_agent_only' : 'live_requester_required' },
      toolId,
    )
    // An identity arm cannot turn a captured requester into a live person.
    assert.deepEqual(
      authorizeToolCall(toolId, allEnabled, BUILTIN_TOOL_DEFINITIONS, policy, null, 'shared', {
        identityToolIds: new Set([toolId]), liveRequester: false,
      }),
      { allowed: false, reason: 'live_requester_required' },
      `${toolId} on an unattended identity arm`,
    )
  }
  // A PA-only verb the capability did not add keeps its arm as it was.
  assert.equal(allowed('project_create', {}, null, 'personal_assistant'), true)
})

test('a refused verb off the person\'s own turn says to ask them to repeat it', () => {
  const granted = { [PROJECT_OPERATOR_CAPABILITY_ID]: true }
  assert.equal(
    liveTurnDenialMessage('project_create', 'personal_assistant_only', { liveRequester: false, toolPolicy: granted }),
    PROJECT_OPERATOR_LIVE_TURN_REFUSAL,
  )
  assert.equal(
    liveTurnDenialMessage('workflow_run', 'live_requester_required', { liveRequester: false, toolPolicy: null }),
    PROJECT_OPERATOR_LIVE_TURN_REFUSAL,
  )
  assert.match(PROJECT_OPERATOR_LIVE_TURN_REFUSAL, /ask them to repeat the request/)
  // On a live turn, or for an agent without the grant, the gate keeps its own sentence.
  assert.equal(liveTurnDenialMessage('project_create', 'personal_assistant_only', {
    liveRequester: true, toolPolicy: granted,
  }), null)
  assert.equal(liveTurnDenialMessage('project_create', 'personal_assistant_only', {
    liveRequester: false, toolPolicy: {},
  }), null)
})

test('a shared agent without the arm is offered no workflow write, and keeps the reads', () => {
  const offered = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared', {
    liveRequester: true,
  }).allowedIds
  for (const toolId of workflowWrites) {
    assert.equal(offered.has(toolId), false, toolId)
  }
  for (const toolId of ['workflow_list', 'workflow_preview', 'workflow_run_status']) {
    assert.equal(offered.has(toolId), true, toolId)
  }
  const operatorRun = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared', {
    liveRequester: true,
    projectOperatorToolIds: PROJECT_OPERATOR_TOOL_IDS,
  })
  for (const toolId of PROJECT_OPERATOR_TOOL_IDS) assert.equal(operatorRun.allowedIds.has(toolId), true, toolId)
})

test('the Personal Assistant keeps the workflow verbs on its own arm, on its owner\'s live turn', () => {
  const offered = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant', {
    liveRequester: true,
  }).allowedIds
  for (const toolId of workflowWrites) {
    assert.equal(offered.has(toolId), true, toolId)
  }
  const scheduled = resolveAgentTools(allEnabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant').allowedIds
  for (const toolId of workflowWrites) {
    assert.equal(scheduled.has(toolId), false, `${toolId} on a schedule`)
  }
})

 test('every agent kind can offer app cards only on a live requester turn', () => {
  for (const kind of ['shared', 'personal_assistant'] as const) {
    assert.equal(allowed('app_connect_request', { liveRequester: true }, null, kind), true)
    assert.equal(allowed('app_connect_request', {}, null, kind), false)
    assert.equal(allowed('app_connect_request', { liveRequester: true }, { app_connect_request: false }, kind),
      kind === 'personal_assistant')
  }
 })

// The same person in their own direct conversation with the agent.
const directFacts = (overrides: Partial<ProjectOperatorFacts> = {}): ProjectOperatorFacts => {
  const base = facts()
  return facts({
    agent: { ...base.agent!, toolPolicy: { [PROJECT_CREATOR_CAPABILITY_ID]: true } },
    channel: { ...base.channel!, dmKey: 'agent:cto:person', type: 'dm' },
    ...overrides,
  })
}

test('Create projects opens in the person\'s direct conversation or a project room, on their own turn only', () => {
  assert.equal(projectCreatorRefusal(directFacts()), null)
  const base = directFacts()
  const channel = base.channel!
  // A project room is a room for it too.
  assert.equal(projectCreatorRefusal(facts({ agent: base.agent })), null)
  const refused: Array<[string, Partial<ProjectOperatorFacts>, string]> = [
    ['no grant', { agent: { ...base.agent!, toolPolicy: {} } }, 'no_grant'],
    // Project operator is not this grant: its holder is admitted by its own verdict.
    ['only the operator grant', {
      agent: { ...base.agent!, toolPolicy: { [PROJECT_OPERATOR_CAPABILITY_ID]: true } },
    }, 'no_grant'],
    ['switched off for the organisation', { creatorCapabilityEnabled: false }, 'switched_off'],
    ['a system conversation', { channel: { ...channel, systemChannelType: 'system_agent' } }, 'not_a_project_room'],
    ['an archived conversation', { channel: { ...channel, archivedAt: new Date() } }, 'not_a_project_room'],
    ['a direct message with no key', { channel: { ...channel, dmKey: null } }, 'not_a_project_room'],
    ['not bound', { bindings: 0 }, 'not_bound'],
    ['a worker continuation', { input: { ...base.input, interactive: false } }, 'not_a_live_turn'],
    ['ticket work', { input: { ...base.input, purpose: TICKET_WORK_PURPOSE } }, 'not_a_live_turn'],
    ['a trigger fire', { input: { ...base.input, actorType: 'agent' } }, 'not_a_live_turn'],
    ['a global agent', { agent: { ...base.agent!, systemSlug: 'agent-designer' } }, 'not_a_live_turn'],
    [
      'somebody else\'s replayed message',
      { messages: [composed({ userId: OTHER })] as ProjectOperatorFacts['messages'] },
      'not_the_persons_own_turn',
    ],
  ]
  for (const [name, override, reason] of refused) {
    assert.equal(projectCreatorRefusal(directFacts(override)), reason, name)
  }
  // A direct conversation is a live turn for this grant alone.
  assert.equal(isLiveRequesterTurn({ ...live, channel: { dmKey: 'agent:cto:person' } }), true)
  assert.equal(isLiveRequesterRun({ ...live, channel: { dmKey: 'agent:cto:person' } }), false)
  assert.equal(isLiveRequesterTurn({ ...live, channel: { systemChannelType: 'personal_assistant' } }), false)
})

test('each grant admits its own verbs: Create projects only creating, Project operator everything', () => {
  assert.deepEqual([...PROJECT_CREATOR_TOOL_IDS].sort(), ['project_create', 'project_list'])
  for (const id of PROJECT_CREATOR_TOOL_IDS) assert.equal(PROJECT_OPERATOR_TOOL_IDS.has(id), true, id)
  assert.equal(admittedProjectOperatorToolIds(directFacts()), PROJECT_CREATOR_TOOL_IDS)
  assert.equal(admittedProjectOperatorToolIds(facts()), PROJECT_OPERATOR_TOOL_IDS)
  // Both grants in a project room: the operator's superset.
  const both = { [PROJECT_CREATOR_CAPABILITY_ID]: true, [PROJECT_OPERATOR_CAPABILITY_ID]: true }
  assert.equal(admittedProjectOperatorToolIds(facts({ agent: { ...facts().agent!, toolPolicy: both } })),
    PROJECT_OPERATOR_TOOL_IDS)
  // Both grants in a direct conversation: the operator's room rule still holds.
  assert.deepEqual(admittedProjectOperatorToolIds(directFacts({ agent: { ...facts().agent!, toolPolicy: both } })),
    new Set([...PROJECT_CREATOR_TOOL_IDS, ...OWN_TRIGGER_TOOL_IDS]))
  assert.equal(admittedProjectOperatorToolIds(directFacts({ bindings: 0 })).size, 0)
  // The creator arm opens project_create and nothing that builds inside a project.
  const creator = { liveRequester: true, projectOperatorToolIds: PROJECT_CREATOR_TOOL_IDS }
  assert.equal(allowed('project_create', creator), true)
  assert.equal(allowed('project_list', creator), true)
  for (const toolId of ['channel_create', 'team_create', 'ticket_board_create', 'workflow_create', 'kb_space_create']) {
    assert.equal(allowed(toolId, creator), false, toolId)
  }
  // Registered and protected like an explicit grant, offered to no model.
  const capability = SYSTEM_TOOL_DEFINITIONS.find((tool) => tool.id === PROJECT_CREATOR_CAPABILITY_ID)
  assert.equal(capability?.requiresExplicitGrant, true)
  assert.equal(capability?.category, 'projects')
  assert.equal(BUILTIN_TOOL_IDS.has(PROJECT_CREATOR_CAPABILITY_ID), false)
  // project_create itself stays the identity arms' verb: never an explicit grant.
  assert.notEqual(BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'project_create')?.requiresExplicitGrant, true)
})

test('Create projects off the person\'s own turn says to ask them to repeat it', () => {
  const granted = { [PROJECT_CREATOR_CAPABILITY_ID]: true }
  assert.equal(
    liveTurnDenialMessage('project_create', 'personal_assistant_only', { liveRequester: false, toolPolicy: granted }),
    PROJECT_OPERATOR_LIVE_TURN_REFUSAL,
  )
  // Its grant speaks for its own verbs only.
  assert.equal(
    liveTurnDenialMessage('channel_create', 'personal_assistant_only', { liveRequester: false, toolPolicy: granted }),
    null,
  )
})

test('a generic agent write can never grant project_creator', async () => {
  const prisma = {} as Parameters<typeof findProtectedExplicitToolPolicyKeys>[0]
  const protectedKeys = await findProtectedExplicitToolPolicyKeys(prisma, { [PROJECT_CREATOR_CAPABILITY_ID]: true })
  assert.deepEqual([...protectedKeys], [PROJECT_CREATOR_CAPABILITY_ID])
})


test('direct-chat trigger setup is a live-person grant, never unattended authority', () => {
  const base = directFacts({ agent: facts().agent })
  assert.equal(ownTriggerRefusal(base), null)
  assert.equal(admittedProjectOperatorToolIds(base), OWN_TRIGGER_TOOL_IDS)
  for (const patch of [
    { bindings: 0 }, { capabilityEnabled: false },
    { input: { ...base.input, interactive: false } },
    { input: { ...base.input, actorType: 'agent', purpose: 'board.issue_triage' } },
    { messages: [composed({ userId: OTHER })] as ProjectOperatorFacts['messages'] },
  ]) assert.notEqual(ownTriggerRefusal({ ...base, ...patch }), null)
  assert.equal(OWN_TRIGGER_TOOL_IDS.has('agent_create'), false)
  assert.equal(OWN_TRIGGER_TOOL_IDS.has('agent_bind_channel'), false)
})
