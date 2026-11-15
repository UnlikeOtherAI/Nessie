import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { authorizeUoaRequest } from '../../src/services/uoa-request-authorization.js'

export const mcpUoaFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `agent-org-${suffix}`
  const externalTeamId = `agent-team-${suffix}`
  const subject = `agent-person-${suffix}`
  const org = await prisma.organization.create({ data: { name: null, externalOrgId } })
  const project = await prisma.project.create({ data: { name: 'Product project', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: null, projectId: project.id,
    externalOrgId, externalTeamId } })
  const user = await prisma.user.create({ data: { email: null, displayName: null,
    uoaSub: subject } })
  const proof = await prisma.uoaAssuranceCredential.create({ data: { id: randomUUID(), assuranceId: randomUUID(),
    subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 4, clientDomain: 'nessie.example',
    ciphertext: 'unused', iv: 'unused', authTag: 'unused', expiresAt: new Date(Date.now() + 60_000) } })
  t.after(async () => {
    await prisma.agentAuthorizationRequest.deleteMany({ where: { approvedByUserId: user.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.uoaAssuranceCredential.delete({ where: { id: proof.id } })
    await prisma.$disconnect()
  })
  const identity = { subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 4,
    assuranceCredentialId: proof.id }
  const input = { label: 'Test agent', organizationId: org.id, projectId: project.id, teamId: team.id,
    scopes: ['boards_read' as const], userId: user.id, uoaIdentity: identity }
  const authorize: typeof authorizeUoaRequest = async () => ({ status: 'allowed', role: 'admin',
    teamRoles: { [externalTeamId]: 'member' }, externalTeamIds: [externalTeamId] })
  return { prisma, user, org, proof, identity, input, authorize }
}
