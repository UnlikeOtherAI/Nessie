import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { grantMessageDisclosure } from '../src/disclosure-grants.js'
import { resolveRoomSharedMessages } from '../src/disclosure-access.js'
import { createUoaHumanAdmission } from '../src/uoa-human-admission.js'
import { createUoaAssuranceResolver } from '../src/uoa-assurance-custody.js'
import { encryptWithKeyRing, toEncryptionKeyRing } from '../src/secret-crypto.js'
import { captureSavedActorAuthority, prepareSavedActorAuthority } from '../src/saved-actor-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-saved-source-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

databaseTest('saved sources consume their own original app receipt with no copied memberships or HTTP under locks', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofIds = [randomUUID(), randomUUID()]
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product data' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const scope = { organizationId: organization.id, teamId: team.id, userId: user.id }
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofIds[0]! }
  for (const id of proofIds) await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: id,
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', id) } })
  let inTransaction = false
  let requests = 0
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL, init?: RequestInit) => {
      assert.equal(inTransaction, false, 'remote preparation must precede locks')
      requests++
      const body = JSON.parse(String(init?.body ?? '{}')) as { assurance_ref?: string }
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: body.assurance_ref ?? proofIds[0], method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'scheduled-source', uoaIdentity: identity } })
  const origin = captureActorAuthorityReference(actor)
  const prepared = await prepareSavedActorAuthority(prisma, { ...scope, origin }, admission)
  assert.equal(prepared.decision.status, 'allowed')
  assert.ok(prepared.actorContext)
  inTransaction = true
  try {
    await prisma.$transaction(async tx => {
      assert.equal((await prepared.consume(tx, origin)).status, 'allowed')
      assert.ok((await captureSavedActorAuthority(tx, scope, prepared.actorContext!)).origin)
      assert.equal((await captureSavedActorAuthority(tx, scope, actor)).decision.status, 'expired')
    })
  } finally { inTransaction = false }
  const replacement = captureActorAuthorityReference({ ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...identity, assuranceCredentialId: proofIds[1]! } } })
  assert.equal((await prepared.consume(prisma, replacement)).status, 'denied')
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, origin: null }, admission)).decision.status, 'denied')
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, teamId: randomUUID(), origin }, admission))
    .decision.status, 'denied')
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, origin })).decision.status, 'denied')
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, origin: replacement }, admission)).decision.status, 'allowed')
  const reader = await prepareSavedActorAuthority(prisma, { ...scope, origin: replacement }, admission)
  assert.ok(reader.actorContext)
  const relatedOriginal = await prepareSavedActorAuthority(prisma, { ...scope, origin }, undefined, reader.actorContext)
  assert.equal(relatedOriginal.decision.status, 'allowed')
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, origin }, undefined,
    AuthorizedActionContextSchema.parse(reader.actorContext))).decision.status, 'denied')
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  const room = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
    projectId: project.id, type: 'standard', visibility: 'public', label: 'Product room', slug: `source-${randomUUID()}` } })
  const thread = await prisma.thread.create({ data: { channelId: room.id } })
  const messages = await Promise.all([0, 1, 2].map(index => prisma.message.create({ data: {
    threadId: thread.id, role: 'assistant', content: `Shared product result ${index}`,
    basisScopes: { create: { organizationId: organization.id, scopeType: 'project', scopeId: project.id } },
  } })))
  for (const context of [{ agentCredentialId: randomUUID() }, { agentId: randomUUID() }]) {
    await assert.rejects(grantMessageDisclosure(prisma, { organizationId: organization.id,
      userId: user.id, messageId: messages[0]!.id, expectedContent: messages[0]!.content,
      sourceActor: { ...prepared.actorContext!,
        actionContext: { ...prepared.actorContext!.actionContext, ...context } },
    }), (error: unknown) => error instanceof Error && 'code' in error
      && error.code === 'DISCLOSURE_GRANT_NOT_ENTITLED')
  }
  const siblingProject = await prisma.project.create({ data: { organizationId: organization.id, name: 'Sibling' } })
  const siblingTeam = await prisma.team.create({ data: { projectId: siblingProject.id,
    externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null } })
  const siblingRoom = await prisma.channel.create({ data: { organizationId: organization.id, teamId: siblingTeam.id,
    projectId: siblingProject.id, type: 'standard', visibility: 'public',
    label: 'Sibling room', slug: `sibling-${randomUUID()}` } })
  await assert.rejects(grantMessageDisclosure(prisma, { organizationId: organization.id,
    userId: user.id, messageId: messages[0]!.id, expectedContent: messages[0]!.content,
    sourceActor: prepared.actorContext, audienceKind: 'channel', audienceId: siblingRoom.id,
  }), (error: unknown) => error instanceof Error && 'code' in error
    && error.code === 'DISCLOSURE_AUDIENCE_NOT_FOUND')
  for (const [index, message] of messages.slice(0, 2).entries()) await grantMessageDisclosure(prisma, {
    organizationId: organization.id, userId: user.id, messageId: message.id, expectedContent: message.content,
    sourceActor: index === 0 ? prepared.actorContext : reader.actorContext,
  })
  await prisma.disclosureGrant.create({ data: { organizationId: organization.id,
    messageId: messages[2]!.id, grantedByUserId: user.id, audienceKind: 'channel', audienceId: room.id } })
  const subjects = messages.map(message => ({ agentId: null, messageId: message.id,
    basis: [{ scopeType: 'project', scopeId: project.id }] }))
  const readShares = () => resolveRoomSharedMessages(prisma, { organizationId: organization.id,
    channelId: room.id, messages: subjects, sourceActor: reader.actorContext })
  assert.equal((await readShares()).size, 2)
  const unavailable = Object.assign(async () => ({ status: 'unavailable' as const }), {
    prepare: async () => ({ decision: { status: 'unavailable' as const } }), consume: admission.consume,
  })
  const lookup = { organizationId: organization.id, channelId: room.id, messages: subjects.slice(0, 1),
    humanAuthorityAdmission: unavailable }
  const outage = new Error('original sharer identity unavailable')
  const onGranterProofUnavailable = (): never => { throw outage }
  assert.equal((await resolveRoomSharedMessages(prisma, lookup)).size, 0)
  await assert.rejects(resolveRoomSharedMessages(prisma, { ...lookup, onGranterProofUnavailable }),
    error => error === outage)
  const beforeRevocation = requests
  await prisma.uoaAssuranceCredential.update({ where: { id: proofIds[0]! }, data: { revokedAt: new Date() } })
  assert.equal((await prepared.consume(prisma, origin)).status, 'denied')
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, origin }, admission)).decision.status, 'denied')
  assert.equal(requests, beforeRevocation)
  assert.deepEqual([...(await readShares()).keys()], [messages[1]!.id])
  assert.equal((await resolveRoomSharedMessages(prisma, { ...lookup, humanAuthorityAdmission: admission,
    onGranterProofUnavailable })).size, 0)
  assert.equal((await prepareSavedActorAuthority(prisma, { ...scope, origin }, undefined, reader.actorContext))
    .decision.status, 'denied')
  await grantMessageDisclosure(prisma, { organizationId: organization.id, userId: user.id,
    messageId: messages[0]!.id, expectedContent: messages[0]!.content, sourceActor: reader.actorContext })
  assert.deepEqual(new Set((await readShares()).keys()), new Set([messages[0]!.id, messages[1]!.id]))
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})

databaseTest('legacy sources on local installs retain exact local team membership checks', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Local source' } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.invalid` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Local' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local' } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const scope = { organizationId: organization.id, teamId: team.id, userId: user.id, origin: null }
  const prepared = await prepareSavedActorAuthority(prisma, scope)
  assert.equal(prepared.decision.status, 'allowed')
  assert.equal((await prepared.consume(prisma, null)).status, 'allowed')
  await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
  assert.equal((await prepared.consume(prisma, null)).status, 'denied')
  assert.equal((await prepareSavedActorAuthority(prisma, scope)).decision.status, 'denied')
})
