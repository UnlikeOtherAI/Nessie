import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOrganizationId, parseUserId } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { assertProjectWriteDestination, projectFor } from './ticket-context.js'

/*
 * What a run may write into a project
 * (docs/standards/disclosure-boundaries/requester-authority.md). What every
 * reader of the project already reads needs nobody; anything else needs the
 * person whose own live turn this is, whose reach is proven against Postgres
 * (worker/test/db/project-write-recall.test.ts). These are the structural
 * cases: what is implied, and a run with nobody asking.
 */

const member = {
  actorContext: {
    actionContext: { requestId: 'ticket-context-test' },
    actor: { actorId: parseUserId('22222222-2222-4222-8222-222222222222'), actorType: 'user' as const, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId('11111111-1111-4111-8111-111111111111') },
  },

  isOrganizationAdmin: false,
  organizationId: parseOrganizationId('11111111-1111-4111-8111-111111111111'),
  role: 'member',
  teamId: '66666666-6666-4666-8666-666666666666',
  userId: parseUserId('22222222-2222-4222-8222-222222222222'),
}

const PROJECT_ID = '55555555-5555-4555-8555-555555555555'
const AGENT_ID = '33333333-3333-4333-8333-333333333333'
/** The refusal when the run has nobody asking (`assertWriteReleasable`). */
const NOBODY_ASKING = /what is written in this project, so nothing was written\. A person who may read that source/

const contextWithBinding = (binding: number): BuiltinToolRuntimeContext => ({
  agentId: AGENT_ID,
  agentKind: 'shared',
  actorContext: member.actorContext,
  channel: {
    id: '44444444-4444-4444-8444-444444444444',
    organizationId: member.organizationId,
    owningTeamId: '66666666-6666-4666-8666-666666666666',
    projectId: PROJECT_ID,
  },
  prisma: {
    agent: { findUnique: async () => ({ visibility: 'shared' }) },
    agentBinding: { count: async () => binding },
    project: { count: async () => 1 },
    projectMember: { count: async () => 1 },
  },
  run: {
    id: '77777777-7777-4777-8777-777777777777',
    messageId: '88888888-8888-4888-8888-888888888888',
    threadId: '99999999-9999-4999-8999-999999999999',
  },
} as unknown as BuiltinToolRuntimeContext)

test('a shared ticket agent rechecks its binding before every project operation', async () => {
  await assert.rejects(
    projectFor(contextWithBinding(0), member, PROJECT_ID),
    /no longer bound/,
  )
  await projectFor(contextWithBinding(1), member, PROJECT_ID)
})

type FakeChannel = {
  deletedAt: Date | null
  id: string
  organizationId: string
  projectId: string
  systemChannelType: string | null
  type: 'dm' | 'standard'
  visibility: 'private' | 'protected' | 'public'
}
type ChannelQuery = { where: Partial<Omit<FakeChannel, 'id'>> & { id: { in: string[] } } }

/**
 * A run in a project channel, with the team's facts as the store would give
 * them: the agents every project reader can see, the ordinary public rooms of
 * the team, and the project's own channels for the host-output launch rule.
 */
const projectRun = (input: {
  visibleAgents?: string[]; teamPublicChannels?: string[]; channels?: FakeChannel[]
} = {}) => {
  const consumedSources = createConsumedSourceSink()
  const visibleAgents = new Set(input.visibleAgents ?? [])
  const channelQueries: ChannelQuery[] = []
  const launchChannels = (where: ChannelQuery['where']) => (input.channels ?? [])
    .filter((row) => where.id.in.includes(row.id)
      && row.deletedAt === where.deletedAt
      && row.organizationId === where.organizationId
      && row.projectId === where.projectId
      && row.systemChannelType === where.systemChannelType
      && row.type === where.type
      && row.visibility === where.visibility)
    .map(({ id }) => ({ id }))
  const context = {
    ...contextWithBinding(1),
    consumedSources,
    prisma: {
      agent: {
        findUnique: async () => ({ visibility: 'shared' }),
        count: async ({ where }: { where: { id: string } }) => Number(visibleAgents.has(where.id)),
        // The team-readable question `resolveWriteRelease` asks: none of the rest is.
        findMany: async () => [],
      },
      channel: {
        // The launch rule names the destination project; the team question does not.
        findMany: async (query: ChannelQuery) => {
          channelQueries.push(query)
          return 'projectId' in query.where ? launchChannels(query.where)
            : (input.teamPublicChannels ?? []).filter((id) => query.where.id.in.includes(id)).map((id) => ({ id }))
        },
      },
      project: { findMany: async () => [] },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: {
        findFirst: async () => ({ id: 'membership-1' }),
        findMany: async () => [{ role: 'member', userId: member.userId }],
      },
      projectMember: { findMany: async () => [{ userId: member.userId }] },
      productAccountLink: { findUnique: async () => null },
    },
  } as unknown as BuiltinToolRuntimeContext
  return { channelQueries, consumedSources, context }
}

const write = { organizationId: member.organizationId, projectId: PROJECT_ID }

test('an agent every project reader can see needs nobody; a private one needs somebody asking', async () => {
  const shared = projectRun({ visibleAgents: ['public-agent'] })
  shared.consumedSources.add({ scopeId: 'public-agent', scopeType: 'agent' })
  await assertProjectWriteDestination(shared.context, write)

  const privateSource = projectRun()
  privateSource.consumedSources.add({ scopeId: 'private-agent', scopeType: 'agent' })
  await assert.rejects(assertProjectWriteDestination(privateSource.context, write), NOBODY_ASKING)
  await assert.rejects(assertProjectWriteDestination(privateSource.context, write),
    /the private material of an agent/, 'the refusal names the kind of source')
})

