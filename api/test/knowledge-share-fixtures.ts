import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureMyDocsSpace } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import { registerKnowledgeShareRoutes } from '../src/routes/knowledge-shares.js'
import { registerKnowledgeSharedWithMeRoutes } from '../src/routes/knowledge-shared-with-me.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
export const dbTest = process.env.DATABASE_URL ? test : test.skip

export type Seed = {
  granteeId: string
  organizationId: string
  ownerId: string
  personalSpaceId: string
  prisma: PrismaClient
  projectId: string
  teamId: string
  projectSpaceId: string
  strangerId: string
  userIds: string[]
}

export const seed = async (): Promise<Seed> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const granteeId = randomUUID()
  const strangerId = randomUUID()
  const userIds = [ownerId, granteeId, strangerId]

  await prisma.organization.create({ data: { id: organizationId, name: `kb-shares-${organizationId}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      id,
      email: `${id}@kb-shares.test`,
      displayName: ['Olivia Owner', 'Greta Grantee', 'Sam Stranger'][index],
    })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, userId: ownerId, role: 'owner' },
      { organizationId, userId: granteeId, role: 'member' },
      { organizationId, userId: strangerId, role: 'member' },
    ],
  })
  const project = await prisma.project.create({ data: { organizationId, name: 'Shares' } })
  const team = await prisma.team.create({ data: { name: 'Shares', projectId: project.id } })
  await prisma.teamMember.createMany({
    data: [ownerId, granteeId].map((userId) => ({ teamId: team.id, userId, role: 'member' as const })),
  })
  await prisma.projectMember.createMany({
    data: userIds.map((userId) => ({ projectId: project.id, userId, role: 'member' as const })),
  })
  await seedDefaultPolicies(prisma, organizationId, ownerId)

  const personal = await ensureMyDocsSpace(prisma, {
    organizationId,
    projectId: project.id,
    teamId: team.id,
    userId: ownerId,
  })
  const projectSpace = await prisma.knowledgeSpace.create({
    data: {
      name: 'Project documents',
      organizationId,
      projectId: project.id,
      visibility: 'project',
      createdBy: ownerId,
      metadata: { projectDocuments: true },
    },
    select: { id: true },
  })

  return {
    granteeId,
    organizationId,
    ownerId,
    personalSpaceId: personal.spaceId,
    prisma,
    projectId: project.id,
    projectSpaceId: projectSpace.id,
    strangerId,
    teamId: team.id,
    userIds,
  }
}

export const teardown = async (seeded: Seed): Promise<void> => {
  await seeded.prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await seeded.prisma.user.deleteMany({ where: { id: { in: seeded.userIds } } })
  await seeded.prisma.$disconnect()
}

type ActorName = 'owner' | 'grantee' | 'stranger'

export const buildApp = (
  seeded: Seed,
  readTeamPeople?: Parameters<typeof registerKnowledgeShareRoutes>[2],
) => {
  const contextFor = (userId: string, role: 'member' | 'owner'): AuthorizedActionContext => ({
    actionContext: {
      requestId: `kb-shares-${userId}`,
      ...(readTeamPeople ? { uoaIdentity: {
        organizationId: 'uoa-org-shares', subject: `uoa-${userId}`,
        teamId: 'uoa-team-shares', tokenVersion: 1,
      } } : {}),
    },
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId: seeded.organizationId, projectId: seeded.projectId, teamId: seeded.teamId },
  }) as AuthorizedActionContext

  const actors = new Map<string, AuthorizedActionContext>([
    ['owner', contextFor(seeded.ownerId, 'owner')],
    ['grantee', contextFor(seeded.granteeId, 'member')],
    ['stranger', contextFor(seeded.strangerId, 'member')],
  ])
  const app = Fastify({ logger: false })
  const deps = {
    prisma: seeded.prisma,
    knowledgeProvider: createNativeKnowledgeProvider(seeded.prisma),
    // Archiving purges the page's stored files first; no test page has any.
    fileService: { purgeKnowledgePageFiles: async () => undefined },
    requireActorContext: (request: { headers: Record<string, unknown> }) => {
      const actor = request.headers['x-kb-shares-actor']
      return typeof actor === 'string' ? actors.get(actor) : undefined
    },
  } as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1]
  registerKnowledgeBaseRoutes(app, deps)
  registerKnowledgeShareRoutes(app, deps, readTeamPeople)
  registerKnowledgeSharedWithMeRoutes(app, deps)

  const as = (actor: ActorName, input: Parameters<typeof app.inject>[0]) => app.inject({
    ...input,
    headers: { ...input.headers, 'x-kb-shares-actor': actor },
  })
  return { app, as }
}

export const dataOf = <T>(response: { json: () => unknown }): T => (response.json() as { data: T }).data
export const errorCode = (response: { json: () => unknown }): string =>
  (response.json() as { error: { code: string } }).error.code
