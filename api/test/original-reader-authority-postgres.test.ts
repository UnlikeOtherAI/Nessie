import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { createChannelViewerAccess } from '../src/services/channel-viewer-access.js'
import { createRealtimeDeliveryEntitlements } from '../src/realtime/delivery-entitlements.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-agent-owner-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

databaseTest('mailbox and realtime reads retain original custody with no copied memberships', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofId = randomUUID()
  t.after(async () => {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: proofId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofId }
  await prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: 'upstream-assurance',
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
    expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference') } })
  let requests = 0
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      requests++
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'upstream-assurance', method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'private-agent-create', uoaIdentity: identity } })
  const prepared = await prepareActorHumanAuthority(admission, source)
  assert.ok(prepared.actorContext)
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, visibility: 'private', name: 'Product agent' } })
  const channel = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
    projectId: project.id, slug: randomUUID(), label: 'Agent email', systemChannelType: 'agent_email' } })
  await prisma.agentMailbox.create({ data: { organizationId: organization.id, agentId: agent.id,
    teamId: team.id, principalUserId: user.id, channelId: channel.id, address: `${randomUUID()}@test.invalid` } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const clientRoom = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
    projectId: project.id, slug: randomUUID(), label: 'Clients', systemChannelType: 'client_channel' } })
  await prisma.commsEndpoint.create({ data: { organizationId: organization.id, teamId: team.id,
    provider: 'email', externalAccountId: randomUUID(), label: 'Product inbox', address: 'inbox@test.invalid',
    roomChannelId: clientRoom.id } })
  const clientThread = await prisma.thread.create({ data: { channelId: clientRoom.id } })
  const access = createChannelViewerAccess(prisma, admission)
  const realtime = createRealtimeDeliveryEntitlements(prisma, admission)
  const scope = { organizationId: organization.id, teamId: team.id, userId: user.id, uoaIdentity: identity }
  const read = (actor = prepared.actorContext) => findThreadForUser(prisma, thread.id, user.id,
    organization.id, team.id, identity, undefined, actor)
  const readClients = (actor = prepared.actorContext) => findThreadForUser(prisma, clientThread.id, user.id,
    organization.id, team.id, identity, undefined, actor)
  assert.ok(await readClients())
  assert.ok(await access.getVisibleChannel(user.id, organization.id, clientRoom.id, team.id, prepared.actorContext))
  assert.equal(await readClients(JSON.parse(JSON.stringify(prepared.actorContext))), null)
  assert.ok(await read())
  assert.ok(await access.getVisibleChannel(user.id, organization.id, channel.id, team.id, prepared.actorContext))
  assert.equal(await realtime.canAccessOrganizationEvent(scope), true)
  assert.equal(await access.canAccessChannelRealtimeEvent({ ...scope, channelId: channel.id }), true)
  assert.equal(await read(JSON.parse(JSON.stringify(prepared.actorContext))), null)
  assert.equal(await findThreadForUser(prisma, thread.id, user.id, organization.id, team.id, identity), null)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
  const beforeRevocation = requests
  await prisma.uoaAssuranceCredential.update({ where: { id: proofId }, data: { revokedAt: new Date() } })
  assert.equal(await read(), null)
  assert.equal(await readClients(), null)
  assert.equal(await access.canAccessChannelRealtimeEvent({ ...scope, channelId: clientRoom.id }), false)
  assert.equal(await access.getVisibleChannel(user.id, organization.id, channel.id, team.id,
    prepared.actorContext), null)
  assert.equal(await realtime.canAccessOrganizationEvent(scope), false)
  assert.equal(await access.canAccessChannelRealtimeEvent({ ...scope, channelId: channel.id }), false)
  assert.equal(requests, beforeRevocation, 'revoked local custody refuses before fresh network work')
})
