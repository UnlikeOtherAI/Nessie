import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { redeemDeviceAuthorization, startDeviceAuthorization,
  decideDeviceAuthorization } from '../src/services/mcp-agent/device-authorization.js'
import type { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `agent-org-${suffix}`
  const externalTeamId = `agent-team-${suffix}`
  const subject = `agent-person-${suffix}`
  const org = await prisma.organization.create({ data: { name: 'Product container', externalOrgId } })
  const project = await prisma.project.create({ data: { name: 'Product project', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Product container', projectId: project.id,
    externalOrgId, externalTeamId } })
  // Legacy required profile columns are fixture scaffolding, never the authority.
  // The authority cutover removes these values after nullable reader conversion.
  const user = await prisma.user.create({ data: { email: `agent-${suffix}@example.test`, displayName: 'Legacy fixture',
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

databaseTest('agent proof is captured, capped at real expiry and uses live roles without a local membership', async (t) => {
  const f = await fixture(t)
  const { credential, token } = await mintAgentAccessCredential(f.prisma, f.input, f.authorize)
  assert.equal(credential.expiresAt.getTime(), f.proof.expiresAt.getTime())
  const verified = await verifyAgentAccessCredential(f.prisma, token, f.authorize)
  assert.equal(verified.ok, true)
  if (!verified.ok) return
  assert.deepEqual(verified.actorContext.actionContext.uoaIdentity, f.identity)
  assert.deepEqual(verified.actorContext.actor.roles, ['admin'])
  assert.equal(await f.prisma.organizationMember.count({ where: { userId: f.user.id } }), 0)
})

databaseTest('deprovisioning refuses the next agent call before an event arrives; outage stays retryable', async (t) => {
  const f = await fixture(t)
  const { token } = await mintAgentAccessCredential(f.prisma, f.input, f.authorize)
  const denied = await verifyAgentAccessCredential(f.prisma, token, async () => ({ status: 'forbidden' }))
  assert.equal(denied.ok, false)
  if (!denied.ok) assert.equal(denied.code, 'AGENT_CREDENTIAL_REVOKED')
  const unavailable = await verifyAgentAccessCredential(f.prisma, token, async () => ({ status: 'unavailable' }))
  assert.equal(unavailable.ok, false)
  if (!unavailable.ok) assert.equal(unavailable.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  assert.equal((await verifyAgentAccessCredential(f.prisma, token, f.authorize)).ok, true)
})

databaseTest('malformed and legacy proof cannot turn an existing credential into local access', async (t) => {
  const f = await fixture(t)
  const { credential, token } = await mintAgentAccessCredential(f.prisma, f.input, f.authorize)
  for (const identity of [{ subject: 'only-a-subject' }, { subject: f.identity.subject,
    organizationId: f.identity.organizationId, teamId: f.identity.teamId, tokenVersion: f.identity.tokenVersion },
    { ...f.identity, subject: 'different-person' }, { ...f.identity, teamId: 'different-team' }]) {
    await f.prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { uoaIdentity: identity } })
    let calls = 0
    const verified = await verifyAgentAccessCredential(f.prisma, token, async () => { calls++; return { status: 'allowed',
      role: 'owner', externalTeamIds: [], teamRoles: {} } })
    assert.equal(verified.ok, false)
    assert.equal(calls, 0)
  }
})

databaseTest('a transient mint failure rolls back redemption so the approved request recovers itself', async (t) => {
  const f = await fixture(t)
  const started = await startDeviceAuthorization(f.prisma, { clientName: `Test-${randomUUID()}`, scopes: ['boards_read'] })
  const pending = await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { userCode: started.userCode } })
  await decideDeviceAuthorization(f.prisma, { approve: true, approvedScopes: ['boards_read'],
    organizationId: f.input.organizationId, projectId: f.input.projectId, requestId: pending.id,
    teamId: f.input.teamId, uoaIdentity: f.identity, userId: f.user.id })
  const first = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode },
    async () => ({ status: 'unavailable' }))
  assert.equal(first.kind, 'authorization_pending')
  assert.equal((await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: pending.id } })).redeemedAt, null)
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 0)
  const next = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode }, f.authorize)
  assert.equal(next.kind, 'issued')
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 1)
})
