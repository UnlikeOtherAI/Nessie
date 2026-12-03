import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type UoaSessionIdentity } from '@nessie/schemas'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { requestMcpDocumentPublication } from '../src/mcp/tools/document-publish.js'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

export type Seed = {
  credentialId: string
  organizationId: string
  projectId: string
  spaceId: string
  userId: string
}

export const seed = async (prisma: PrismaClient,
  external?: { organizationId: string; subject: string }): Promise<Seed> => {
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
  await seedDefaultPolicies(prisma, org.id, user.id)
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
  return AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: s.userId, roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: team.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: identity },
  })
}

export const publicationDeliveryFixture = async (t: TestContext, identity?: UoaSessionIdentity, title = 'Draft') => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, identity)
  t.after(() => cleanup(prisma, s))
  const resolver = await publicationResolver(prisma, s, identity)
  const requester = contextFor(prisma, s)
  requester.actorContext.tenant = resolver.tenant
  const provider = createNativeKnowledgeProvider(prisma)
  const author = { organizationId: s.organizationId, authorId: s.userId, authorType: 'user' as const }
  const page = await provider.createPage({ ...author, createdBy: s.userId, spaceId: s.spaceId, title, body: 'One' })
  const ask = async () => {
    const result = await requestMcpDocumentPublication(requester, page.id)
    assert.ok('approvalId' in result && result.approvalId, JSON.stringify(result))
    return result.approvalId
  }
  const resolve = async (id: string, authority?: HumanAuthorityAdmission, db = prisma) => {
    const result = await resolveApprovalRequest(db, id, resolver, 'approved', undefined, authority)
    assert.ok(result && !('error' in result), JSON.stringify(result))
    const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
    assert.ok(approval.effectCompletedAt, approval.resolutionNote ?? 'effect did not settle')
    return approval.resolutionNote
  }
  const read = async () => (await provider.getPage(s.organizationId, page.id))!
  return { prisma, s, provider, author, page, ask, resolve, read, resolver, requester }
}
