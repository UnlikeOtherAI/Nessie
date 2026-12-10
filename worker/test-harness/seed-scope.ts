import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

export type SeedScope = {
  agentId: string
  channelId: string
  organizationId: string
  projectId: string
  teamId: string
  userId: string
}

// One isolated organization per harness invocation so seeded rows never
// collide with (or leak into) real team data.
export const seedScope = async (
  prisma: PrismaClient,
  label: string,
  role: 'member' | 'owner' = 'owner',
): Promise<SeedScope> => {
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({
    data: { name: `mock-llm-${label}-${suffix}` },
  })
  const project = await prisma.project.create({
    data: { name: `mock-llm-project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `mock-llm-team-${suffix}`, projectId: project.id },
  })
  const channel = await prisma.channel.create({
    data: {
      label: `mock-llm-${label}-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      slug: `mock-llm-${label}-${suffix}`,
      teamId: team.id,
    },
  })
  const user = await prisma.user.create({
    data: { displayName: `Mock LLM ${suffix}`, email: `mock-llm-${suffix}@example.com` },
  })
  await Promise.all([
    prisma.organizationMember.create({
      data: { organizationId: organization.id, role, userId: user.id },
    }),
    prisma.projectMember.create({
      data: { projectId: project.id, role, userId: user.id },
    }),
    prisma.teamMember.create({
      data: { role, teamId: team.id, userId: user.id },
    }),
    prisma.channelMember.create({
      data: { channelId: channel.id, role, userId: user.id },
    }),
  ])
  const agent = await prisma.agent.create({
    data: {
      name: `mock-llm-agent-${suffix}`,
      organizationId: organization.id,
      ownerUserId: user.id,
      projectId: project.id,
      systemPrompt: 'You are a deterministic smoke-test assistant. Keep answers short.',
      teamId: team.id,
    },
  })
  return {
    agentId: agent.id,
    channelId: channel.id,
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    userId: user.id,
  }
}
