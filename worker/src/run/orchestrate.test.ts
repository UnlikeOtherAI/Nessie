import assert from 'node:assert/strict'
import test from 'node:test'
import { channelInTeamWhere } from '@nessie/db'
import {
  DEFAULT_CHANNEL_DECISION_POLICY, parseAgentId, parseUserId, type OrchestrateDecideJobPayload,
} from '@nessie/schemas'
import { HumanAuthorityDeferredError } from './human-authority.js'
import { localFixtureAdmission } from './local-human-authority.fixture.js'

import {
  executeOrchestrateDecideJob,
  resolveConversationDecisions,
  resolveSystemDmDecisions,
  runActorContextForCandidate,
} from './orchestrate.js'
import type { OrchestrateDecideDeps } from './orchestrate.js'

const personalAssistant = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Personal Assistant',
  role: 'assistant',
  systemPrompt: null,
}

test('a personal-assistant DM always answers a human turn in the main chat', () => {
  assert.deepEqual(
    resolveSystemDmDecisions('personal_assistant', 'user', [personalAssistant]),
    // Structural, like the @mention fast path: the turn is addressed to this
    // one assistant, and one person with one agent leaves nobody for a reply
    // thread to spare.
    [{ action: 'reply', agentId: personalAssistant.id, replyPlacement: 'channel' }],
  )
})

test('a personal-assistant DM does not reply to an assistant-authored turn', () => {
  assert.deepEqual(resolveSystemDmDecisions('personal_assistant', 'assistant', [personalAssistant]), [])
})

test('shared channels remain on the model-judged engagement path', () => {
  assert.equal(
    resolveSystemDmDecisions(null, 'user', [personalAssistant]),
    null,
  )
})

test('a global agent home DM takes the same structural route', () => {
  const designer = { ...personalAssistant, name: 'Agent Designer' }
  assert.deepEqual(
    resolveSystemDmDecisions('system_agent', 'user', [designer]),
    // Keyed on the channel type alone. A global agent's home DM has exactly one
    // member and exactly one binding, both database facts, so there is no
    // engagement judgement to make — in any language, slang or spelling.
    [{ action: 'reply', agentId: designer.id, replyPlacement: 'channel' }],
  )
  assert.deepEqual(resolveSystemDmDecisions('system_agent', 'assistant', [designer]), [])
})

test('other system channels keep the model-judged engagement path', () => {
  // An external-agent DM is driven by its own proxy path, and a hosted mailbox
  // operations room is an ordinary room with many participants.
  assert.equal(resolveSystemDmDecisions('external_agent', 'user', [personalAssistant]), null)
  assert.equal(resolveSystemDmDecisions('agent_email', 'user', [personalAssistant]), null)
})

test('a shared-channel PA run takes the presence owner as its effective user', () => {
  const principalUserId = '00000000-0000-4000-8000-000000000002'
  const context = runActorContextForCandidate(
    {
      actionContext: { requestId: 'pa-presence' },
      actor: {
        actorId: '00000000-0000-4000-8000-000000000003',
        actorType: 'user',
        roles: ['member'],
      },
      tenant: { organizationId: '00000000-0000-4000-8000-000000000004' },
    } as never,
    { ...personalAssistant, principalUserId } as never,
  )

  assert.equal(context.actor.actorId, '00000000-0000-4000-8000-000000000003')
  assert.equal(context.actionContext.effectiveUserId, principalUserId)
})

/**
 * The conversation branch (docs/plans/2026-09-08-agent-conversations.md §3).
 *
 * Every case below is decided from columns — `Thread.agent_id`, the trigger's
 * `root_message_id`, the message role, the channel's bindings — so the model is
 * never consulted. That is asserted directly: `resolveConversationDecisions`
 * takes no model client, and `executeOrchestrateDecideJob` only reaches
 * `decideAgentEngagement` when this returns `null`.
 */

const researcher = {
  id: '00000000-0000-4000-8000-000000000011',
  name: 'Researcher',
  role: 'assistant',
  systemPrompt: null,
}
const reporter = {
  id: '00000000-0000-4000-8000-000000000012',
  name: 'Reporter',
  role: 'assistant',
  systemPrompt: null,
}
const STARTER_ID = '00000000-0000-4000-8000-000000000013'
const OTHER_MEMBER_ID = '00000000-0000-4000-8000-000000000014'

