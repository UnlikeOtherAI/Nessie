import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type McpCredentialPrincipalType } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { registerMcpCredentialRoutes } from '../src/routes/mcp/credentials.js'
import type { McpSubRegistrarContext } from '../src/routes/mcp/shared.js'
import { RateLimiter } from '../src/services/rate-limit.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type Target = { principalType: McpCredentialPrincipalType; principalId: string }
const key = (target: Target) => `${target.principalType}:${target.principalId}`

dbTest('selected-team org-shared credential list/PUT/DELETE contain every principal before side effects', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const ids = { organizationId: randomUUID(), actorId: randomUUID(), sameUserId: randomUUID(),
    siblingUserId: randomUUID(), teamA: randomUUID(), teamB: randomUUID(),
    projectA: randomUUID(), projectB: randomUUID(), channelA: randomUUID(), channelB: randomUUID(),
    agentA: randomUUID(), agentB: randomUUID(), catalogId: randomUUID(), instanceId: randomUUID() }
  const allowed: Target[] = [
    { principalType: 'user', principalId: ids.actorId },
    { principalType: 'user', principalId: ids.sameUserId },
    { principalType: 'organization', principalId: ids.organizationId },
    { principalType: 'team', principalId: ids.teamA },
    { principalType: 'project', principalId: ids.projectA },
    { principalType: 'channel', principalId: ids.channelA },
    { principalType: 'agent', principalId: ids.agentA },
  ]
  const denied: Target[] = [
    { principalType: 'user', principalId: ids.siblingUserId },
    { principalType: 'team', principalId: ids.teamB },
    { principalType: 'project', principalId: ids.projectB },
    { principalType: 'channel', principalId: ids.channelB },
    { principalType: 'agent', principalId: ids.agentB },
  ]
  const vaultWrites: string[] = []
  let passed = false
  try {
    await prisma.organization.create({ data: { id: ids.organizationId,
      name: `Credential targets ${ids.organizationId}` } })
    await prisma.user.createMany({ data: [ids.actorId, ids.sameUserId, ids.siblingUserId].map(id => ({
      id, displayName: 'Local fixture person', email: `${id}@example.test`,
    })) })
    await prisma.organizationMember.createMany({ data: [ids.actorId, ids.sameUserId, ids.siblingUserId].map(userId => ({
      organizationId: ids.organizationId, userId, role: userId === ids.actorId ? 'owner' as const : 'member' as const,
    })) })
    for (const [projectId, teamId, channelId, agentId] of [
      [ids.projectA, ids.teamA, ids.channelA, ids.agentA],
      [ids.projectB, ids.teamB, ids.channelB, ids.agentB],
    ] as const) {
      await prisma.project.create({ data: { id: projectId, organizationId: ids.organizationId, name: projectId } })
      await prisma.team.create({ data: { id: teamId, projectId, name: teamId } })
      await prisma.project.update({ where: { id: projectId }, data: { teamId } })
      await prisma.channel.create({ data: { id: channelId, organizationId: ids.organizationId,
        projectId, teamId, slug: channelId, label: channelId } })
      await prisma.agent.create({ data: { id: agentId, organizationId: ids.organizationId,
        projectId, teamId, name: agentId, systemManaged: false } })
      // An org owner deliberately belongs to BOTH teams/projects/channels; selected-team scope still wins.
      await prisma.teamMember.create({ data: { teamId, userId: ids.actorId, role: 'owner' } })
      await prisma.projectMember.create({ data: { projectId, userId: ids.actorId } })
      await prisma.channelMember.create({ data: { channelId, userId: ids.actorId } })
    }
    await prisma.teamMember.createMany({ data: [
      { teamId: ids.teamA, userId: ids.sameUserId }, { teamId: ids.teamB, userId: ids.siblingUserId },
    ] })
    await prisma.mcpCatalogEntry.create({ data: { id: ids.catalogId, organizationId: ids.organizationId,
      name: `selected-credential-${ids.catalogId}`, label: 'Credential target fixture', description: 'Local test only',
      protocol: 'http', authMethod: 'api_key',
      authConfig: { method: 'api_key', headerName: 'X-API-Key', valuePrefix: '' },
      createdBy: ids.actorId } })
    await prisma.mcpServerInstance.create({ data: { id: ids.instanceId, catalogEntryId: ids.catalogId,
      organizationId: ids.organizationId, scopeType: 'organization', scopeId: ids.organizationId,
      installedBy: ids.actorId } })
    await prisma.mcpServerCredentialOverride.createMany({ data: [...allowed, ...denied].map(target => ({
      ...target, instanceId: ids.instanceId, credentialRef: `secret_fixture_${target.principalId}`,
    })) })
    const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: ids.actorId, roles: ['owner'] },
      tenant: { organizationId: ids.organizationId, teamId: ids.teamA, projectId: ids.projectA },
      actionContext: { requestId: ids.instanceId } }
    // Only the limiter's counter backend is fake, avoiding global IP buckets/pruning in the shared DB.
    const rateLimiter = new RateLimiter({ $queryRaw: async () => [{ count: 1 }],
      $executeRaw: async () => 0 } as unknown as PrismaClient, { error: () => {} })
    registerMcpCredentialRoutes(app, { prisma, requireActorContext: () => actor, requireOrgAdmin: () => true,
      rateLimiter, config: { api: { rateLimit: {
        mcpSecretWriteIp: { max: 1000, windowMs: 60_000 },
        mcpSecretWriteAccount: { max: 1000, windowMs: 60_000 },
      } } },
      mcpSecretStore: { put: async ({ accessToken }: { accessToken: string }) => {
        vaultWrites.push(accessToken)
        return `secret_authorized_${vaultWrites.length}`
      } },
    } as unknown as McpSubRegistrarContext)
    const url = `/api/v1/integrations/mcp/instances/${ids.instanceId}/credentials`
    const snapshot = () => prisma.mcpServerCredentialOverride.findMany({
      where: { instanceId: ids.instanceId }, orderBy: { id: 'asc' },
    })
    const auditCount = () => prisma.auditLog.count({ where: {
      organizationId: ids.organizationId, resourceType: 'mcp_instance', resourceId: ids.instanceId,
    } })
    const before = await snapshot()
    const beforeAudit = await auditCount()
    const listed = await app.inject({ method: 'GET', url })
    assert.equal(listed.statusCode, 200, listed.body)
    assert.deepEqual(listed.json<{ data: Target[] }>().data.map(key).sort(), allowed.map(key).sort())
    assert.equal(listed.body.includes('credentialRef'), false)
    assert.equal(listed.body.includes('secret_fixture_'), false)
    for (const target of denied) {
      const put = await app.inject({ method: 'PUT', url,
        payload: { ...target, secret: 'fixture-sibling-secret-must-not-store' } })
      assert.equal(put.statusCode, 404, `${key(target)}: ${put.body}`)
      assert.equal(put.json<{ error: { code: string } }>().error.code, 'MCP_CREDENTIAL_PRINCIPAL_NOT_FOUND')
      const remove = await app.inject({ method: 'DELETE', url: `${url}/${target.principalType}/${target.principalId}` })
      assert.equal(remove.statusCode, 404, `${key(target)}: ${remove.body}`)
      assert.equal(remove.json<{ error: { code: string } }>().error.code, 'MCP_CREDENTIAL_PRINCIPAL_NOT_FOUND')
      assert.equal(vaultWrites.length, 0, 'sibling target must be refused before the vault')
      assert.deepEqual(await snapshot(), before, 'refusal preserves all existing credential rows')
      assert.equal(await auditCount(), beforeAudit, 'refusal records no successful credential mutation')
    }
    for (const target of allowed) {
      const saved = await app.inject({ method: 'PUT', url,
        payload: { ...target, secret: 'fixture-authorized-secret' } })
      assert.equal(saved.statusCode, 200, `${key(target)}: ${saved.body}`)
      assert.equal(saved.json<{ data: Target }>().data.principalId, target.principalId)
      assert.equal(saved.body.includes('credentialRef'), false)
      assert.equal(saved.body.includes('fixture-authorized-secret'), false)
      const row = await prisma.mcpServerCredentialOverride.findUniqueOrThrow({ where: {
        instanceId_principalType_principalId: { instanceId: ids.instanceId, ...target },
      } })
      assert.equal(row.credentialRef, `secret_authorized_${vaultWrites.length}`)
    }
    assert.equal(vaultWrites.length, allowed.length)
    for (const target of allowed) {
      const removed = await app.inject({ method: 'DELETE',
        url: `${url}/${target.principalType}/${target.principalId}` })
      assert.equal(removed.statusCode, 204, `${key(target)}: ${removed.body}`)
    }
    const retained = await snapshot()
    assert.deepEqual(retained.map(key).sort(), denied.map(key).sort())
    assert.deepEqual(retained, before.filter(row => denied.some(target => key(target) === key(row))))
    const empty = await app.inject({ method: 'GET', url })
    assert.equal(empty.statusCode, 200, empty.body)
    assert.deepEqual(empty.json<{ data: unknown[] }>().data, [])
    assert.equal(vaultWrites.length, allowed.length, 'listing/deleting never writes another secret')
    assert.equal(await auditCount(), beforeAudit + 2 * allowed.length)
    passed = true
  } finally {
    if (!passed) console.warn('Failed selected-team MCP credential fixture retained', ids)
    try {
      await app.close()
      if (passed) {
        await prisma.mcpCatalogEntry.delete({ where: { id: ids.catalogId } })
        await prisma.agent.deleteMany({ where: { id: { in: [ids.agentA, ids.agentB] } } })
        await prisma.organization.delete({ where: { id: ids.organizationId } })
        await prisma.user.deleteMany({ where: { id: { in: [ids.actorId, ids.sameUserId, ids.siblingUserId] } } })
      }
    } finally { await prisma.$disconnect() }
  }
})
