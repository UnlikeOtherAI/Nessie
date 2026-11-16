import { PrismaClient } from '@prisma/client'
import { seedTeam, call, seedWorkflowFailureAlert } from '../navigation/lib/seed.mjs'

export const seed = async (api) => {
  const prisma = new PrismaClient()
  try {
    if (await prisma.user.count()) throw new Error('request-budget requires its own empty database')
    const team = await seedTeam(api)
    const me = await call('/api/auth/me', { token: team.token })
    const scope = { organizationId: me.context.organizationId, teamId: team.team.id, projectId: team.project.id }
    const session = await call('/api/auth/switch-context', { token: team.token, method: 'POST', body: scope })
    const token = session.token
    const agent = await call('/api/agents', { token, method: 'POST', body: {
      name: 'Budget Agent 000', modelTier: 'medium', visibility: 'team',
      systemPrompt: 'Help the team review its work.' } })
    await call(`/api/agents/${agent.id}/store/inventory`, { token })
    await prisma.agent.update({ where: { id: agent.id }, data: { todosEnabled: true } })
    await prisma.agent.createMany({ data: Array.from({ length: 299 }, (_, index) => ({ ...scope,
      name: `Budget Agent ${String(index + 1).padStart(3, '0')}`, ownerUserId: me.user.id,
      systemPrompt: 'Help the team review its work.', visibility: 'team', modelTier: 'medium' })) })
    const people = []
    for (let index = 0; index < 12; index++) {
      const user = await prisma.user.create({ data: {
        email: `budget-${index}@example.invalid`, displayName: `Budget Person ${index}` } })
      people.push(user.id)
      await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, userId: user.id } })
      await prisma.teamMember.create({ data: { teamId: scope.teamId, userId: user.id } })
      await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: user.id } })
    }
    for (let index = 0; index < 8; index++) {
      await call('/api/projects', { token, method: 'POST',
        body: { name: `Budget Project ${index}`, teamId: scope.teamId } })
      const channel = await call('/api/channels', { token, method: 'POST', body: {
        label: `Budget Room ${index}`, scope: 'standalone', visibility: 'public' } })
      await prisma.channelMember.create({ data: { channelId: channel.id, userId: people[0] } })
      // Keep persisted realtime frames as well as rows: fresh-page replay must be exercised.
      await call(`/api/threads/${channel.defaultThreadId}/messages`, { token, method: 'POST',
        body: { content: 'The review notes are ready for the team.' } })
      await prisma.message.createMany({ data: Array.from({ length: 11 }, (_, message) => ({
        threadId: channel.defaultThreadId, role: 'user', userId: people[0],
        content: `Review item ${message}`, replyParticipantIds: [] })) })
    }
    await seedWorkflowFailureAlert({ ...team, token })
    return { token, agentId: agent.id,
      agents: await prisma.agent.count(), channels: await prisma.channel.count(),
      projects: await prisma.project.count(), people: await prisma.user.count(),
      messages: await prisma.message.count() }
  } finally { await prisma.$disconnect() }
}
