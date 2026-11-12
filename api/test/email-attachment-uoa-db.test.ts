import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerUploadRoutes } from '../src/routes/uploads.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('hosted email and message attachment doors consume the original UOA reader', async t => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-mail-attachment-authority-'))
  const organization = await prisma.organization.create({ data: { name: null, externalOrgId: randomUUID() } })
  const userId = randomUUID()
  await prisma.user.create({ data: { id: userId, uoaSub: `uoa-${userId}`, email: null, displayName: null } })
  let authority: Awaited<ReturnType<typeof createCanonicalUoaAuthorityFixture>> | undefined
  t.after(async () => {
    await app.close()
    await authority?.close()
    await prisma.agentMailbox.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: userId } })
    await prisma.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })
  const makeTeam = async () => {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Mail fixture' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: null,
      externalOrgId: organization.externalOrgId, externalTeamId: randomUUID() } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    return { project, team }
  }
  const a = await makeTeam()
  const b = await makeTeam()
  authority = await createCanonicalUoaAuthorityFixture(prisma, {
    externalOrgId: organization.externalOrgId!,
    teams: [a, b].map(({ team }) => ({ externalTeamId: team.externalTeamId!, name: 'Mail team' })),
  }, [{ id: userId, name: 'Reader', role: 'member' }])
  const prepare = async (team: typeof a.team) => {
    const prepared = await authority!.prepare(AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: authority!.identityFor(userId, team.externalTeamId!) },
    }))
    assert.ok(prepared.actorContext)
    return prepared.actorContext
  }
  let actor = await prepare(a.team)
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: a.team.id,
    ownerUserId: userId, name: 'Private mail', visibility: 'private' } })
  const channel = await prisma.channel.create({ data: { organizationId: organization.id, teamId: a.team.id,
    projectId: a.project.id, label: 'Private mail', slug: randomUUID(), visibility: 'private',
    systemChannelType: 'agent_email' } })
  const mailbox = await prisma.agentMailbox.create({ data: { organizationId: organization.id,
    agentId: agent.id, teamId: a.team.id, channelId: channel.id, principalUserId: userId,
    address: `${randomUUID()}@mail.example.test` } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const conversation = await prisma.emailConversation.create({ data: { organizationId: organization.id,
    mailboxId: mailbox.id, threadId: thread.id, subject: 'Fixture', lastMessageAt: new Date() } })
  const email = await prisma.emailMessage.create({ data: { organizationId: organization.id,
    mailboxId: mailbox.id, conversationId: conversation.id, direction: 'inbound', rfcMessageId: randomUUID(),
    fromAddress: 'sender@example.test', subject: 'Fixture', textBody: 'Mail', snippet: 'Mail', occurredAt: new Date() } })
  const message = await prisma.message.create({ data: { threadId: thread.id, role: 'assistant', content: 'Mail file' } })
  const fileService = createFileService({ prisma, maxUploadBytes: 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  const store = async (link: { emailMessageId: string } | { messageId: string }) => {
    const stored = await fileService.store({ organizationId: organization.id, uploaderId: userId,
      filename: 'mail.txt', mime: 'text/plain', body: Readable.from('private mailbox bytes'),
      attribution: { organizationId: organization.id, actorType: 'service', actorId: 'fixture', systemComponent: 'test' } })
    return prisma.attachment.update({ where: { id: stored.attachment.id }, data: link })
  }
  const files = [await store({ emailMessageId: email.id }), await store({ messageId: message.id })]
  registerUploadRoutes(app, { prisma, fileService, requireActorContext: () => actor } as
    unknown as Parameters<typeof registerUploadRoutes>[1])
  const check = async (status: number) => {
    for (const file of files) {
      const response = await app.inject({ url: `/api/attachments/${file.id}` })
      assert.equal(response.statusCode, status, response.body)
      if (status === 200) assert.equal(response.body, 'private mailbox bytes')
    }
    const list = await app.inject({ url: `/api/messages/${message.id}/attachments` })
    assert.equal(list.statusCode, status, list.body)
    if (status === 200) assert.deepEqual(list.json().data.map((row: { id: string }) => row.id), [files[1]!.id])
  }
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: { in: [a.team.id, b.team.id] } } }), 0)
  await check(200)
  const original = actor
  actor = AuthorizedActionContextSchema.parse(JSON.parse(JSON.stringify(actor)))
  await check(404)
  actor = await prepare(b.team)
  await check(404)
  actor = original
  await prisma.agentMailbox.update({ where: { id: mailbox.id }, data: { retiredAt: new Date() } })
  await check(404)
  await prisma.agentMailbox.update({ where: { id: mailbox.id }, data: { retiredAt: null } })
  await check(200)
  await prisma.uoaAssuranceCredential.update({
    where: { id: original.actionContext.uoaIdentity!.assuranceCredentialId! }, data: { revokedAt: new Date() },
  })
  await check(404)
})