test('a top-level human turn in a conversation engages that conversation\'s agent', () => {
  assert.deepEqual(
    resolveConversationDecisions({
      channelAgents: [researcher, reporter],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    [{ action: 'reply', agentId: researcher.id, replyPlacement: 'thread' }],
  )
})

test('the same message in the room\'s General thread takes the existing path', () => {
  // `agentId: null` is the General thread. Nothing structural addresses anyone,
  // so the model-judged path decides — which is what `null` means here.
  assert.equal(
    resolveConversationDecisions({
      channelAgents: [researcher, reporter],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: null, startedByUserId: null },
    }),
    null,
  )
})

test('an assistant-authored turn inside a conversation engages nobody', () => {
  // The anti-loop bound: two agents in one conversation cannot talk each other
  // in a circle, in any language, slang or spelling.
  assert.deepEqual(
    resolveConversationDecisions({
      channelAgents: [researcher, reporter],
      isTopLevelTrigger: true,
      role: 'assistant',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    [],
  )
})

test('an assistant-authored *reply* inside a conversation engages nobody either', () => {
  // The anti-loop bound is about who wrote the turn, not about where it sits.
  // While the top-level check came first, this exact case — an agent's reply
  // inside a conversation — returned `null` and fell through to the
  // model-judged path, which is free to answer it; that is the circle the
  // bound exists to prevent, reached by the one shape that skipped it.
  assert.deepEqual(
    resolveConversationDecisions({
      channelAgents: [researcher, reporter],
      isTopLevelTrigger: false,
      role: 'assistant',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    [],
  )
})

test('an @mention inside a conversation adds the mentioned agent', () => {
  assert.deepEqual(
    resolveConversationDecisions({
      agentMentions: [{ type: 'agent', agentId: reporter.id }] as never,
      channelAgents: [researcher, reporter],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    [
      { action: 'reply', agentId: researcher.id, replyPlacement: 'thread' },
      { action: 'reply', agentId: reporter.id, replyPlacement: 'thread' },
    ],
  )
})

test('@mentioning the conversation\'s own agent does not double it', () => {
  assert.deepEqual(
    resolveConversationDecisions({
      agentMentions: [{ type: 'agent', agentId: researcher.id }] as never,
      channelAgents: [researcher, reporter],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    [{ action: 'reply', agentId: researcher.id, replyPlacement: 'thread' }],
  )
})

test('a message inside a reply thread keeps today\'s behaviour', () => {
  assert.equal(
    resolveConversationDecisions({
      channelAgents: [researcher],
      isTopLevelTrigger: false,
      role: 'user',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    null,
  )
})

test('a conversation whose agent was unbound since falls through to the model', () => {
  assert.equal(
    resolveConversationDecisions({
      channelAgents: [reporter],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: researcher.id, startedByUserId: STARTER_ID },
    }),
    null,
  )
})

test('a PA conversation engages the presence of whoever started it', () => {
  const mine = { ...personalAssistant, principalUserId: STARTER_ID }
  const theirs = { ...personalAssistant, principalUserId: OTHER_MEMBER_ID }
  assert.deepEqual(
    resolveConversationDecisions({
      channelAgents: [theirs, mine],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: personalAssistant.id, startedByUserId: STARTER_ID },
    }),
    [
      {
        action: 'reply',
        agentId: personalAssistant.id,
        principalUserId: STARTER_ID,
        replyPlacement: 'thread',
      },
    ],
  )
})

test('a PA conversation started by somebody with no presence here engages nobody structurally', () => {
  const theirs = { ...personalAssistant, principalUserId: OTHER_MEMBER_ID }
  assert.equal(
    resolveConversationDecisions({
      channelAgents: [theirs],
      isTopLevelTrigger: true,
      role: 'user',
      thread: { agentId: personalAssistant.id, startedByUserId: STARTER_ID },
    }),
    null,
  )
})

/**
 * The same rule, end to end through `executeOrchestrateDecideJob` — because the
 * point of a *structural* branch is not only which decision it makes but that it
 * makes it without spending an inference. The pair below is the proof: identical
 * payload, identical fixtures, one difference (whether the trigger's thread
 * carries an `agent_id`), and the mock model is consulted in exactly one of them.
 */

const ORGANIZATION_ID = '00000000-0000-4000-8000-0000000000a1'
const CHANNEL_ID = '00000000-0000-4000-8000-0000000000a2'
const THREAD_ID = '00000000-0000-4000-8000-0000000000a3'
const MESSAGE_ID = '00000000-0000-4000-8000-0000000000a4'
const TEAM_ID = '00000000-0000-4000-8000-0000000000a5'

const decideFixture = (thread: { agentId: string | null; startedByUserId: string | null }) => {
  const modelCalls: string[] = []
  const transactions: number[] = []
  const deps = {
    modelClient: {
      chat: async () => {
        modelCalls.push('chat')
        return '{"action":"none"}'
      },
    },
    prisma: {
      // No card was answered by this message.
      agentCard: { findUnique: async () => null },
      // Nor was anything sent back from the Outbox.
      outboxItem: { findFirst: async () => null },
      agentTicketWork: { findFirst: async () => null },
      attachment: { findMany: async () => [] },
      budget: { findMany: async () => [] },
      channel: {
        findUnique: async () => ({
          organizationId: ORGANIZATION_ID,
          systemChannelType: null,
        }),
        // The room's own team, inside which the window is read.
        findFirst: async () => ({ projectId: 'project-1', project: { channelRoot: false } }),
      },
      project: { findUnique: async () => ({ teamId: TEAM_ID, teams: [] }) },
      thread: {
        findUnique: async () => ({ channel: { systemChannelType: null, dashboardId: null, agentMailbox: null } }),
        findFirst: async () => ({ id: THREAD_ID }),
      },
      message: {
        findMany: async () => [],
        // `role` and `threadId` are read from the row rather than believed
        // from the payload; a fake omitting either would silently take the
        // consistency guard's other branch.
        findUnique: async () => ({
          id: MESSAGE_ID,
          role: 'user',
          rootMessageId: null,
          thread,
          threadId: THREAD_ID,
          userId: STARTER_ID,
        }),
      },
      // Reached only on the model-judged path, where the window is
      // disclosure-filtered before the engagement judgement is formed. A
      // missing delegate here is a runtime TypeError, not a skipped read.
      // Live entitlements read the organisation first: no `externalOrgId` and
      // no IdP configured is the local-membership branch this fixture stands in.
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      user: { findUnique: async () => ({ id: STARTER_ID, uoaSub: null }) },
      organizationMember: { findFirst: async () => ({ id: STARTER_ID, role: 'member' }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      channelMember: { findMany: async () => [{ channelId: CHANNEL_ID }] },
      guestSetup: { count: async () => 0 },
      teamMember: { findMany: async () => [{ teamId: TEAM_ID }] },
      projectMember: { findMany: async () => [] },
      agent: { findMany: async () => [] },
      knowledgeSpace: { findMany: async () => [] },
      // Delegated turns below replace this counter with the pending-message writer.
      $transaction: async () => {
        transactions.push(1)
        return { kind: 'pended' as const }
      },
    },
    realtimeTransport: { publishSse: async () => undefined, publishWs: async () => undefined },
  } as unknown as OrchestrateDecideDeps
  deps.humanAuthorityAdmission = localFixtureAdmission(deps.prisma)

  const payload = {
    actorContext: {
      actionContext: { requestId: 'decide' },
      actor: { actorId: STARTER_ID, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    },
    channelAgents: [researcher, reporter],
    channelId: CHANNEL_ID,
    content: 'have a look at the pricing page',
    messageId: MESSAGE_ID,
    role: 'user',
    threadId: THREAD_ID,
  } as never

  return { deps, modelCalls, payload, transactions }
}

test('a conversation turn never reaches the engagement model', async () => {
  const fixture = decideFixture({ agentId: researcher.id, startedByUserId: STARTER_ID })
  await executeOrchestrateDecideJob(fixture.deps, fixture.payload)

  assert.deepEqual(fixture.modelCalls, [])
  // Exactly one reply decision was acted on: the conversation's own agent.
  assert.equal(fixture.transactions.length, 1)
})

test('the same turn in a General thread does reach the engagement model', async () => {
  const fixture = decideFixture({ agentId: null, startedByUserId: null })
  await executeOrchestrateDecideJob(fixture.deps, fixture.payload)

  assert.deepEqual(fixture.modelCalls, ['chat'])
})

const admitUoaReader = (deps: OrchestrateDecideDeps, payload: OrchestrateDecideJobPayload) => {
  payload.actorContext.actionContext.uoaIdentity = {
    subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 3, assuranceCredentialId: MESSAGE_ID,
  }
  const decision = { status: 'allowed', recheckBy: null, entitlements: {
    kind: 'uoa', userId: STARTER_ID, organizationId: ORGANIZATION_ID, organizationRole: 'admin',
    teamIds: [TEAM_ID], teamRoles: { [TEAM_ID]: 'admin' },
  } }
  deps.humanAuthorityAdmission = Object.assign(async () => decision, {
    prepare: async () => ({ decision, receipt: {} }), consume: async () => decision,
  }) as unknown as OrchestrateDecideDeps['humanAuthorityAdmission']
}

for (const signIn of ['local', 'uoa']) {
  test(`queued policy and mention windows recheck the ${signIn} author's room access`, async () => {
    for (const policy of [true, false]) {
      const { deps, payload: queued, modelCalls } = decideFixture({ agentId: null, startedByUserId: null })
      const payload = structuredClone(queued) as OrchestrateDecideJobPayload
      if (!policy) payload.agentMentions = [{ type: 'agent', agentId: reporter.id }] as never
      let roomReads = 0
      if (signIn === 'uoa') admitUoaReader(deps, payload)
      Object.assign(deps.prisma.channel, { findUnique: async () => ({
        organizationId: ORGANIZATION_ID, type: 'standard', visibility: 'private', systemChannelType: null,
        decisionPolicy: { ...DEFAULT_CHANNEL_DECISION_POLICY, enabled: policy },
      }) })
      Object.assign(deps.prisma.thread, { findFirst: async () => { roomReads++; return null } })
      Object.assign(deps.prisma.message, { findMany: async () => assert.fail('history read after room revocation') })
      await assert.rejects(executeOrchestrateDecideJob(deps, payload), HumanAuthorityDeferredError)
      assert.equal(roomReads, 1)
      assert.deepEqual(modelCalls, [])
    }
  })
}

test('a queued local mention cannot read history as another author', async () => {
  const { deps, payload: queued, modelCalls } = decideFixture({ agentId: null, startedByUserId: null })
  const payload = structuredClone(queued) as OrchestrateDecideJobPayload
  payload.agentMentions = [{ type: 'agent', agentId: reporter.id }] as never
  payload.actorContext.actor.actorId = OTHER_MEMBER_ID
  Object.assign(deps.prisma.message, { findMany: async () => assert.fail('history read under the wrong author') })
  await assert.rejects(executeOrchestrateDecideJob(deps, payload), HumanAuthorityDeferredError)
  assert.deepEqual(modelCalls, [])
})

test('a delegated mention retains the sending agent and rechecks the recorded person, parent and room', async () => {
  const parentId = '00000000-0000-4000-8000-0000000000b0'
  for (const state of [
    'valid', 'uoa', 'uoa-policy', 'unbound', 'wrong-agent', 'missing-parent', 'wrong-person', 'revoked-room',
  ]) {
    const { deps, payload: queued, transactions, modelCalls } = decideFixture({ agentId: null, startedByUserId: null })
    const payload = structuredClone(queued) as OrchestrateDecideJobPayload
    const source = parseAgentId(researcher.id)
    payload.actorContext.actor = { actorId: source, actorType: 'agent', roles: ['system'] }
    payload.actorContext.actionContext.agentId = source
    payload.actorContext.actionContext.effectiveUserId = parseUserId(STARTER_ID)
    const target = state === 'unbound' ? OTHER_MEMBER_ID : reporter.id
    payload.agentMentions = [{ type: 'agent', agentId: parseAgentId(target) }]
    if (state === 'uoa' || state === 'uoa-policy') admitUoaReader(deps, payload)
    if (state === 'uoa-policy') {
      Object.assign(deps.prisma.channel, { findUnique: async () => ({
        organizationId: ORGANIZATION_ID, type: 'standard', visibility: 'private', systemChannelType: null,
        decisionPolicy: { ...DEFAULT_CHANNEL_DECISION_POLICY, enabled: true },
      }) })
      Object.assign(deps.prisma, {
        agentBinding: { findMany: async () => [{ agentId: reporter.id, principalUserId: null }] },
      })
    }
    const original = structuredClone(payload.actorContext)
    let reads = 0
    Object.assign(deps.prisma, { run: { findFirst: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { id: parentId, agentId: source,
        agent: { organizationId: ORGANIZATION_ID, deletedAt: null, OR: [{ teamId: TEAM_ID }, { teamId: null }] },
        thread: { channel: { organizationId: ORGANIZATION_ID, ...channelInTeamWhere(TEAM_ID, null) } } })
      return state === 'missing-parent' ? null : { id: parentId }
    } } })
    Object.assign(deps.prisma.message, {
      findUnique: async () => ({
        id: MESSAGE_ID, role: 'user', rootMessageId: null, threadId: THREAD_ID,
        basisScopes: [{ scopeType: 'user', scopeId: STARTER_ID }],
        userId: state === 'wrong-person' ? OTHER_MEMBER_ID : STARTER_ID,
        thread: { agentId: null, startedByUserId: null },
        metadata: { delegatedFromRunId: parentId, delegatedByAgentId: state === 'wrong-agent' ? reporter.id : source },
      }),
      findMany: async () => { reads++; return [] },
    })
    if (state === 'revoked-room') Object.assign(deps.prisma.thread, { findFirst: async () => null })
    if (state === 'unbound') {
      await executeOrchestrateDecideJob(deps, payload)
      assert.equal(reads, 0)
      assert.equal(transactions.length, 0)
      assert.deepEqual(modelCalls, [])
    } else if (state === 'valid' || state === 'uoa' || state === 'uoa-policy') {
      // Exercise dispatch and serialization. An occupied slot writes exactly the
      // actor a later run will receive, even if the caller's input is untouched.
      const pending: { actorContext: unknown; interactive: boolean; launchParentRunId: string }[] = []
      const tx = {
        $executeRaw: async () => 1, taskEvent: { findFirst: async () => null },
        message: { findUniqueOrThrow: async () => ({ role: 'user',
          metadata: { delegatedFromRunId: parentId, delegatedByAgentId: source } }) },
        run: { findUnique: async () => ({ id: parentId }),
          findFirst: async ({ where }: { where: { status?: unknown } }) => where.status ? { id: 'busy' } : null },
        runThreadPendingMessage: { findFirst: async () => null,
          create: async ({ data }: { data: typeof pending[number] }) => pending.push(data) },
      }
      Object.assign(deps.prisma, { $transaction: (work: (db: typeof tx) => Promise<unknown>) => work(tx) })
      await executeOrchestrateDecideJob(deps, payload)
      assert.ok(reads > 0)
      assert.equal(pending.length, 1)
      assert.equal(pending[0]!.interactive, false)
      assert.equal(pending[0]!.launchParentRunId, parentId)
      assert.deepEqual(pending[0]!.actorContext, original)
    } else {
      await assert.rejects(executeOrchestrateDecideJob(deps, payload), HumanAuthorityDeferredError)
      assert.equal(reads, 0)
      assert.equal(transactions.length, 0)
    }
  }
})

test('a removed policy trigger finishes without reading history or retrying a deleted message', async () => {
  const { deps, payload, modelCalls } = decideFixture({ agentId: null, startedByUserId: null })
  Object.assign(deps.prisma.channel, { findUnique: async () => ({
    organizationId: ORGANIZATION_ID, type: 'standard',
    decisionPolicy: { ...DEFAULT_CHANNEL_DECISION_POLICY, enabled: true },
  }) })
  Object.assign(deps.prisma.message, { findUnique: async () => null,
    findMany: async () => assert.fail('history read after trigger deletion') })
  await executeOrchestrateDecideJob(deps, payload)
  assert.deepEqual(modelCalls, [])
})
