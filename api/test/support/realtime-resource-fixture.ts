import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createRealtimeDeliveryRouting, parseRealtimeDeliveryRouting,
  type PinnedFetch, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { parseOrganizationId, parseUserId, parseChannelId, WsEventSchema,
  type AuthorizedActionContext, type WsScope } from '@nessie/schemas'
import { createDatabaseMeasurement } from '../../../admin/e2e/interface-performance/harness/database-measurement.mjs'
import { issueSessionToken } from '../../src/auth/session.js'
import { recordAuthSession, createAuthSessionRevocationChecker } from '../../src/services/auth-session-registry.js'
import { createRequestAdmission, getAuthorizationToken } from '../../src/services/request-admission.js'
import { authorizeUoaRequest } from '../../src/services/uoa-request-authorization.js'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { RateLimiter } from '../../src/services/rate-limit.js'
import { createApiResponse } from '../../src/lib/api.js'
import { createRealtimeDeliveryEntitlements } from '../../src/realtime/delivery-entitlements.js'
import { createChannelViewerAccess } from '../../src/services/channel-viewer-access.js'

/** Isolated real PG + canonical signed UOA read; no actor/authority replacement. */
export const createRealtimeResourceFixture = async (channelCount: number, callCount = 0, owned: {
  prisma?: PrismaClient; app?: FastifyInstance; queries?: (raw: PrismaClient) => PrismaClient
} = {}) => {
  assert.ok(process.env.DATABASE_URL)
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_07')
  const raw = owned.prisma ?? new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const measurement = createDatabaseMeasurement(raw)
  const prisma = owned.queries?.(raw) ?? raw
  const app = owned.app ?? Fastify()
  const users: string[] = []
  let organizationId: string | undefined
  const restore = new Map<string, string | undefined>()
  const cleanup = async () => {
    const failures: unknown[] = []
    const attempt = async (work: () => Promise<unknown>) => {
      try { await work() } catch (error) { failures.push(error) }
    }
    try {
      await attempt(() => app.close())
      const ownedOrganizationId = organizationId
      if (ownedOrganizationId) {
        await attempt(() => prisma.project.updateMany({ where: { organizationId: ownedOrganizationId },
          data: { teamId: null } }))
        await attempt(() => prisma.organization.deleteMany({ where: { id: ownedOrganizationId } }))
      }
      await attempt(() => prisma.user.deleteMany({ where: { id: { in: users } } }))
    } finally {
      for (const [key, value] of restore) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await attempt(() => prisma.$disconnect())
    }
    if (failures.length === 1) throw failures[0]
    if (failures.length) throw new AggregateError(failures, 'Realtime resource fixture cleanup failed')
  }
  try {
    const identity = { organizationId: `resource-org-${randomUUID()}`, subject: `resource-${randomUUID()}`,
      teamId: `resource-team-${randomUUID()}`, tokenVersion: 3 }
    const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const settings = { authBaseUrl: 'https://resource-uoa.test', sourceDomain: 'resource-nessie.test',
      configUrl: 'https://resource-nessie.test/config', kid: 'resource-fixture', clientSecret: randomUUID(),
      privateKeyPem: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
    const env = { UOA_DOMAIN: settings.sourceDomain, UOA_BASE_URL: settings.authBaseUrl,
      UOA_CONFIG_URL: settings.configUrl, UOA_CONFIG_JWT_KID: settings.kid, UOA_CLIENT_SECRET: settings.clientSecret,
      UOA_JWKS_URL: 'https://resource-nessie.test/jwks', UOA_REDIRECT_URL: 'https://resource-nessie.test/callback',
      UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(settings.privateKeyPem).toString('base64') }
    for (const [key, value] of Object.entries(env)) { restore.set(key, process.env[key]); process.env[key] = value }
    const authority = { calls: 0, responseBytes: 0, selectedTeam: true, hold: undefined as Promise<void> | undefined }
    const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url, init) => {
      authority.calls += 1
      assert.equal(new URL(url).pathname, '/org/me')
      const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
      assert.ok(assertion)
      const [header, payload, signature] = assertion.split('.')
      assert.ok(header && payload && signature)
      assert.ok(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), keys.publicKey,
        Buffer.from(signature, 'base64url')))
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
      assert.equal(claims.sub, identity.subject)
      assert.equal(claims.tv, identity.tokenVersion)
      assert.equal(claims.iss, settings.sourceDomain)
      assert.equal(claims.aud, `${settings.authBaseUrl}/org`)
      assert.ok(claims.exp > Math.floor(Date.now() / 1000))
      assert.equal(claims.exp - claims.iat, 60)
      assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
      await authority.hold
      const body = JSON.stringify({ org: { org_id: identity.organizationId, org_role: 'member',
        teams: authority.selectedTeam ? [identity.teamId] : [], team_directory: [] } })
      authority.responseBytes += Buffer.byteLength(body)
      return new Response(body, { status: 200 })
    }) as PinnedFetch }
    const uoaDeps = { ...transport, settings, uoaConfigured: true } satisfies ResolveLiveEntitlementsDeps
    organizationId = randomUUID()
    const org = await prisma.organization.create({ data: { id: organizationId, name: 'PERF07 resource fixture',
      externalOrgId: identity.organizationId } })
    // Required inherited User columns contain synthetic local-fixture values,
    // never copied UOA profile fields; the controlled provider returns no profile.
    users.push(randomUUID(), randomUUID())
    // Own both ids before either INSERT. Wait for both settlements so a late
    // successful INSERT cannot commit after its sibling's failure cleaned up.
    const inserted = await Promise.allSettled(['reader', 'caller'].map((kind, index) => prisma.user.create({ data: {
      id: users[index]!, displayName: `Synthetic ${kind}`, email: `${randomUUID()}@resource.invalid`,
    } })))
    const people = inserted.map((result) => {
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
    const [reader, caller] = people
    assert.ok(reader && caller)
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Resources' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected',
      externalOrgId: identity.organizationId, externalTeamId: identity.teamId } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.createMany({ data: people.map(({ id }) => ({
      organizationId: org.id, userId: id, role: 'member' as const,
    })) })
    await prisma.teamMember.createMany({ data: people.map(({ id }) => ({ teamId: team.id, userId: id })) })
    await prisma.productAccountLink.create({ data: { organizationId: org.id, userId: reader.id,
      productSlug: 'nessie', status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
      activeOrgId: identity.organizationId, activeTeamId: identity.teamId } })
    const channelIds = Array.from({ length: channelCount }, () => randomUUID())
    await prisma.channel.createMany({ data: channelIds.map((id, index) => ({ id, organizationId: org.id,
      teamId: team.id, projectId: project.id, label: `Resource ${index}`, slug: `resource-${index}`,
      visibility: 'private' as const })) })
    await prisma.channelMember.createMany({ data: channelIds.flatMap((channelId) =>
      people.map(({ id }) => ({ channelId, userId: id }))) })
    const callIds = Array.from({ length: callCount }, () => randomUUID())
    // One channel can have only one live call. Distinct-resource volume uses
    // valid terminal records, not thousands of impossible simultaneous rings.
    const terminalCalls = callCount > 1
    const callStatus = terminalCalls ? 'ended' : 'ringing'
    const callRevision = terminalCalls ? 3 : 1
    if (callIds.length) {
      await prisma.call.createMany({ data: callIds.map((id) => ({ id, channelId: channelIds[0]!,
        startedById: caller.id, status: callStatus, revision: callRevision, meetingUri: `https://meet.invalid/${id}`,
        startedAt: new Date(Date.now() - 60_000), endedAt: terminalCalls ? new Date() : null,
        ringExpiresAt: new Date(Date.now() + 30 * 60_000) })) })
      await prisma.callInvite.createMany({ data: callIds.map((callId) => ({ callId,
        userId: reader.id, state: terminalCalls ? 'accepted' : 'ringing',
        respondedAt: terminalCalls ? new Date() : null })) })
    }
    const executor = await prisma.executor.create({ data: { organizationId: org.id, pairingOwnerUserId: reader.id,
      pairingTeamId: team.id, label: 'Synthetic resource executor', scopeKind: 'organization' } })
    const secret = randomUUID()
    const session = await issueSessionToken({ sub: reader.id, org: org.id, proj: project.id, team: team.id,
      roles: ['member'], providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: identity }, secret, 1800)
    await recordAuthSession(prisma, { sessionId: session.sessionId, userId: reader.id })
    await prisma.refreshToken.create({ data: { userId: reader.id, sessionId: session.sessionId,
      familyId: randomUUID(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 30 * 60_000),
      providerId: 'uoa', providerType: 'uoa' } })
    const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
    const admission = createRequestAdmission({ authSecret: secret, prisma, getAuthorizationToken, config,
      isSessionRevokedById: createAuthSessionRevocationChecker(prisma), uoaDirectoryRefreshDeps: transport,
      authorizeUoaRequest: (orgId, subject, scope) => authorizeUoaRequest(orgId, subject, { ...scope, ...transport }) })
    let admitted: AuthorizedActionContext | null | undefined
    registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admission,
      rateLimiter: new RateLimiter(prisma, undefined, 0) })
    // The real global hook owns admission and request-proof retirement.
    app.get('/api/resource-fixture', { config: { reuseUoaRead: true } }, async (request) => {
      admitted = request.actorContext
      return createApiResponse({ admitted: true })
    })
    // Test-only finite adapter obtains the genuine admitted identity. No actor
    // is fabricated; delivery below exercises the declared owner, not HTTP SSE.
    const admit = async () => {
      admitted = undefined
      return app.inject({ url: '/api/resource-fixture', headers: { authorization: `Bearer ${session.token}` } })
    }
    const response = await admit()
    assert.equal(response.statusCode, 200, response.body)
    const admissionUoaCalls = authority.calls
    const readAdmitted = () => admitted
    const actor = readAdmitted()
    assert.ok(actor && actor.actor.actorType === 'user' && actor.tenant.teamId)
    assert.deepEqual(actor.actionContext.uoaIdentity, identity)
    const connectionIdentity = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }
    const scopes: WsScope[] = [{ kind: 'user', organizationId: parseOrganizationId(org.id),
      userId: parseUserId(reader.id) }]
    const loads = { team: 0, organization: 0, channel: 0, executor: 0 }
    const canonical = createRealtimeDeliveryEntitlements(prisma, uoaDeps)
    const access = createChannelViewerAccess(prisma)
    const entitlements = { ...canonical,
      canAccessTeamEvent: async (...args: Parameters<NonNullable<typeof canonical.canAccessTeamEvent>>) => {
        loads.team += 1; return canonical.canAccessTeamEvent!(...args)
      },
      canAccessOrganizationEvent: async (...args: Parameters<typeof canonical.canAccessOrganizationEvent>) => {
        loads.organization += 1; return canonical.canAccessOrganizationEvent(...args)
      },
      canAccessExecutorEvent: async (...args: Parameters<NonNullable<typeof canonical.canAccessExecutorEvent>>) => {
        loads.executor += 1; return canonical.canAccessExecutorEvent!(...args)
      },
    }
    const canAccessChannelEvent = async (...args: Parameters<typeof access.canAccessChannelRealtimeEvent>) => {
      loads.channel += 1; return access.canAccessChannelRealtimeEvent(...args)
    }
    const seedNotifications = async (distinct: boolean, call = false) => {
      const data = Array.from({ length: 5_000 }, (_, index) => {
        const channelId = channelIds[distinct && !call ? index : 0]!
        const at = new Date().toISOString()
        const event = WsEventSchema.parse(call ? { type: 'event', event: 'call.updated', ts: at, data: {
          callId: callIds[distinct ? index : 0]!, channelId, status: callStatus, revision: callRevision,
          meetingUri: `https://meet.invalid/${callIds[distinct ? index : 0]!}`,
        } } : { type: 'event', event: 'alert.read', ts: at,
          data: { userId: reader.id, alertIds: [], readAt: at } })
        const original = call ? [{ kind: 'channel' as const, channelId: parseChannelId(channelId) }]
          : [...scopes, { kind: 'channel' as const, channelId: parseChannelId(channelId) }]
        return { organizationId: org.id, channelId, recipientUserId: call ? null : reader.id,
          eventType: event.event, payload: event, deliveryRouting: createRealtimeDeliveryRouting(original) }
      })
      await prisma.realtimeEvent.createMany({ data })
      const rows = await prisma.realtimeEvent.findMany({ where: { organizationId: org.id }, orderBy: { id: 'asc' } })
      assert.equal(rows.length, 5_000, 'one independently committed fixture burst')
      return rows.map((row) => {
        const routing = parseRealtimeDeliveryRouting(row.deliveryRouting)
        assert.ok(routing)
        return { kind: 'ws' as const, eventId: row.id.toString(),
          message: WsEventSchema.parse(row.payload), scopes: routing.scopes }
      })
    }
    return { prisma, measurement, identity: connectionIdentity, scopes, channelIds, callIds,
      callerId: caller.id, executorId: executor.id,
      authority, admissionUoaCalls, entitlements, canAccessChannelEvent, loads, admit, seedNotifications, cleanup }
  } catch (error) {
    try { await cleanup() } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Realtime resource fixture setup and cleanup failed',
        { cause: error })
    }
    throw error
  }
}

export type RealtimeResourceFixture = Awaited<ReturnType<typeof createRealtimeResourceFixture>>
