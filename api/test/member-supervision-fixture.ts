import type { PrismaClient } from '@prisma/client'
import { personDmKey, sharedAgentDmKey, type AuthorizedActionContext } from '@nessie/schemas'

/**
 * Two organisations, the first with two teams, and the people the
 * supervision refusals are about (docs/standards/member-supervision.md):
 *
 * - `admin`, an admin of team one (and of team two), the reader;
 * - `otherTeamAdmin`, an admin of the same organisation standing in team two;
 * - `otherOrgAdmin`, an admin of another organisation;
 * - `member`, an ordinary member of team one;
 * - `child` and `sibling`, members of team one the tests mark as supervised;
 *   `child` is in team two as well, with a conversation there;
 * - `unsupervised`, a member nobody marks.
 *
 * Team one's rooms: the child's conversation with an agent, a group of the
 * child, the sibling, the member and an agent, a people-only conversation of
 * the child and the sibling, a room of the child and the member that gained
 * an agent after its first message, and the unsupervised member's
 * conversation with the agent.
 *
 * Everything is said after `markedAt`: a test that marks the child as having
 * been supervised before these conversations passes it as the mark's time,
 * since nothing said before the mark is readable.
 */
export type SupervisionFixture = Awaited<ReturnType<typeof seedSupervision>>

