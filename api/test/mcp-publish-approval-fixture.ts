import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { AuthorizedActionContextSchema, type UoaSessionIdentity } from '@nessie/schemas'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

export type Seed = {
  credentialId: string
  organizationId: string
  projectId: string
  spaceId: string
  userId: string
}

export const seed = async (prisma: PrismaClient, external?: { organizationId: string; subject: string }): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `pub ${randomUUID()}`, externalOrgId: external?.organizationId } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const user = await prisma.user.create({
    data: external ? { uoaSub: external.subject } : { displayName: 'Author', email: `pub-${randomUUID()}@example.test` },
  })
  if (!external) await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'owner', userId: user.id },
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: user.id,
      name: 'Handbook',
      organizationId: org.id,
      projectId: project.id,
      visibility: 'organization',
    },
  })
  // A real credential row: the approval carries an FK to it, so a fake id would
  // fail at the write rather than at the assertion that matters.
  const credential = await prisma.agentAccessCredential.create({
    data: {
      expiresAt: new Date(Date.now() + 86_400_000),
      label: 'Claude Code',
      organizationId: org.id,
      projectId: project.id,
      scopes: ['documents_read', 'documents_write'],
      tokenHash: randomUUID(),
      tokenPrefix: 'nag1_test',
      tokenVersion: 0,
      userId: user.id,
    },
  })
  return {
    credentialId: credential.id,
    organizationId: org.id,
    projectId: project.id,
    spaceId: space.id,
    userId: user.id,
  }
}

export const cleanup = async (prisma: PrismaClient, s: Seed) => {
  // A team's channel root names its team; let go of it before the team goes.
  await prisma.project.updateMany({ where: { organizationId: s.organizationId }, data: { teamId: null } })
  await prisma.organization.delete({ where: { id: s.organizationId } })
  await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
  await prisma.$disconnect()
}

export const contextFor = (prisma: PrismaClient, s: Seed): McpToolContext => ({
  actorContext: AuthorizedActionContextSchema.parse({
    // The credential marker is what the verifier puts here on a real call, and
    // it is what the tool pins the approval to.
    actionContext: { agentCredentialId: s.credentialId, requestId: randomUUID() },
    actor: { actorId: s.userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId },
  }),
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-publish-encryption-root' } },
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  getTask: async () => null,
  isProjectAccessibleToActor: async () => true,
  knowledge: {
    // A bypass viewer carries no disclosure viewer, so production's version
    // filter returns every page for it; the fake says the same.
    buildDisclosureViewer: () => null,
    buildViewer: async () => ({
      bypass: true,
      userId: s.userId,
      visibleAgentIds: new Set<string>(),
    }) as never,
    filterReadablePages: async (_viewer, pages) => [...pages],
    provider: createNativeKnowledgeProvider(prisma, {}),
  },
  prisma,
  scopes: ['documents_read', 'documents_write'],
})

export const publicationResolver = async (prisma: PrismaClient, s: Seed, identity?: UoaSessionIdentity) => {
  const team = await prisma.team.create({ data: { name: 'Publishing', projectId: s.projectId,
    externalOrgId: identity?.organizationId, externalTeamId: identity?.teamId } })
  if (!identity) await prisma.teamMember.create({ data: { teamId: team.id, userId: s.userId } })
  await seedDefaultPolicies(prisma, s.organizationId, s.userId)
  return AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: s.userId, roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: team.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: identity },
  })
}
