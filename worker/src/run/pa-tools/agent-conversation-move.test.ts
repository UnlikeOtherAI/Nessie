import assert from 'node:assert/strict'
import test from 'node:test'

import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runAgentConversationMoveTool } from './agent-conversation-move.js'

/**
 * `agent_conversation_move` runs on the DM person's own live turn only. Every
 * other kind of run is refused before anything is read about the room or
 * written: the database fake answers only the two reads the turn check makes,
 * so reaching the move itself fails the test.
 */

const PERSON = '11111111-1111-4111-8111-111111111111'
const SOMEONE_ELSE = '22222222-2222-4222-8222-222222222222'
const THREAD = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const AGENT = '66666666-6666-4666-8666-666666666666'
const OTHER_AGENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CHANNEL = '77777777-7777-4777-8777-777777777777'
const ORG = '88888888-8888-4888-8888-888888888888'
const TEAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHER_TEAM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

const NOT_LIVE = /Only the person this chat is with can move its updates/

type Overrides = {
  runContext?: unknown
  interactive?: boolean
  actorType?: string
  purpose?: string
  effectiveUserId?: string
  delegationInvocationId?: string
  runRow?: { continuationOfRunId: string | null; restartOfRunId: string | null; triggerMessageId: string | null }
  resumedByUserId?: string
  author?: string
  agentCredentialId?: string
  drainedMessageIds?: string[]
  room?: { person: string; agent: string; team: string }
}

/** A shared-agent DM row as `loadAgentDirectRoom` reads it. */
const roomRow = (room: { person: string; agent: string }) => ({
  id: CHANNEL, dmKey: `${ORG}:${TEAM}:${room.person}:agent:${room.agent}`, organizationId: ORG,
  projectId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', systemChannelType: null,
  members: [{ userId: room.person }], agentBindings: [{ agentId: room.agent, agent: { deletedAt: null } }],
})

const contextFor = (overrides: Overrides = {}) => {
  const reads: string[] = []
  const turn = [MESSAGE, ...overrides.drainedMessageIds ?? []]
  const room = overrides.room
  const prisma = new Proxy({
    run: { findUnique: async () => { reads.push('run'); return { drainedMessageIds: overrides.drainedMessageIds ?? [],
      ...overrides.runRow ?? { continuationOfRunId: null, restartOfRunId: null, triggerMessageId: MESSAGE } } } },
    // `author` writes the turn's own message, or with drained messages those alone.
    message: { findMany: async () => { reads.push('message'); return turn.map((id, index) => ({ id, threadId: THREAD,
      role: 'user', userId: index === 0 && turn.length > 1 ? PERSON : overrides.author ?? PERSON, deletedAt: null,
      metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } })) } },
    ...room ? {
      channel: { findFirst: async () => { reads.push('channel'); return roomRow(room) } },
      project: { findUnique: async () => { reads.push('project'); return { teamId: room.team, teams: [] } } },
    } : {},
  }, {
    get: (target, key) => {
      if (key in target) return target[key as keyof typeof target]
      throw new Error(`the refusal read prisma.${String(key)}`)
    },
  })
  const context = {
    prisma,
    agentId: AGENT,
    agentKind: 'shared',
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM },
    actorContext: {
      actor: { actorType: overrides.actorType ?? 'user', actorId: PERSON },
      // Another organisation's tenant: a run that gets past every room check stops at the member check.
      tenant: { organizationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
      actionContext: { requestId: RUN,
        ...(overrides.agentCredentialId ? { agentCredentialId: overrides.agentCredentialId } : {}),
        ...(overrides.purpose ? { purpose: overrides.purpose } : {}),
        ...(overrides.effectiveUserId ? { effectiveUserId: overrides.effectiveUserId } : {}) },
    },
    run: { id: RUN, threadId: THREAD, messageId: MESSAGE, interactive: overrides.interactive ?? true,
      ...(overrides.resumedByUserId ? { resumedByUserId: overrides.resumedByUserId } : {}) },
    runContext: 'runContext' in overrides ? overrides.runContext
      : { run: { delegationInvocationId: overrides.delegationInvocationId ?? null } },
  } as unknown as BuiltinToolRuntimeContext
  return { context, reads }
}

