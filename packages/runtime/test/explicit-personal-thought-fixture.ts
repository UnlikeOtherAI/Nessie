import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { computeFingerprint } from '../../memory/src/fingerprint.js'
import { sharedAgentDmKey, type AuthorizedActionContext } from '@nessie/schemas'
import { captureRunAuthorityOrigin } from '@nessie/db'

/** Local-install identities only: no SSO profile copy or external credentials. */
export const seedLocalMemory = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: `local-memory-${randomUUID()}` } })
  const people = await Promise.all(['Owner', 'Other'].map(name => prisma.user.create({
    data: { displayName: name, email: `${randomUUID()}@example.test` },
  })))
  const [user, other] = people
  if (!user || !other) throw new Error('Fixture people missing')
  await prisma.organizationMember.createMany({ data: people.map(person => ({
    organizationId: org.id, userId: person.id, role: 'member',
  })) })
  const team = async (name: string) => {
    const anchor = await prisma.project.create({ data: { name, organizationId: org.id } })
    const row = await prisma.team.create({ data: { name, projectId: anchor.id } })
    const project = await prisma.project.create({ data: { name: `${name} project`, organizationId: org.id, teamId: row.id } })
    await prisma.teamMember.createMany({ data: people.map(person => ({ teamId: row.id, userId: person.id })) })
    await prisma.projectMember.createMany({ data: people.map(person => ({ projectId: project.id, userId: person.id })) })
    return { id: row.id, projectId: project.id }
  }
  const a = await team('A')
  const b = await team('B')
  // Where a direct message really lives: a hidden team of the team's channel root, which has no members.
  const root = await prisma.project.create({ data: { name: 'Channels', organizationId: org.id, teamId: a.id,
    channelRoot: true } })
  const homes = await prisma.team.create({ data: { name: 'Direct messages', projectId: root.id, systemManaged: true } })
  const agent = await prisma.agent.create({ data: { name: 'Notes', organizationId: org.id, teamId: a.id,
    visibility: 'team', memoryEnabled: false } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, teamId: homes.id, projectId: root.id,
    type: 'dm', visibility: 'private', dmKey: sharedAgentDmKey({ agentId: agent.id, organizationId: org.id,
      teamId: a.id, userId: user.id }), members: { create: { userId: user.id } }, label: 'Notes', slug: randomUUID() } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const actor = (teamId = a.id, userId = user.id): AuthorizedActionContext => ({
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: org.id, teamId }, actionContext: { requestId: randomUUID(), teamId },
  } as AuthorizedActionContext)
  /** The owner writing to an agent in a conversation, and that agent's run. */
  const speak = async (place: { id: string; projectId: string | null; visibility: string }, agentId: string) => {
    const thread = await prisma.thread.create({ data: { channelId: place.id } })
    const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: user.id,
      content: 'Remember my meeting preferences.' } })
    const run = await prisma.run.create({ data: { agentId, threadId: thread.id,
      triggerMessageId: message.id, status: 'completed', authorityCapturePending: true } })
    await captureRunAuthorityOrigin(prisma, run.id, actor())
    return { channel: place, message, run, thread }
  }
  const home = await speak(channel, agent.id)
  const { message, run, thread } = home
  /**
   * Saved as `memory_save` saves it, in the owner's own chat unless another
   * place is given: a preference is the person's, a fact the conversation's.
   */
  const save = (content = 'At most three decisions, with uncertainty stated.', extra: Record<string, string> = {},
    at: Awaited<ReturnType<typeof speak>> = home, category: 'fact' | 'preference' = 'preference') =>
    prisma.thought.create({ data: { content, contentHash: computeFingerprint(content),
      organizationId: org.id, teamId: a.id, projectId: at.channel.projectId, channelId: at.channel.id,
      threadId: at.thread.id,
      ...(category === 'fact'
        ? { ownerId: agent.id, ownerType: 'agent' as const, audienceType: 'channel' as const,
          audienceId: at.channel.id }
        : { ownerId: user.id, ownerType: 'user' as const, audienceType: 'user' as const,
          audienceId: user.id, userId: user.id }),
      memoryCategory: category, visibility: 'private', metadata: { memory_origin: 'agent_memory_save',
        requested_by_user_id: user.id, source_message_id: at.message.id, source_channel_id: at.channel.id,
        source_thread_id: at.thread.id, source_run_id: at.run.id, ...extra },
      ...(at.channel.visibility === 'public' ? {} : { disclosureSources: { create: { organizationId: org.id,
        sourceChannelId: at.channel.id, sourceAuthorUserId: user.id } } }),
    } })
  return { a, actor, agent, b, channel, message, org, other, people, run, save, speak, thread, user }
}

export type LocalMemoryFixture = Awaited<ReturnType<typeof seedLocalMemory>>
export const cleanLocalMemory = async (prisma: PrismaClient, fixture: LocalMemoryFixture) => {
  await prisma.organization.delete({ where: { id: fixture.org.id } })
  await prisma.user.deleteMany({ where: { id: { in: fixture.people.map(person => person.id) } } })
}

/** Newer same-person records belonging to a different saving agent must not consume this agent's page. */
export const seedOtherAgentPreferences = async (prisma: PrismaClient, f: LocalMemoryFixture, count = 30) => {
  const agent = await prisma.agent.create({ data: { name: 'Other notes', organizationId: f.org.id, teamId: f.a.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: f.thread.id,
    status: 'completed', authorityCapturePending: true } })
  await captureRunAuthorityOrigin(prisma, run.id, f.actor())
  const rows = []
  for (let index = 0; index < count; index++) rows.push(await f.save(`Other agent preference ${index}`, {
    source_run_id: run.id,
  }))
  return rows
}