export const seedSupervision = async (prisma: PrismaClient, suffix: string) => {
  const short = suffix.slice(0, 8)
  const orgA = await prisma.organization.create({ data: { name: `sup-a-${suffix}` } })
  const orgB = await prisma.organization.create({ data: { name: `sup-b-${suffix}` } })
  const projectOne = await prisma.project.create({ data: { name: `sup-1-${suffix}`, organizationId: orgA.id } })
  const projectTwo = await prisma.project.create({ data: { name: `sup-2-${suffix}`, organizationId: orgA.id } })
  const projectB = await prisma.project.create({ data: { name: `sup-b-${suffix}`, organizationId: orgB.id } })
  const teamOne = await prisma.team.create({ data: { name: `one-${suffix}`, projectId: projectOne.id } })
  const teamTwo = await prisma.team.create({ data: { name: `two-${suffix}`, projectId: projectTwo.id } })
  const teamB = await prisma.team.create({ data: { name: `b-${suffix}`, projectId: projectB.id } })

  const person = async (name: string, organizationId: string, role: 'admin' | 'member', teams: string[]) => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role } })
    for (const teamId of teams) {
      await prisma.teamMember.create({ data: { teamId, userId: user.id, role: role === 'admin' ? 'admin' : 'member' } })
    }
    return user.id
  }
  const admin = await person('admin', orgA.id, 'admin', [teamOne.id, teamTwo.id])
  const otherTeamAdmin = await person('other-team-admin', orgA.id, 'admin', [teamTwo.id])
  const otherOrgAdmin = await person('other-org-admin', orgB.id, 'admin', [teamB.id])
  const member = await person('member', orgA.id, 'member', [teamOne.id])
  const child = await person('child', orgA.id, 'member', [teamOne.id, teamTwo.id])
  const sibling = await person('sibling', orgA.id, 'member', [teamOne.id])
  const unsupervised = await person('unsupervised', orgA.id, 'member', [teamOne.id])

  const agent = await prisma.agent.create({ data: {
    name: `Digit ${short}`, organizationId: orgA.id, projectId: projectOne.id, teamId: teamOne.id,
  } })
  const agentTwo = await prisma.agent.create({ data: {
    name: `Atom ${short}`, organizationId: orgA.id, projectId: projectTwo.id, teamId: teamTwo.id,
  } })

  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 17, 9, minutes))
  const room = async (input: {
    label: string; type: 'dm' | 'standard'; dmKey?: string; projectId: string; teamId: string
    members: string[]; agentId?: string; agentFrom?: Date
  }) => {
    const channel = await prisma.channel.create({ data: {
      label: input.label, type: input.type, dmKey: input.dmKey ?? null,
      slug: input.type === 'standard' ? `${input.label}-${short}` : null,
      organizationId: orgA.id, projectId: input.projectId, teamId: input.teamId, visibility: 'private',
    } })
    await prisma.channelMember.createMany({ data: input.members.map((userId) => ({ channelId: channel.id, userId })) })
    if (input.agentId) {
      await prisma.agentBinding.create({ data: {
        agentId: input.agentId, channelId: channel.id, ...(input.agentFrom ? { createdAt: input.agentFrom } : {}),
      } })
    }
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: input.label } })
    return { channelId: channel.id, threadId: thread.id }
  }
  const say = (threadId: string, content: string, minutes: number, from: { userId?: string; agentId?: string }) =>
    prisma.message.create({ data: {
      threadId, content, createdAt: at(minutes), role: from.agentId ? 'assistant' : 'user',
      userId: from.userId ?? null, agentId: from.agentId ?? null,
    } })

  const childWithAgent = await room({
    label: 'child-digit', type: 'dm', projectId: projectOne.id, teamId: teamOne.id, members: [child], agentId: agent.id,
    dmKey: sharedAgentDmKey({ organizationId: orgA.id, teamId: teamOne.id, userId: child, agentId: agent.id }),
    agentFrom: at(0),
  })
  await say(childWithAgent.threadId, `What is seven times eight? ${short}`, 1, { userId: child })
  await say(childWithAgent.threadId, 'What do you get for seven times seven, first?', 2, { agentId: agent.id })

  const group = await room({
    label: 'homework-group', type: 'standard', projectId: projectOne.id, teamId: teamOne.id,
    members: [child, sibling, member], agentId: agent.id, agentFrom: at(0),
  })
  await say(group.threadId, `Can you both help with fractions ${short}`, 3, { userId: sibling })

  const peopleOnly = await room({
    label: 'siblings', type: 'dm', projectId: projectOne.id, teamId: teamOne.id, members: [child, sibling],
    dmKey: personDmKey({ organizationId: orgA.id, teamId: teamOne.id, userIds: [child, sibling] }),
  })
  await say(peopleOnly.threadId, `people-only-secret-${short}`, 4, { userId: sibling })

  const lateAgent = await room({
    label: 'late-agent', type: 'standard', projectId: projectOne.id, teamId: teamOne.id,
    members: [child, member], agentId: agent.id, agentFrom: at(20),
  })
  await say(lateAgent.threadId, `before-the-agent-${short}`, 10, { userId: member })
  await say(lateAgent.threadId, `after-the-agent-${short}`, 21, { userId: child })

  const unsupervisedWithAgent = await room({
    label: 'unsupervised-digit', type: 'dm', projectId: projectOne.id, teamId: teamOne.id,
    members: [unsupervised], agentId: agent.id, agentFrom: at(0),
    dmKey: sharedAgentDmKey({ organizationId: orgA.id, teamId: teamOne.id, userId: unsupervised, agentId: agent.id }),
  })
  await say(unsupervisedWithAgent.threadId, `unsupervised-${short}`, 5, { userId: unsupervised })

  const childInTeamTwo = await room({
    label: 'child-atom', type: 'dm', projectId: projectTwo.id, teamId: teamTwo.id, members: [child],
    agentId: agentTwo.id, agentFrom: at(0),
    dmKey: sharedAgentDmKey({ organizationId: orgA.id, teamId: teamTwo.id, userId: child, agentId: agentTwo.id }),
  })
  await say(childInTeamTwo.threadId, `team-two-${short}`, 6, { userId: child })

  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: childWithAgent.threadId, status: 'completed' } })
  const cardMessage = await say(childWithAgent.threadId, 'Which one is right?', 7, { agentId: agent.id })
  const card = await prisma.agentCard.create({ data: {
    organizationId: orgA.id, channelId: childWithAgent.channelId, threadId: childWithAgent.threadId,
    messageId: cardMessage.id, agentId: agent.id, runId: run.id, respondentUserIds: [],
    spec: { title: 'Which one is right?', actions: [{ key: 'a', label: '56' }, { key: 'b', label: '54' }] },
  } })

  const memory = await prisma.thought.create({ data: {
    content: `The child likes to work things out step by step ${short}`, contentHash: `sup-${suffix}`,
    ownerId: agent.id, ownerType: 'agent', organizationId: orgA.id, projectId: projectOne.id, teamId: teamOne.id,
    channelId: childWithAgent.channelId, userId: child, createdAt: at(8),
  } })
  const peopleOnlyMemory = await prisma.thought.create({ data: {
    content: `people-only-memory-${short}`, contentHash: `sup-p-${suffix}`,
    ownerId: agent.id, ownerType: 'agent', organizationId: orgA.id, projectId: projectOne.id, teamId: teamOne.id,
    channelId: peopleOnly.channelId, userId: child, createdAt: at(8),
  } })

  const actorOf = (userId: string, organizationId: string, teamId: string, role: 'admin' | 'member'): AuthorizedActionContext => ({
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId, teamId },
    actionContext: { requestId: `sup-${suffix}-${userId.slice(0, 6)}` },
  } as AuthorizedActionContext)

  return {
    short,
    markedAt: at(-60),
    organizationId: orgA.id,
    otherOrganizationId: orgB.id,
    teamOneId: teamOne.id,
    teamTwoId: teamTwo.id,
    users: { admin, otherTeamAdmin, otherOrgAdmin, member, child, sibling, unsupervised },
    agentId: agent.id,
    rooms: { childWithAgent, group, peopleOnly, lateAgent, unsupervisedWithAgent, childInTeamTwo },
    cardId: card.id,
    memoryIds: { memory: memory.id, peopleOnly: peopleOnlyMemory.id },
    actors: {
      admin: actorOf(admin, orgA.id, teamOne.id, 'admin'),
      adminInTeamTwo: actorOf(admin, orgA.id, teamTwo.id, 'admin'),
      otherTeamAdmin: actorOf(otherTeamAdmin, orgA.id, teamTwo.id, 'admin'),
      otherOrgAdmin: actorOf(otherOrgAdmin, orgB.id, teamB.id, 'admin'),
      member: actorOf(member, orgA.id, teamOne.id, 'member'),
      child: actorOf(child, orgA.id, teamOne.id, 'member'),
      sibling: actorOf(sibling, orgA.id, teamOne.id, 'member'),
    },
  }
}

export const cleanSupervision = async (prisma: PrismaClient, fixture: SupervisionFixture) => {
  const userIds = Object.values(fixture.users)
  await prisma.organization.deleteMany({ where: { id: { in: [fixture.organizationId, fixture.otherOrganizationId] } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
}
