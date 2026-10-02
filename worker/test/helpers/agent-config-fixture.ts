import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { originalContentSuiteFixture } from '../../../api/test/original-content-suite-fixture.js'

const originalForSuite = originalContentSuiteFixture()

/** Scoped product rows, with every operation admitted by its own original UOA person. */
export const withAgentConfigFixture = async (
  run: (fixture: {
    agentIds: { designer: string; hidden: string; personOwned: string; teamOwned: string }
    as: <T>(person: string, body: () => Promise<T>) => Promise<T>
    buildContext: (person: string) => BuiltinToolRuntimeContext
    deactivate: (person: string) => void
    ids: { designer: string; otherMember: string; steward: string }
    prisma: PrismaClient
    projectId: string
    organizationId: string
    teamId: string
    channelId: string
    designerChannelId: string
    threadId: string
  }) => Promise<void>,
): Promise<void> => {
  const original = originalForSuite()
  const target = original.addOrganization()
  const subjects = {
    designer: `agent-config-${randomUUID()}`,
    otherMember: `agent-config-${randomUUID()}`,
    steward: `agent-config-${randomUUID()}`,
  }
  original.state.roles.set(subjects.designer, 'owner')
  original.state.roles.set(subjects.otherMember, 'member')
  original.state.roles.set(subjects.steward, 'member')
  const [designerSession, otherSession, stewardSession] = await Promise.all([
    original.login(target.teams[0]!, subjects.designer, target.organizationId),
    original.login(target.teams[0]!, subjects.otherMember, target.organizationId),
    original.login(target.teams[0]!, subjects.steward, target.organizationId),
  ])
  const sessions = new Map([
    [designerSession.claims.sub, designerSession],
    [otherSession.claims.sub, otherSession],
    [stewardSession.claims.sub, stewardSession],
  ])
  const ids = {
    designer: designerSession.claims.sub,
    otherMember: otherSession.claims.sub,
    steward: stewardSession.claims.sub,
  }
  const organizationId = designerSession.claims.org
  const teamId = designerSession.claims.team
  assert.equal(otherSession.claims.org, organizationId)
  assert.equal(stewardSession.claims.org, organizationId)
  assert.equal(otherSession.claims.team, teamId)
  assert.equal(stewardSession.claims.team, teamId)
  const prisma = original.prisma
  const projectId = randomUUID()
  const channelId = randomUUID()
  const designerChannelId = randomUUID()
  const threadId = randomUUID()
  const agentIds = { designer: '', hidden: randomUUID(), personOwned: randomUUID(), teamOwned: randomUUID() }

  const as = <T>(person: string, body: () => Promise<T>): Promise<T> => {
    const session = sessions.get(person)
    if (!session) throw new Error('An original session for this person is required.')
    return original.runSession(session, body)
  }
  const buildContext = (person: string): BuiltinToolRuntimeContext => {
    const session = sessions.get(person)
    if (!session) throw new Error('An original session for this person is required.')
    const role = person === ids.designer ? 'owner' : 'member'
    return {
      actorContext: {
        actionContext: {
          effectiveUserId: person,
          requestId: randomUUID(),
          teamId,
          uoaIdentity: session.claims.uoaIdentity,
        },
        actor: { actorId: person, actorType: 'user', roles: [role] },
        tenant: { organizationId, projectId, teamId },
      },
      agentId: agentIds.designer,
      agentKind: 'shared',
      channel: { id: designerChannelId, organizationId, systemChannelType: null },
      consumedSources: createConsumedSourceSink(),
      ledgerIdentity: null,
      prisma,
      realtimeTransport: {},
      run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId },
      toolCallId: randomUUID(),
    } as unknown as BuiltinToolRuntimeContext
  }

  try {
    await as(ids.designer, async () => {
      await prisma.project.create({ data: { id: projectId, name: 'Agent config fixture', organizationId, teamId } })
      await prisma.channel.createMany({ data: [
        { id: channelId, label: 'Public fixture', organizationId, projectId, slug: randomUUID(), teamId, visibility: 'public' },
        { id: designerChannelId, label: 'Designer fixture', organizationId, projectId,
          slug: randomUUID(), teamId, visibility: 'public' },
      ] })
      await prisma.thread.create({ data: { channelId: designerChannelId, id: threadId, title: 'Agent config fixture' } })
      await prisma.agent.createMany({ data: [
        { id: agentIds.personOwned, name: 'Person owned fixture', organizationId, ownerUserId: ids.steward,
          projectId, role: 'assistant', systemPrompt: 'Original instructions.', teamId },
        { id: agentIds.teamOwned, name: 'Team owned fixture', organizationId, projectId,
          role: 'assistant', teamId },
      ] })
      await prisma.agentBinding.createMany({ data: [
        { agentId: agentIds.personOwned, channelId },
        { agentId: agentIds.teamOwned, channelId },
      ] })
      const designer = await prisma.agent.findFirst({
        where: { deletedAt: null, organizationId, systemSlug: 'agent-designer', teamId },
        select: { id: true },
      })
      assert.ok(designer, 'The original UOA login should provision the Agent Designer blueprint.')
      agentIds.designer = designer.id
    })
    await run({
      agentIds, as, buildContext, ids, prisma,
      deactivate: (person) => original.excludePersonFromTeam(person, target.teams[0]!),
      projectId, organizationId, teamId, channelId, designerChannelId, threadId,
    })
  } finally {
    await as(ids.designer, async () => {
      await prisma.agentBinding.deleteMany({ where: { channelId: { in: [channelId, designerChannelId] } } })
      await prisma.thread.deleteMany({ where: { id: threadId } })
      await prisma.knowledgeSpace.deleteMany({
        where: { ownerAgentId: { in: [agentIds.personOwned, agentIds.teamOwned] } },
      })
      await prisma.agent.deleteMany({
        where: { id: { in: [agentIds.personOwned, agentIds.teamOwned, agentIds.hidden] } },
      })
      await prisma.channel.deleteMany({ where: { id: { in: [channelId, designerChannelId] } } })
      await prisma.project.deleteMany({ where: { id: projectId } })
    })
  }
}
