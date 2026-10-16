import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { PgRealtimeTransport } from '@nessie/runtime'
import { CallIncomingEventSchema, parseOrganizationId, parseTeamId, WsEventSchema } from '@nessie/schemas'
import { Pool } from 'pg'
import Fastify from 'fastify'

import { publishCallStartedRealtime } from '@nessie/team-admin'
import { registerCallRoutes } from '../src/routes/calls.js'
import type { RouteDeps } from '../src/routes/types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('bound call reads hydrate exact-team UOA names while durable events keep only the stable reference', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const realtime = new PgRealtimeTransport(pool, process.env.DATABASE_URL as string)
  const app = Fastify({ logger: false })
  const suffix = randomUUID()
  const organizationId = randomUUID()
  const callerId = randomUUID()
  const inviteeId = randomUUID()
  const externalOrgId = `uoa-org-${suffix}`
  const externalTeamId = `uoa-team-${suffix}`
  const callerSub = `uoa-sub-caller-${suffix}`
  const inviteeSub = `uoa-sub-invitee-${suffix}`
  const callerIdentity = {
    organizationId: externalOrgId,
    subject: callerSub,
    teamId: externalTeamId,
    tokenVersion: 3,
  }
  const anchorProjectId = randomUUID()
  const teamId = randomUUID()
  const productProjectId = randomUUID()
  const channelId = randomUUID()
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const environment = {
    UOA_BASE_URL: process.env.UOA_BASE_URL,
    UOA_CLIENT_SECRET: process.env.UOA_CLIENT_SECRET,
    UOA_CONFIG_JWT_KID: process.env.UOA_CONFIG_JWT_KID,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64,
    UOA_CONFIG_URL: process.env.UOA_CONFIG_URL,
    UOA_DOMAIN: process.env.UOA_DOMAIN,
    UOA_JWKS_URL: process.env.UOA_JWKS_URL,
    UOA_REDIRECT_URL: process.env.UOA_REDIRECT_URL,
  }
  process.env['UOA_BASE_URL'] = 'https://uoa.example.test'
  process.env['UOA_CLIENT_SECRET'] = 'call-profile-test-secret'
  process.env['UOA_CONFIG_JWT_KID'] = `call-profile-${suffix}`
  process.env['UOA_CONFIG_JWT_PRIVATE_KEY_B64'] = pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString('base64')
  process.env['UOA_CONFIG_URL'] = 'https://nessie.example.test/config'
  process.env['UOA_DOMAIN'] = 'nessie.example.test'
  process.env['UOA_JWKS_URL'] = 'https://nessie.example.test/.well-known/jwks.json'
  process.env['UOA_REDIRECT_URL'] = 'https://app.example.test/auth/uoa/callback'
  const uoaRosterDeps = {
    uoaConfigured: true,
    fetchImpl: async (input: RequestInfo | URL): Promise<Response> => {
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      const pathname = url.pathname
      assert.match(pathname, new RegExp(`/teams/${externalTeamId}/members$`))
      return Response.json({ data: [
        { subject: callerSub, status: 'ACTIVE', teamRole: 'member', identity: { displayName: 'Live UOA caller' } },
        { subject: inviteeSub, status: 'ACTIVE', teamRole: 'member', identity: { displayName: 'Live UOA invitee' } },
      ], meta: { hasMore: false } })
    },
    resolveHost: async () => ['8.8.8.8'],
  }
  const actorContext = {
    actor: { actorId: callerId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
    actionContext: { requestId: randomUUID(), teamId: parseTeamId(teamId), uoaIdentity: callerIdentity },
  }

  try {
    await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId } })
    await prisma.user.create({ data: { id: callerId, uoaSub: callerSub } })
    await prisma.user.create({ data: { id: inviteeId, uoaSub: inviteeSub } })
    await prisma.organizationPrincipal.createMany({ data: [
      { organizationId, userId: callerId, uoaSub: callerSub },
      { organizationId, userId: inviteeId, uoaSub: inviteeSub },
    ] })
    await prisma.productAccountLink.create({ data: {
      organizationId,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: callerSub,
      uoaTokenVersion: 3,
      activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
      userId: callerId,
    } })
    await prisma.project.create({ data: { id: anchorProjectId, organizationId, name: null } })
    await prisma.team.create({ data: {
      id: teamId, projectId: anchorProjectId, externalOrgId, externalTeamId, name: null,
    } })
    await prisma.project.create({ data: {
      id: productProjectId, organizationId, teamId, name: `Calls ${suffix}`,
    } })
    await prisma.channel.create({ data: {
      id: channelId,
      label: 'Calls',
      slug: `calls-${suffix}`,
      organizationId,
      projectId: productProjectId,
      teamId,
      members: { create: [{ userId: callerId }, { userId: inviteeId }] },
    } })
    const call = await prisma.call.create({ data: {
      channelId,
      provider: 'jitsi',
      meetingUri: `https://meet.example.test/${suffix}`,
      status: 'ringing',
      startedById: callerId,
      ringExpiresAt: new Date(Date.now() + 30_000),
      invites: { create: { userId: inviteeId, state: 'ringing' } },
    } })
    registerCallRoutes(app, {
      authSecret: 'call-profile-bound-route-test-secret',
      getChannelIfMember: async () => ({ id: channelId }),
      getVisibleChannel: async () => ({ id: channelId }),
      prisma,
      realtimeHub: realtime,
      requireActorContext: () => actorContext,
    } as unknown as RouteDeps, uoaRosterDeps)

    const response = await app.inject({ method: 'GET', url: `/api/channels/${channelId}/call` })
    assert.equal(response.statusCode, 200)
    const callBody = response.json() as { data: {
      startedByDisplayName: string | null
      invites: Array<{ displayName: string | null }>
    } }
    assert.equal(callBody.data.startedByDisplayName, 'Live UOA caller')
    assert.equal(callBody.data.invites[0]?.displayName, 'Live UOA invitee')

    await publishCallStartedRealtime(prisma, realtime, call.id)
    const stored = await prisma.realtimeEvent.findFirstOrThrow({
      where: { recipientUserId: inviteeId, eventType: 'call.incoming' },
      orderBy: { id: 'desc' },
      select: { payload: true },
    })
    const event = WsEventSchema.parse(stored.payload)
    assert.equal(event.event, 'call.incoming')
    if (event.event !== 'call.incoming') assert.fail('expected a call.incoming event')
    assert.deepEqual(CallIncomingEventSchema.parse(event.data).caller, {
      id: callerId, displayName: null, avatarUrl: null,
    })
  } finally {
    try {
      await Promise.allSettled([app.close(), realtime.close(), pool.end()])
      await prisma.$executeRaw`DELETE FROM realtime_events WHERE organization_id = ${organizationId}::uuid`
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [callerId, inviteeId] } } })
    } finally {
      for (const [name, value] of Object.entries(environment)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      await prisma.$disconnect()
    }
  }
})