const channelRow = (id: string, overrides: Partial<FakeChannel> = {}): FakeChannel => ({
  deletedAt: null, id, organizationId: member.organizationId, projectId: PROJECT_ID,
  systemChannelType: null, type: 'standard', visibility: 'public', ...overrides,
})

const projectChannels = [
  channelRow('public-room'),
  channelRow('protected-room', { visibility: 'protected' }),
  channelRow('direct-message', { type: 'dm', visibility: 'private' }),
  channelRow('assistant-home', { systemChannelType: 'personal_assistant' }),
  channelRow('other-project-room', { projectId: '66666666-6666-4666-8666-666666666666' }),
  channelRow('deleted-room', { deletedAt: new Date() }),
]

test('a public channel of the destination project that local apps were launched in is implied by its board', async () => {
  const allowed = projectRun({ channels: projectChannels })
  allowed.consumedSources.addHostOutputScope({ scopeId: 'public-room', scopeType: 'channel' })
  await assertProjectWriteDestination(allowed.context, write)

  // None of the others is one of the team's public rooms here, so each needs somebody asking.
  for (const refused of projectChannels.slice(1).map(({ id }) => id)) {
    const attempt = projectRun({ channels: projectChannels })
    attempt.consumedSources.addHostOutputScope({ scopeId: 'public-room', scopeType: 'channel' })
    attempt.consumedSources.addHostOutputScope({ scopeId: refused, scopeType: 'channel' })
    await assert.rejects(assertProjectWriteDestination(attempt.context, write), NOBODY_ASKING, refused)
  }
})

test('a public channel carrying private-conversation lineage needs somebody asking', async () => {
  // Its words are a private conversation's, whatever the room has become since.
  const lineage = projectRun({ channels: [channelRow('public-room')], teamPublicChannels: ['public-room'] })
  lineage.consumedSources.addHostOutputScope({ scopeId: 'public-room', scopeType: 'channel' })
  lineage.consumedSources.addPrivateConversationSource({ sourceAuthorUserId: member.userId,
    sourceChannelId: 'public-room' })
  await assert.rejects(assertProjectWriteDestination(lineage.context, write), NOBODY_ASKING)
})

test('a public room of the team is every project reader’s to read, whatever brought it in', async () => {
  // A memory recalled because the viewer is in that room stamps its audience.
  const recalled = projectRun({ teamPublicChannels: ['public-room'] })
  recalled.consumedSources.add({ scopeId: 'public-room', scopeType: 'channel' })
  await assertProjectWriteDestination(recalled.context, write)
  assert.equal(recalled.channelQueries.length, 1, 'only the team question was asked: nothing was host output')
  assert.equal(recalled.channelQueries[0]!.where.visibility, 'public')

  const closed = projectRun()
  closed.consumedSources.add({ scopeId: 'protected-room', scopeType: 'channel' })
  await assert.rejects(assertProjectWriteDestination(closed.context, write), NOBODY_ASKING)
})

test('nobody asking releases nobody’s own material, the asker’s included', async () => {
  const asker = { messageId: 'asking-message', scopeKeys: new Set<string>(), userId: member.userId }
  const ownRecords = (sink: ReturnType<typeof createConsumedSourceSink>) =>
    sink.add({ scopeId: member.userId, scopeType: 'user' })

  // A schedule or a trigger opens no turn.
  const unattended = projectRun()
  ownRecords(unattended.consumedSources)
  await assert.rejects(assertProjectWriteDestination(unattended.context, write), NOBODY_ASKING)
  await assert.rejects(assertProjectWriteDestination(unattended.context, write), /only one person may read/)

  // The agent acting as itself on a turn somebody opened is not that person asking.
  const asAgent = projectRun()
  ownRecords(asAgent.consumedSources)
  asAgent.consumedSources.openRequestedReads(asker)
  asAgent.context.actorContext = { ...member.actorContext,
    actor: { actorType: 'agent', actorId: AGENT_ID as never, roles: [] } } as never
  await assert.rejects(assertProjectWriteDestination(asAgent.context, write), NOBODY_ASKING)

  // A channel-policy replay is the platform's, not the person's.
  const replay = projectRun()
  ownRecords(replay.consumedSources)
  replay.consumedSources.openRequestedReads(asker)
  replay.context.actorContext = { ...member.actorContext,
    actionContext: { ...member.actorContext.actionContext, purpose: 'channel.policy' } } as never
  await assert.rejects(assertProjectWriteDestination(replay.context, write), NOBODY_ASKING)
})

test('project-only publication needs no human roster, and an unrelated project stays restricted', async () => {
  const { context, consumedSources } = projectRun()
  context.actorContext = { ...context.actorContext,
    actor: { actorType: 'agent', actorId: context.agentId as never },
    tenant: { organizationId: member.organizationId, teamId: member.teamId as never },
    actionContext: { requestId: 'unattended-project-publication' },
  }
  context.prisma.projectMember.findMany = () => { throw new Error('Unexpected audience enumeration') }
  consumedSources.add({ scopeType: 'project', scopeId: PROJECT_ID })
  await assertProjectWriteDestination(context, write)
  consumedSources.add({ scopeType: 'project', scopeId: 'another-project' })
  await assert.rejects(assertProjectWriteDestination(context, write), NOBODY_ASKING)
  await assert.rejects(assertProjectWriteDestination(context, write), /a project that is not open to the whole team/)
})
