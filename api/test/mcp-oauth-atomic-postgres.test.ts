import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { exchangeAuthorizationCode } from '../src/services/mcp-agent/authorization-code.js'
import { hashAuthorizationCode } from '../src/services/mcp-agent/authorization-decision.js'
import { refreshAgentAccessCredential } from '../src/services/mcp-agent/oauth-tokens.js'
import type { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound OAuth exchange rolls back outages and placement failure, then redeems once and refreshes', async () => {
  const prisma = new PrismaClient()
  const userId = randomUUID(), organizationId = randomUUID(), projectId = randomUUID(), teamId = randomUUID()
  const identity = { subject: `mcp-${userId}`, organizationId: `uoa-${organizationId}`,
    teamId: `uoa-${teamId}`, tokenVersion: 4, assuranceCredentialId: randomUUID() }
  let clientId: string | undefined
  try {
    await prisma.user.create({ data: { id: userId, uoaSub: identity.subject } })
    await prisma.organization.create({ data: { id: organizationId, externalOrgId: identity.organizationId } })
    await prisma.project.create({ data: { id: projectId, name: 'OAuth fixture', organizationId } })
    await prisma.team.create({ data: { id: teamId, projectId, externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId } })
    await prisma.uoaAssuranceCredential.create({ data: {
      id: identity.assuranceCredentialId, assuranceId: randomUUID(), subject: identity.subject,
      organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
      ciphertext: 'fixture-only', iv: 'fixture-only', authTag: 'fixture-only',
      expiresAt: new Date(Date.now() + 300_000),
    } })
    const client = await prisma.agentOAuthClient.create({ data: {
      clientName: 'Atomic fixture', redirectUris: ['https://client.example/callback'], tokenEndpointAuthMethod: 'none',
    } })
    clientId = client.id
    const code = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url')
    const request = await prisma.agentAuthorizationRequest.create({ data: {
      grant: 'authorization_code', clientName: client.clientName, oauthClientId: client.id,
      redirectUri: client.redirectUris[0], codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      authorizationCodeHash: hashAuthorizationCode(code), authorizationCodeExpiresAt: new Date(Date.now() + 300_000),
      status: 'approved', approvedByUserId: userId, approvedOrganizationId: organizationId,
      approvedProjectId: projectId, approvedTeamId: teamId, approvedUoaIdentity: identity,
      approvedScopes: ['boards_read'], requestedScopes: ['boards_read'], expiresAt: new Date(Date.now() + 300_000),
    } })
    const input = { client, code, codeVerifier: verifier, redirectUri: client.redirectUris[0],
      resource: 'https://api.example/mcp', resourceOrigins: ['https://api.example'] }
    let available = false, authorityCalls = 0
    const authorize: typeof authorizeUoaRequest = async (org, captured) => {
      authorityCalls += 1
      assert.equal(org, identity.organizationId)
      assert.deepEqual(captured, identity)
      return available ? { status: 'allowed', role: 'member', externalTeamIds: [identity.teamId] }
        : { status: 'unavailable' }
    }
    const untouched = async () => {
      const current = await prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: request.id } })
      assert.equal(current.redeemedAt, null)
      assert.equal(current.credentialId, null)
      assert.equal(await prisma.agentAccessCredential.count({ where: { userId } }), 0)
    }
    assert.equal((await exchangeAuthorizationCode(prisma, input, authorize)).kind, 'temporarily_unavailable')
    await untouched()
    available = true
    const failing = prisma.$extends({ query: { agentAuthorizationRequest: {
      update: async () => { throw new Prisma.PrismaClientKnownRequestError('synthetic placement outage',
        { code: 'P2028', clientVersion: Prisma.prismaVersion.client }) },
    } } }) as unknown as PrismaClient
    assert.equal((await exchangeAuthorizationCode(failing, input, authorize)).kind, 'temporarily_unavailable')
    await untouched()
    let reads = 0
    let releaseReads: () => void = () => undefined
    const bothRead = new Promise<void>(resolve => { releaseReads = resolve })
    const racing = prisma.$extends({ query: { agentAuthorizationRequest: {
      findUnique: async ({ args, query }) => {
        const row = await query(args)
        if (++reads === 2) releaseReads()
        await bothRead
        return row
      },
    } } }) as unknown as PrismaClient
    const outcomes = await Promise.all([
      exchangeAuthorizationCode(racing, input, authorize), exchangeAuthorizationCode(racing, input, authorize),
    ])
    assert.equal(outcomes.filter(outcome => outcome.kind === 'issued').length, 1)
    assert.equal(outcomes.filter(outcome => outcome.kind === 'invalid_grant').length, 1)
    const issued = outcomes.find(outcome => outcome.kind === 'issued')!
    assert.equal(issued.kind, 'issued')
    if (issued.kind !== 'issued') throw new Error('No credential issued')
    assert.equal(await prisma.agentAccessCredential.count({ where: { userId } }), 1)
    const refreshInput = { client, refreshToken: issued.credential.refreshToken!, scope: undefined }
    available = false
    assert.equal((await refreshAgentAccessCredential(prisma, refreshInput, authorize)).kind, 'temporarily_unavailable')
    available = true
    assert.equal((await refreshAgentAccessCredential(prisma, refreshInput, authorize)).kind, 'issued')
    assert.ok(authorityCalls >= 4)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0,
      'bound issuance never needs a restored identity mirror')
  } finally {
    await prisma.agentAccessCredential.deleteMany({ where: { userId } })
    if (clientId) await prisma.agentOAuthClient.delete({ where: { id: clientId } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: identity.assuranceCredentialId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