const NOT_LIVE_RUNS: Array<[string, Overrides]> = [
  ['a run with no run context', { runContext: undefined }],
  ['a run nobody is waiting on (a trigger, a routine)', { interactive: false }],
  ['a run acting as an agent', { actorType: 'agent' }],
  ['a run with a purpose (a handoff or system work)', { purpose: 'handoff' }],
  ['a run acting for somebody else', { effectiveUserId: SOMEONE_ELSE }],
  ['a delegated run', { delegationInvocationId: '99999999-9999-4999-8999-999999999999' }],
  ['a run answering another message than its own', { runRow: { continuationOfRunId: null, restartOfRunId: null,
    triggerMessageId: SOMEONE_ELSE } }],
  ['a turn somebody else wrote', { author: SOMEONE_ELSE }],
  ['a continuation somebody else resumed', { runRow: { continuationOfRunId: RUN, restartOfRunId: null,
    triggerMessageId: MESSAGE }, resumedByUserId: SOMEONE_ELSE }],
  ['a program connected over MCP posting as the person', { agentCredentialId: '99999999-9999-4999-8999-999999999990' }],
  ['a turn that folded in a message somebody else wrote', { drainedMessageIds: [SOMEONE_ELSE],
    author: SOMEONE_ELSE }],
]

for (const [name, overrides] of NOT_LIVE_RUNS) {
  test(`${name} moves nothing`, async () => {
    const { context } = contextFor(overrides)
    await assert.rejects(runAgentConversationMoveTool(context, { to: 'new' }), NOT_LIVE)
  })
}

// The control: the person's own live turn passes the turn check and goes on to read the room, which this
// fake does not hold. Without it every refusal above could pass for a reason the fake made up.
test('the person\'s own live turn gets past the turn check', async () => {
  const { context, reads } = contextFor()
  await assert.rejects(runAgentConversationMoveTool(context, { to: 'new' }), /the refusal read prisma\./)
  assert.deepEqual(reads.sort(), ['message', 'run'])
})

test('the arguments are checked before anything is read', async () => {
  const { context, reads } = contextFor()
  for (const input of [{}, { to: 'somewhere' }, { to: 'new', sources: [] }, { to: 'new', extra: true }]) {
    await assert.rejects(runAgentConversationMoveTool(context, input))
  }
  await assert.rejects(runAgentConversationMoveTool(context, { to: 'new', sources: [THREAD], conversation: THREAD }),
    /not both/)
  assert.deepEqual(reads, [])
})

const WRONG_ROOMS: Array<[string, { person: string; agent: string; team: string }]> = [
  ['another agent\'s DM', { person: PERSON, agent: OTHER_AGENT, team: TEAM }],
  ['another person\'s DM with this agent', { person: SOMEONE_ELSE, agent: AGENT, team: TEAM }],
  ['this DM in another team than the run\'s', { person: PERSON, agent: AGENT, team: OTHER_TEAM }],
]

for (const [name, room] of WRONG_ROOMS) {
  test(`a run in ${name} moves nothing`, async () => {
    const { context } = contextFor({ room })
    await assert.rejects(runAgentConversationMoveTool(context, { to: 'new' }), NOT_LIVE)
  })
}

// The control for the room checks: the person's own DM with this agent, in the run's team, gets past them and
// stops at the member check (the fake's tenant is another organisation's).
test('the person\'s own DM with this agent gets past the room checks', async () => {
  const { context, reads } = contextFor({ room: { person: PERSON, agent: AGENT, team: TEAM } })
  await assert.rejects(runAgentConversationMoveTool(context, { to: 'new' }), /no selected team in this organisation/)
  assert.deepEqual(reads.sort(), ['channel', 'message', 'project', 'run'])
})
