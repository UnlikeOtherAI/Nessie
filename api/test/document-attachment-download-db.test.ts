import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import Fastify from 'fastify'
import { canAccessAttachment } from '@nessie/dashboard'
import { createFileService, getStorage } from '@nessie/runtime'

import { registerUploadRoutes } from '../src/routes/uploads.js'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg==', 'base64')

databaseTest('an attachment download follows the exact Documents file version and hides every refusal', async (t) => {
  await withFixture(async (f) => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = f
    const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const otherProject = await prisma.project.create({ data: { organizationId, name: 'Other team project' } })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
    await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: memberId } })
    const space = await prisma.knowledgeSpace.create({ data: { organizationId, teamId, projectId,
      name: 'Private photographs', visibility: 'private', createdBy: memberId } })
    const makePage = (title: string, privateToAgentId?: string) => prisma.knowledgePage.create({ data: {
      organizationId, teamId, projectId, spaceId: space.id, kind: 'file', title,
      createdBy: memberId, privateToAgentId,
    } })
    const page = await makePage('Photograph')
    const storagePath = await mkdtemp(join(tmpdir(), 'nessie-document-attachment-'))
    const app = Fastify()
    try {
      const fileService = createFileService({ prisma,
        storage: getStorage({ provider: 'filesystem', localPath: storagePath }), maxUploadBytes: 1_000_000 })
      const store = async (knowledgePageId?: string) => (await fileService.store({ organizationId,
        attribution: { organizationId, actorType: 'user', actorId: memberId }, uploaderId: memberId,
        filename: 'photo.png', mime: 'image/png', body: Readable.from([png]), knowledgePageId,
      })).attachment
      const addVersion = async (pageId: string, versionNumber: number, scopedUserId?: string) => {
        const attachment = await store()
        await prisma.knowledgePageVersion.create({ data: { pageId, versionNumber,
          authorType: 'user', authorId: memberId, attachmentId: attachment.id,
          ...(scopedUserId ? { basisScopes: { create: { organizationId, scopeType: 'user', scopeId: scopedUserId } } } : {}),
        } })
        return attachment.id
      }
      const readable = await addVersion(page.id, 1)
      const narrower = await addVersion(page.id, 2, outsiderId)
      const drawer = await store(page.id)
      const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Private agent' } })
      const privatePage = await makePage('Private to the agent', agent.id)
      const agentOnly = await addVersion(privatePage.id, 1)
      let reader = actor(organizationId, memberId, teamId)
      const requireActorContext = createLocalHumanAuthorityFixture(prisma).install(app, () => reader)
      registerUploadRoutes(app, { ...commsRouteDeps(f, memberId), requireActorContext, fileService })
      const download = (id: string) => app.inject({ method: 'GET', url: `/api/attachments/${id}` })
      const seesPicture = async (id: string) => {
        const res = await download(id)
        assert.equal(res.statusCode, 200, res.body)
        assert.equal(res.headers['content-type'], 'image/png')
        const stored = await fileService.openDownload(id, organizationId)
        assert.equal(stored?.kind, 'stream')
        assert.deepEqual(res.rawPayload, await buffer(stored.stream))
      }
      const refused = async (id: string) => {
        const res = await download(id)
        assert.equal(res.statusCode, 404, res.body)
        assert.equal(res.json().error.code, 'ATTACHMENT_NOT_FOUND')
      }
      await t.test('a space reader gets the bytes from the allowed version', () => seesPicture(readable))
      await t.test('callers that cannot carry the version scope keep refusing generic attachment reads', async () => {
        const attachment = await prisma.attachment.findUniqueOrThrow({ where: { id: readable } })
        assert.equal(await canAccessAttachment(prisma, attachment, { organizationId, teamId, userId: memberId }), false)
      })
      await t.test('a member without space access sees the usual 404', async () => {
        reader = actor(organizationId, outsiderId, teamId)
        await refused(readable)
      })
      await t.test('a page share admits its reader within the selected team', async () => {
        await prisma.knowledgePageShare.create({ data: { organizationId, spaceId: space.id, pageId: page.id,
          granteeUserId: outsiderId, grantedByUserId: memberId, access: 'view' } })
        reader = actor(organizationId, outsiderId, teamId)
        await seesPicture(readable)
      })
      await t.test('a reader in a different selected team sees the usual 404', async () => {
        reader = actor(organizationId, memberId, otherTeam.id)
        await refused(readable)
      })
      await t.test('a narrower version, a private-to-agent page and an unversioned drawer file are refused', async () => {
        reader = actor(organizationId, memberId, teamId)
        await refused(narrower)
        await refused(agentOnly)
        await refused(drawer.id)
      })
    } finally {
      await app.close()
      await rm(storagePath, { recursive: true, force: true })
    }
  })
})
