import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'

import { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  parseOrganizationId,
  parseTeamId,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import { PgRealtimeTransport, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { UoaRosterDeps } from '@nessie/team-admin'

import { runAgentBindChannelTool } from '../../src/run/pa-tools/agent-placement.js'
import { runAgentCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { RunAuthorityUnavailableError } from '../../src/run/run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()

databaseTest('PA agent create and bind forward the admitted actor to the exact live team roster', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const realtimeTransport = new PgRealtimeTransport(pool, process.env.DATABASE_URL ?? '')
  const suffix = randomUUID()
  const organizationId = parseOrganizationId(randomUUID())
  const projectId = randomUUID()
  const teamId = parseTeamId(randomUUID())
  const channelId = randomUUID()
  const actorId = randomUUID()
  const ownerId = randomUUID()
  const actorSubject = `pa-actor-${suffix}`
  const ownerSubject = `pa-owner-${suffix}`
  const externalOrgId = `pa-org-${suffix}`
  const externalTeamId = `pa-team-${suffix}`
  const identity: UoaSessionIdentity = {
    organizationId: externalOrgId,
    subject: actorSubject,
    teamId: externalTeamId,
    tokenVersion: 4,
  }
  const variables = {
    UOA_BASE_URL: 'https://uoa.test',
    UOA_CLIENT_SECRET: 'test-only-secret',
    UOA_CONFIG_JWT_KID: `pa-${suffix}`,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
    UOA_CONFIG_URL: 'https://uoa.test/config',
    UOA_DOMAIN: 'nessie.test',
    UOA_JWKS_URL: 'https://uoa.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
  }
  const previousEnv = Object.fromEntries(
    Object.keys(variables).map((key) => [key, process.env[key]]),
  )
  Object.assign(process.env, variables)
  const calls: { path: string; assertion?: string }[] = []
  const fetchImpl: NonNullable<UoaRosterDeps['fetchImpl']> = async (url, init) => {
    const parsed = new URL(String(url))
    calls.push({
      path: parsed.pathname,
      ...(new Headers(init.headers).get('X-UOA-Subject-Assertion')
        ? { assertion: new Headers(init.headers).get('X-UOA-Subject-Assertion') ?? undefined }
        : {}),
    })
    if (parsed.pathname.endsWith('/org/me')) {
      return Response.json({ org: {
        org_id: externalOrgId,
        org_role: 'owner',
        teams: [externalTeamId],
        team_roles: { [externalTeamId]: 'admin' },
      } })
    }
    if (parsed.pathname.endsWith('/members')) {
      assert.equal(parsed.pathname,
        `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`,
        'roster reads must use the selected organization and team bindings')
      assert.equal(parsed.searchParams.get('status'), 'ACTIVE')
      return Response.json({ data: [
        {
          subject: actorSubject,
          status: 'ACTIVE',
          role: 'admin',
          orgRole: 'owner',
          identity: { displayName: 'Live acting person' },
        },
        {
          subject: ownerSubject,
          status: 'ACTIVE',
          role: 'member',
          orgRole: 'member',
          identity: { displayName: 'Live target owner' },
        },
      ], meta: { hasMore: false } })
    }
    return Response.json({}, { status: 404 })
  }
  const resolveHost: NonNullable<UoaRosterDeps['resolveHost']> = async () => ['8.8.8.8']
  const rosterDeps: UoaRosterDeps = { fetchImpl, resolveHost }
  const entitlements: ResolveLiveEntitlementsDeps = {
    fetchImpl,
    resolveHost,
    settings: {
      authBaseUrl: 'https://uoa.test',
      clientSecret: variables.UOA_CLIENT_SECRET,
      configUrl: variables.UOA_CONFIG_URL,
      kid: variables.UOA_CONFIG_JWT_KID,
      privateKeyPem: privateKey,
      sourceDomain: variables.UOA_DOMAIN,
    },
  }

  let organizationCreated = false
  try {
    await prisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
      organizationCreated = true
      await tx.user.createMany({ data: [
        { id: actorId, uoaSub: actorSubject },
        { id: ownerId, uoaSub: ownerSubject },
      ] })
      await tx.organizationPrincipal.createMany({ data: [
        { organizationId, userId: actorId, uoaSub: actorSubject },
        { organizationId, userId: ownerId, uoaSub: ownerSubject },
      ] })
      await tx.project.create({ data: { id: projectId, name: null, organizationId } })
      await tx.team.create({ data: {
        id: teamId, projectId, name: null, externalOrgId, externalTeamId,
      } })
      await tx.project.update({ where: { id: projectId }, data: { teamId } })
      await tx.productAccountLink.create({ data: {
        activeOrgId: externalOrgId,
        activeTeamId: externalTeamId,
        organizationId,
        productSlug: 'nessie',
        status: 'linked',
        uoaSub: actorSubject,
        uoaTokenVersion: identity.tokenVersion,
        userId: actorId,
      } })
      await tx.channel.create({ data: {
        id: channelId,
        label: 'Team room',
        members: { create: [{ userId: actorId }] },
        organizationId,
        projectId,
        slug: `pa-bound-${suffix}`,
        teamId,
        visibility: 'public',
      } })
      await tx.policyRule.create({ data: {
        action: 'bind',
        bindings: { create: { actorId: 'owner', actorType: 'role' } },
        createdBy: actorId,
        effect: 'allow',
        organizationId,
        priority: 10,
        resourceType: 'agent',
        scope: 'organization',
        scopeId: organizationId,
      } })
    })

    const paAgentId = randomUUID()
    const baseContext = {
      actorContext: AuthorizedActionContextSchema.parse({
        actor: { actorId: paAgentId, actorType: 'agent', roles: ['system'] },
        tenant: { organizationId, projectId, teamId },
        actionContext: {
          effectiveUserId: actorId,
          requestId: randomUUID(),
          uoaIdentity: identity,
        },
      }),
      agentId: paAgentId,
      agentKind: 'personal_assistant',
      channel: { id: channelId, organizationId, owningTeamId: teamId, systemChannelType: null },
      ledgerIdentity: null,
      prisma,
      realtimeTransport,
      run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
      toolCallId: randomUUID(),
    } satisfies BuiltinToolRuntimeContext
    const toolContext: BuiltinToolRuntimeContext = {
      ...baseContext,
      uoaEntitlementDeps: entitlements,
      uoaRosterDeps: rosterDeps,
    }
    const unavailableContext: BuiltinToolRuntimeContext = {
      ...toolContext,
      uoaEntitlementDeps: {
        ...entitlements,
        fetchImpl: async () => Response.json({}, { status: 503 }),
      },
    }

    const missingIdentityContext: BuiltinToolRuntimeContext = {
      ...toolContext,
      actorContext: AuthorizedActionContextSchema.parse({
        ...toolContext.actorContext,
        actionContext: { ...toolContext.actorContext.actionContext, uoaIdentity: undefined },
      }),
    }
    await assert.rejects(
      runAgentCreateTool(missingIdentityContext, { name: `No identity ${suffix}` }),
      (error: unknown) => error instanceof Error
        && error.message.includes('current organisation or team access'),
    )
    assert.equal(await prisma.agent.count({ where: { organizationId } }), 0)

    await assert.rejects(
      runAgentCreateTool(unavailableContext, { name: `UOA outage ${suffix}` }),
      RunAuthorityUnavailableError,
    )
    assert.equal(await prisma.agent.count({ where: { organizationId } }), 0)

    const wrongTeamId = parseTeamId(randomUUID())
    const otherTeamContext: BuiltinToolRuntimeContext = {
      ...toolContext,
      actorContext: {
        ...toolContext.actorContext,
        tenant: { ...toolContext.actorContext.tenant, teamId: wrongTeamId },
      },
      channel: { ...toolContext.channel, owningTeamId: wrongTeamId },
    }
    await assert.rejects(
      runAgentCreateTool(otherTeamContext, { name: `Wrong team ${suffix}` }),
      (error: unknown) => error instanceof Error
        && error.message.includes('current organisation or team access'),
    )
    assert.equal(await prisma.agent.count({ where: { organizationId } }), 0)

    const result = await runAgentCreateTool(toolContext, {
      name: `Bound PA agent ${suffix}`,
      ownerUserId: ownerId,
    })
    const agent = await prisma.agent.findFirstOrThrow({
      where: { organizationId, name: `Bound PA agent ${suffix}` },
      select: { id: true, ownerUserId: true },
    })
    assert.equal(agent.ownerUserId, ownerId, 'owner target stays distinct from the admitted actor')
    assert.match(result.outputPreview, new RegExp(`/admin/agents/${agent.id}`))

    await assert.rejects(
      runAgentBindChannelTool(unavailableContext, { agentId: agent.id, channelId }),
      RunAuthorityUnavailableError,
    )
    assert.equal(await prisma.agentBinding.count({ where: { agentId: agent.id, channelId } }), 0)

    await runAgentBindChannelTool(toolContext, {
      agentId: agent.id,
      channelId,
    })
    assert.equal(await prisma.agentBinding.count({ where: { agentId: agent.id, channelId } }), 1)
    const membershipRows = await Promise.all([
      prisma.organizationMember.count({ where: { organizationId } }),
      prisma.teamMember.count({ where: { teamId } }),
    ])
    assert.deepEqual(membershipRows, [0, 0], 'bound authority never depends on mirrored membership rows')
    const profiles = await prisma.user.findMany({ where: { id: { in: [actorId, ownerId] } },
      select: { displayName: true, email: true, avatarUrl: true, passwordHash: true } })
    assert.deepEqual(profiles, [
      { displayName: null, email: null, avatarUrl: null, passwordHash: null },
      { displayName: null, email: null, avatarUrl: null, passwordHash: null },
    ])
    const rosterCalls = calls.filter(({ path }) => path.endsWith('/members'))
    assert.ok(rosterCalls.length >= 2, 'create and bind each re-read the current team roster')
    assert.ok(rosterCalls.every(({ assertion }) => assertion),
      'the current human identity is sent as a subject assertion on each roster read')
  } finally {
    if (organizationCreated) {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [actorId, ownerId] } } })
    }
    await prisma.$disconnect()
    await realtimeTransport.close()
    await pool.end()
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
