import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AgentCatalogueRecordSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import type { RouteDeps } from '../src/routes/types.js'
import { projectAgentLocalInferenceAvailability } from '../src/services/local-inference-availability.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the complete row response includes owner sources and page availability within six queries', async t => {
  const envKeys = ['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID',
    'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL']
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]))
  delete process.env.UOA_DOMAIN; delete process.env.UOA_CONFIG_URL
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let queries = 0
  let drain: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('list_response_marker')) drain?.()
    else queries++
  })
  const flush = async () => {
    const seen = new Promise<void>(resolve => { drain = resolve })
    await prisma.$queryRaw`SELECT 1 AS list_response_marker`
    await seen
  }
  const org = await prisma.organization.create({ data: { name: `response-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Owner' } })
  const app = Fastify()
  const proofIds: string[] = []
  let uoaCalls = 0
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Selected' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
    await prisma.agent.createMany({ data: Array.from({ length: 100 }, (_, index) => ({
      name: `Agent ${String(index).padStart(3, '0')}`, organizationId: org.id, teamId: team.id, ownerUserId: user.id,
    })) })
    await prisma.agent.create({ data: { organizationId: org.id, name: 'AAA Personal', systemManaged: true,
      agentKind: 'personal_assistant', systemSlug: 'personal-assistant',
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    let actor = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: 'response-budget' } })
    const deps = { prisma, personDisplays: createLivePersonDisplayResolver(),
      humanAuthority: undefined as HumanAuthorityAdmission | undefined, requireActorContext: () => actor }
    registerAgentIndexRoutes(app, deps as unknown as RouteDeps)
    const overBudget: string[] = []
    const measure = async (mode: 'ordinary' | 'mixed' | 'configured' | 'hosted' | 'hosted-paused', limit: number) => {
      if ((mode === 'hosted' || mode === 'hosted-paused') && deps.humanAuthority) {
        const admitted = await prepareActorHumanAuthority(deps.humanAuthority, actor)
        assert.ok(admitted.actorContext)
        actor = admitted.actorContext // Admission is deliberately outside the handler counter.
      }
      if (mode === 'configured' || mode === 'hosted') await prisma.localInferenceHost.updateMany({
        where: { organizationId: org.id }, data: { lastSeenAt: new Date(), inventoryObservedAt: new Date() } })
      await flush(); queries = 0
      const beforeUoa = uoaCalls
      const response = await app.inject({ method: 'GET',
        url: `/api/agents?scope=all&listTab=all&projection=list-row&limit=${limit}${mode !== 'mixed' ? '&q=Agent' : ''}` })
      await flush()
      assert.equal(response.statusCode, 200, response.body)
      const rows = response.json().data as Array<Record<string, unknown>>
      assert.equal(rows.length, limit)
      assert.ok(rows.every(row => !('createdAt' in row) && !('systemPrompt' in row)), 'only list fields')
      if (mode === 'ordinary') {
        assert.ok(rows.every(row => (row.owner as { avatarSource: string }).avatarSource === 'none'))
      } else if (mode === 'mixed') {
        assert.ok(rows[0]?.availability, 'a built-in availability arrives with its row')
      } else if (mode === 'hosted-paused') {
        assert.ok(rows.every(row => (row.availability as { reason: string }).reason === 'paused'))
      } else {
        assert.ok(rows.every(row => (row.availability as { availability: string }).availability === 'online'),
          'every configured local row has its current availability')
      }
      console.log(`agents endpoint: ${mode}, ${limit} rows, ${queries} database queries, ${uoaCalls - beforeUoa} UOA calls`)
      if (mode === 'hosted') assert.equal(queries, 6, 'hosted configured rows include both live authority source reads')
      if (mode === 'hosted') assert.ok(uoaCalls - beforeUoa <= 1, 'only the owner display roster can miss admission reuse')
      if (mode === 'hosted-paused') assert.equal(queries, 4, 'paused rows need no original-owner authority reads')
      if (queries > 6) overBudget.push(`${mode}: ${limit} rows, ${queries} queries`)
    }
    for (const mode of ['ordinary', 'mixed'] as const) for (const limit of [1, 25, 100]) await measure(mode, limit)
    const agents = await prisma.agent.findMany({ where: { organizationId: org.id, systemManaged: false },
      orderBy: { name: 'asc' }, select: { id: true, updatedAt: true } })
    const computers = agents.map(() => ({ id: randomUUID(), organizationId: org.id, scopeKind: 'private' as const,
      pairingOwnerUserId: user.id, pairingTeamId: team.id, label: 'Minis fixture', status: 'online' as const }))
    await prisma.executor.createMany({ data: computers })
    const manifestDigest = 'c'.repeat(64)
    const hostIds = agents.map(() => randomUUID())
    const bindingIds = agents.map(() => randomUUID())
    await prisma.localInferenceHost.createMany({ data: hostIds.map((id, index) => ({ id, organizationId: org.id,
      custodianUserId: user.id, displayLabel: `Host ${id}`, transport: 'executor' as const, executorId: computers[index]!.id,
      lastSeenAt: new Date(), inventoryObservedAt: new Date(), inventory: [{ capabilities: ['text'], manifestDigest,
        name: 'strata', numCtxCap: 8192, remoteHost: null, remoteModel: null,
        reportedAt: new Date().toISOString(), sizeBytes: 100 }],
    })) })
    await prisma.agentLocalInferenceBinding.createMany({ data: agents.map((agent, index) => ({
      id: bindingIds[index]!, organizationId: org.id, agentId: agent.id, hostId: hostIds[index]!,
      modelName: 'strata', manifestDigest, numCtx: 8192, policyVersion: 0, capabilitySnapshot: {},
      agentEditRevision: agent.updatedAt, status: 'active' as const, preparedEditorUserId: user.id,
      preparedEditorTokenVersion: user.tokenVersion,
    })) })
    for (const [index, agent] of agents.entries()) await prisma.agent.update({ where: { id: agent.id },
      data: { provider: 'local/ollama', model: 'strata', localInferenceBindingId: bindingIds[index]! } })
    await prisma.scopedSetting.create({ data: { organizationId: org.id, scope: 'organization',
      key: 'inference.localAgents.enabled', value: true, updatedByUserId: user.id } })
    for (const limit of [1, 25, 100]) await measure('configured', limit)
    // The batched page must keep the single-record projection's ready/refusal meanings.
    for (const paused of [true, false]) {
      await prisma.localInferenceHost.update({ where: { id: hostIds[0]! },
        data: { pausedAt: paused ? new Date() : null } })
      const single = await projectAgentLocalInferenceAvailability(prisma, { agentId: agents[0]!.id,
        organizationId: org.id, callerUserId: user.id, selectedTeamId: team.id })
      const response = await app.inject({ method: 'GET',
        url: '/api/agents?listTab=all&projection=list-row&limit=1&q=Agent' })
      assert.equal(response.statusCode, 200, response.body)
      const batch = response.json().data[0].availability
      assert.deepEqual([batch.availability, batch.reason, batch.revision, batch.inference],
        [single.availability, single.reason, single.revision, single.inference])
    }
    // The real bound-owner path includes roster proof custody and batched UOA
    // authority. No local membership or persisted profile may answer for it.
    const externalOrgId = randomUUID(), externalTeamId = randomUUID(), subject = randomUUID()
    await prisma.organization.update({ where: { id: org.id }, data: { externalOrgId, name: null } })
    await prisma.team.update({ where: { id: team.id }, data: { externalOrgId, externalTeamId, name: null } })
    await prisma.user.update({ where: { id: user.id }, data: { uoaSub: subject, displayName: null, email: null } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs8', format: 'pem' }).toString()
    const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', kid: 'fixture',
      configUrl: 'https://nessie.test/config', clientSecret: 'fixture', privateKeyPem }
    Object.assign(process.env, { UOA_DOMAIN: settings.sourceDomain, UOA_CONFIG_URL: settings.configUrl,
      UOA_BASE_URL: settings.authBaseUrl, UOA_CLIENT_SECRET: settings.clientSecret, UOA_CONFIG_JWT_KID: settings.kid,
      UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
      UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json', UOA_REDIRECT_URL: 'https://nessie.test/login' })
    const proofId = randomUUID(), familyId = randomUUID()
    proofIds.push(proofId)
    const identity = { subject, organizationId: externalOrgId, teamId: externalTeamId,
      tokenVersion: 3, assuranceCredentialId: proofId }
    const encryption = 'isolated-list-response-encryption-key'
    await prisma.uoaAssuranceCredential.create({ data: { id: proofId, familyId, assuranceId: 'fixture-assurance',
      subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 3,
      clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'fixture-confidential-reference') } })
    const token = await prisma.refreshToken.create({ data: { userId: user.id, familyId, sessionId: randomUUID(),
      providerId: 'fixture-uoa', providerType: 'uoa', tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600_000) } })
    await prisma.uoaSessionCredential.create({ data: { familyId, userId: user.id, providerId: 'fixture-uoa',
      subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 3, assuranceCredentialId: proofId,
      configUrl: settings.configUrl, refreshTokenHash: randomUUID(), refreshTokenCiphertext: 'fixture',
      refreshTokenIv: 'fixture', refreshTokenAuthTag: 'fixture', refreshTokenExpiresAt: new Date(Date.now() + 600_000),
      lastLocalTokenId: token.id } })
    const transport = { assuranceResolver: createUoaAssuranceResolver(prisma, encryption),
      resolveHost: async () => ['93.184.216.34'], fetchImpl: async (url: URL) => {
        uoaCalls++
        if (url.pathname === '/org/assurance/validate') return Response.json({ ok: true, active: true,
          assurance_id: 'fixture-assurance', method: 'sso', policy_generation: 1,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60_000).toISOString() })
        if (url.pathname === '/org/me') return Response.json({ org: { org_id: externalOrgId, org_role: 'owner',
          teams: [externalTeamId], team_roles: { [externalTeamId]: 'owner' } } })
        return Response.json({ data: [{ subject, displayName: 'Live owner', status: 'ACTIVE' }], meta: { hasMore: false } })
      } }
    deps.humanAuthority = createUoaHumanAdmission(prisma, { ...transport, settings })
    deps.personDisplays = createLivePersonDisplayResolver(transport)
    const admitted = await prepareActorHumanAuthority(deps.humanAuthority, { ...actor,
      actionContext: { ...actor.actionContext, uoaIdentity: identity } })
    assert.ok(admitted.actorContext)
    actor = admitted.actorContext
    let ownerBatches = 0
    const readMany = deps.humanAuthority.readMany!
    deps.humanAuthority.readMany = async (scopes, options) => { ownerBatches++; return readMany(scopes, options) }
    for (const limit of [1, 25, 100]) await measure('hosted', limit)
    assert.equal(ownerBatches, 3, 'one owner admission batch per complete page, including cached decisions')
    await prisma.localInferenceHost.updateMany({ where: { organizationId: org.id }, data: { pausedAt: new Date() } })
    await measure('hosted-paused', 100)
    assert.equal(ownerBatches, 3, 'a paused page does not consult its model owners')
    const legacy = await app.inject({ method: 'GET', url: '/api/agents?scope=all&listTab=all&limit=1&q=Agent' })
    assert.equal(legacy.statusCode, 200, legacy.body)
    AgentCatalogueRecordSchema.array().parse(legacy.json().data)
    assert.deepEqual(overBudget, [], 'the complete list response must use six database queries or fewer')
  } finally {
    await app.close()
    await prisma.agent.updateMany({ where: { organizationId: org.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: org.id } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: org.id } })
    await prisma.executor.deleteMany({ where: { organizationId: org.id } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId: org.id } })
    await prisma.agent.deleteMany({ where: { organizationId: org.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
