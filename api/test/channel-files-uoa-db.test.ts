import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { canAccessAttachment } from '@nessie/dashboard'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing,
} from '@nessie/runtime'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerChannelFileRoutes } from '../src/routes/channel-files.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-channel-files-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()
const settings = {
  authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
  kid: 'test', clientSecret: 'fixture', privateKeyPem,
}
// A UOA deployment configures these and only the request's own admission holds
// the assurance resolver: a disclosure check rebuilt from the session's identity
// fields finds the settings and no resolver, as on production.
const deployment = {
  UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain, UOA_CONFIG_URL: settings.configUrl,
  UOA_CONFIG_JWT_KID: settings.kid, UOA_CLIENT_SECRET: settings.clientSecret,
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
}

databaseTest('a UOA team member sees an agent’s file built on a source they may read', async t => {
  const previous = Object.fromEntries(Object.keys(deployment).map(key => [key, process.env[key]]))
  Object.assign(process.env, deployment)
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const stranger = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const credentialId = randomUUID()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: credentialId } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, stranger.id] } } })
    await prisma.$disconnect()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Sales', visibility: 'protected',
  } })
  const team = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const identity = {
    subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 4, assuranceCredentialId: credentialId,
  }
  await prisma.uoaAssuranceCredential.create({ data: {
    id: credentialId, assuranceId: 'channel-files-assurance', subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference'),
  } })
  const admission = createUoaHumanAdmission(prisma, {
    settings, assuranceResolver: createUoaAssuranceResolver(prisma, encryption),
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
      ok: true, active: true, assurance_id: 'channel-files-assurance', method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString(),
    } : { org: {
      org_id: identity.organizationId, org_role: 'member', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'member' },
    } }), { status: 200 }),
  })
  const prepared = await prepareActorHumanAuthority(admission, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'channel-files', uoaIdentity: identity },
  }))
  assert.ok(prepared.actorContext)
  const actor = prepared.actorContext

  // The reader's direct conversation with an agent.
  const channel = await prisma.channel.create({ data: {
    label: 'agent', slug: `agent-${randomUUID()}`, organizationId: organization.id,
    projectId: project.id, teamId: team.id, members: { create: [{ userId: user.id }] },
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  // Two agent replies with a file each: one drew on the team the reader is in,
  // the other on somebody else's private source.
  const reply = async (filename: string, scope: { scopeType: string; scopeId: string }, minute: number) => {
    const message = await prisma.message.create({ data: {
      content: '', role: 'assistant', threadId: thread.id, createdAt: new Date(Date.UTC(2026, 0, 1, 9, minute)),
      basisScopes: { create: { organizationId: organization.id, ...scope } },
    } })
    return prisma.attachment.create({ data: {
      organizationId: organization.id, messageId: message.id, kind: 'file', mime: 'text/plain',
      filename, sizeBytes: 4n, storageKey: `channel-files-uoa/${randomUUID()}`,
    } })
  }
  const shared = await reply('team-report.txt', { scopeType: 'team', scopeId: team.id }, 1)
  const withheld = await reply('private-notes.txt', { scopeType: 'user', scopeId: stranger.id }, 2)

  registerApiErrorHandler(app)
  registerChannelFileRoutes(app, { prisma, requireActorContext: () => actor, requireUserActor: () => true } as
    unknown as Parameters<typeof registerChannelFileRoutes>[1])
  const page = await app.inject({ url: `/api/v1/messaging/channels/${channel.id}/files` })
  assert.equal(page.statusCode, 200, page.body)
  assert.deepEqual(page.json().data.map((file: { filename: string }) => file.filename), ['team-report.txt'],
    'the file built on the reader’s own team is listed, the private one is not')

  // The per-file routes ask the same predicate with the same request actor.
  const reader = {
    organizationId: organization.id, teamId: team.id, userId: user.id, sourceActor: actor,
    isOrganizationAdmin: false, uoaIdentity: identity,
  }
  assert.equal(await canAccessAttachment(prisma, shared, reader), true, 'and it opens')
  assert.equal(await canAccessAttachment(prisma, withheld, reader), false, 'the private one does not')
})
