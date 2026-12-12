import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { callActionSubscriptionDigest, callActionTargetDigest, issueCallActionToken,
  consumeCallActorAuthority, createLivePersonDisplayResolver, startCallForUser } from '@nessie/team-admin'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { registerCallRoutes } from '../src/routes/calls.js'
import type { RouteDeps } from '../src/routes/types.js'
import { acceptCallInvite, mapCallRecord } from '../src/services/calls.js'
import { callPersonIds, prepareCallPeople } from '../src/services/call-people.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-call-original-custody-test-key'

databaseTest('bound calls use the original selected-team source and canonical people without membership mirrors', async t => {
  const prisma = new PrismaClient()
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString()
  const base = 'https://93.184.216.34'
  const settings = { authBaseUrl: base, sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
    kid: 'test', clientSecret: 'fixture', privateKeyPem }
  for (const [key, value] of Object.entries({ UOA_BASE_URL: base, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback', UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'), UOA_CLIENT_SECRET: 'fixture' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const org = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const users = await Promise.all(Array.from({ length: 3 }, () => prisma.user.create({
    data: { uoaSub: randomUUID(), email: null, displayName: null },
  })))
  const [caller, invitee, inactive] = users
  assert.ok(caller && invitee && inactive)
  const proofIds: string[] = []
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'callId' IN
      (SELECT id::text FROM calls WHERE channel_id IN (SELECT id FROM channels WHERE organization_id = ${org.id}::uuid))`
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID(), name: null, callProvider: 'jitsi' } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, label: 'Design', slug: `call-${randomUUID()}`,
    members: { create: users.map(user => ({ userId: user.id })) } } })
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  let requests = 0
  let inTransaction = false
  const response = (url: URL) => {
    assert.equal(inTransaction, false, 'canonical HTTP never runs under call locks')
    requests++
    if (url.pathname.endsWith('/members')) return { data: users.map((user, index) => ({
      subject: user.uoaSub, orgRole: index === 2 ? null : 'member', teamRole: 'member', status: 'ACTIVE',
      identity: { displayName: index === 0 ? 'Canonical caller' : null },
    })).filter(row => !url.searchParams.has('subject_ids')
      || url.searchParams.get('subject_ids')!.split(',').includes(row.subject!)), meta: { hasMore: false } }
    if (url.pathname === '/org/assurance/validate') return {
      ok: true, active: true, assurance_id: 'upstream-call-proof', method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString(),
    }
    return { org: { org_id: org.externalOrgId, org_role: 'member', teams: [team.externalTeamId],
      team_roles: { [team.externalTeamId!]: 'member' } } }
  }
  const fetchImpl = async (url: URL) => new Response(JSON.stringify(response(url)), { status: 200 })
  mockPinnedFetch(t)
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) =>
    fetchImpl(new URL(input instanceof Request ? input.url : input.toString())))
  const admission = createUoaHumanAdmission(prisma, { settings, assuranceResolver: resolver,
    resolveHost: async () => ['93.184.216.34'], fetchImpl })
  const prepare = async (user: typeof caller) => {
    const id = randomUUID()
    proofIds.push(id)
    const identity = { subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
      tokenVersion: 4, assuranceCredentialId: id }
    await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: 'upstream-call-proof',
      subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
      tokenVersion: 4, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference') } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity } })
    const result = await prepareActorHumanAuthority(admission, actor)
    assert.ok(result.actorContext)
    return { actor: result.actorContext, id }
  }
  const source = await prepare(caller)
  await assert.rejects(startCallForUser(prisma, { actingUserId: caller.id, channelId: channel.id,
    sourceActor: JSON.parse(JSON.stringify(source.actor)) }, { assuranceResolver: resolver }), /Call authority denied/)
  const call = await startCallForUser(prisma, { actingUserId: caller.id, channelId: channel.id,
    expectedOrganizationId: org.id, sourceActor: source.actor }, {
    assuranceResolver: resolver, callLink: { env: { NESSIE_JITSI_DOMAIN: 'meet.example.test' } },
  })
  assert.deepEqual(call.invites.map(row => row.userId), [invitee.id], 'an inactive org member never inherits a channel grant')
  const raw = mapCallRecord(call)
  assert.equal(raw.startedByDisplayName, null)
  const projectPeople = await prepareCallPeople({ prisma, personDisplays: createLivePersonDisplayResolver({
    assuranceResolver: resolver, fetchImpl, resolveHost: async () => ['93.184.216.34'],
  }) }, source.actor, callPersonIds(raw))
  assert.equal(projectPeople(raw).startedByDisplayName, 'Canonical caller')
  assert.equal(projectPeople(raw).invites[0]?.displayName, null)
  const recipient = await prepare(invitee)
  const before = requests
  const scope = { organizationId: org.id, teamId: team.id, userId: invitee.id, sourceActor: recipient.actor }
  await prisma.$transaction(async tx => {
    inTransaction = true
    try { await consumeCallActorAuthority(tx, scope) } finally { inTransaction = false }
  })
  const endpoint = await prisma.webPushSubscription.create({ data: { organizationId: org.id, userId: invitee.id,
    endpoint: `https://push.example/${randomUUID()}`, p256dh: 'fixture', auth: 'fixture',
    uoaIdentity: JSON.parse(JSON.stringify(recipient.actor.actionContext.uoaIdentity)),
  } })
  const secret = 'isolated-call-bound-response-secret'
  const tokenFor = (row: typeof endpoint) => issueCallActionToken({ action: 'accept', callId: call.id,
    inviteId: call.invites[0]!.id, revision: call.revision, organizationId: org.id, teamId: team.id,
    userId: invitee.id, endpointKind: 'webpush', endpointId: row.id,
    sourceDigest: callActionSubscriptionDigest(row), targetDigest: callActionTargetDigest(call),
    expiresAt: Math.floor(call.ringExpiresAt!.getTime() / 1000),
  }, secret)
  const oldToken = tokenFor(endpoint)
  const app = Fastify({ logger: false })
  registerCallRoutes(app, { prisma, humanAuthority: admission, authSecret: secret,
    realtimeHub: { publishWs: async () => undefined } } as unknown as RouteDeps)
  t.after(() => app.close())
  const respond = (token: string) => app.inject({ method: 'POST', url: `/api/v1/messaging/calls/${call.id}/respond`,
    payload: { token } })
  await prisma.uoaAssuranceCredential.update({ where: { id: recipient.id }, data: { revokedAt: new Date() } })
  await assert.rejects(acceptCallInvite(prisma, call.id, invitee.id, scope), /Call authority denied/)
  assert.equal((await prisma.callInvite.findFirstOrThrow({ where: { callId: call.id, userId: invitee.id } })).state, 'ringing')
  assert.equal(requests, before)
  const fresh = await prepare(invitee)
  assert.equal((await respond(oldToken)).statusCode, 401, 'a later login cannot adopt the endpoint’s withdrawn source')
  const renewed = await prisma.webPushSubscription.update({ where: { id: endpoint.id }, data: {
    uoaIdentity: JSON.parse(JSON.stringify(fresh.actor.actionContext.uoaIdentity)),
    lastSeenAt: new Date(endpoint.lastSeenAt.getTime() + 1),
  } })
  assert.equal((await respond(oldToken)).statusCode, 401, 'renewal cannot revive an old token')
  const afterFreshRead = requests
  assert.equal((await respond(tokenFor(renewed))).statusCode, 204)
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: call.id } })).status, 'active')
  assert.equal(requests, afterFreshRead, 'the transition consumes prepared original custody without HTTP')
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: org.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
  assert.ok((await prisma.user.findMany({ where: { id: { in: users.map(user => user.id) } } }))
    .every(user => user.email === null && user.displayName === null))
})
