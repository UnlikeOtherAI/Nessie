import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { redeemDeviceAuthorization, startDeviceAuthorization }
  from '../src/services/mcp-agent/device-authorization.js'
import { decideAgentAuthorization } from '../src/services/mcp-agent/authorization-decision.js'
import { mcpUoaFixture as fixture } from './support/mcp-uoa-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip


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
  await decideAgentAuthorization(f.prisma, { approve: true, approvedScopes: ['boards_read'],
    grant: 'device_code',
    organizationId: f.input.organizationId, projectId: f.input.projectId, requestId: pending.id,
    teamId: f.input.teamId, uoaIdentity: f.identity, userId: f.user.id })
  const first = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode },
    async () => ({ status: 'unavailable' }))
  assert.equal(first.kind, 'authorization_pending')
  const retainedRequest = await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: pending.id } })
  assert.equal(retainedRequest.redeemedAt, null)
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 0)
  const next = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode }, f.authorize)
  assert.equal(next.kind, 'issued')
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 1)
})
