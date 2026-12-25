import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { loadConfig } from '@nessie/config'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { createFileService, type Storage } from '@nessie/runtime'
import { DOCUMENT_PUBLIC_LINK_PATHS as paths, type AuthorizedActionContext } from '@nessie/schemas'
import { createDocumentPublicLink, documentPublicAdminOrigin, readDocumentPublicLink }
  from '@nessie/team-admin/document-public-links'
import type { KnowledgePageKind, Prisma } from '@prisma/client'
import Fastify from 'fastify'
import { registerSharedDocumentRoutes } from '../src/routes/shared-documents.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createRateLimiter } from '../src/services/rate-limit.js'

/** A shared HTML file opens as the page itself, with the files it names (docs/standards/document-public-links.md). */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const SITE = `<!doctype html><link rel="stylesheet" href="style.css"><h1>Harbour Bakery</h1>
<img src="shop%20front.jpg"><img src="img/loaf.png"><img src="gone.png"><img src="private.png"><img src="old.png">
<a href="prices.txt">Prices</a><img src="../above.png"><img src="https://elsewhere.test/x.png"><p>plan-b.png</p>`

const seed = async (t: TestContext) => {
  const prisma = getPrismaClient()
  const organizationId = randomUUID()
  const [ownerId, guestId] = [randomUUID(), randomUUID()]
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, guestId] } } })
    await disconnectPrismaClient()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Shared pages' } })
  await prisma.user.createMany({ data: [ownerId, guestId].map((id) => ({
    displayName: id, email: `${id}@example.test`, id,
  })) })
  await prisma.organizationMember.createMany({ data: [ownerId, guestId].map((userId) => ({
    organizationId, role: 'member' as const, userId,
  })) })
  const project = await prisma.project.create({ data: { name: 'Bakery', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Bakery', projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ownerId, guestId].map((userId) => ({ teamId: team.id, userId })) })
  await seedDefaultPolicies(prisma, organizationId, ownerId)
  const space = await prisma.knowledgeSpace.create({ data: {
    createdBy: ownerId, metadata: { personal: true }, name: 'My Documents', organizationId, projectId: project.id,
    userId: ownerId, visibility: 'private',
  } })
  const objects = new Map<string, Buffer>()
  const storage = { getStream: async (key: string) => {
    const bytes = objects.get(key)
    return bytes ? Readable.from([bytes]) : null
  } } as Storage
  const page = async (
    title: string, kind: KnowledgePageKind, parentPageId: string | null = null,
    data: Partial<Prisma.KnowledgePageUncheckedCreateInput> = {},
  ) => prisma.knowledgePage.create({ data: {
    createdBy: ownerId, kind, organizationId, parentPageId, projectId: project.id, spaceId: space.id, title,
    visibility: 'private', ...data,
  } })
  const file = async (
    title: string, mime: string, bytes: string, parentPageId: string | null = null,
    data: Partial<Prisma.KnowledgePageUncheckedCreateInput> = {}, sizeBytes = BigInt(Buffer.byteLength(bytes)),
  ) => {
    const storageKey = randomUUID()
    objects.set(storageKey, Buffer.from(bytes))
    const attachment = await prisma.attachment.create({ data: {
      filename: title, kind: 'file', mime, organizationId, sizeBytes, storageKey,
    } })
    const node = await page(title, 'file', parentPageId, data)
    await prisma.knowledgePageVersion.create({ data: {
      attachmentId: attachment.id, authorId: ownerId, authorType: 'user', body: null, pageId: node.id,
      versionNumber: 1,
    } })
    return node
  }
  registerSharedDocumentRoutes(app, {
    config: loadConfig(), fileService: createFileService({ maxUploadBytes: 100_000, prisma, storage }), prisma,
    rateLimiter: createRateLimiter(prisma),
  } as unknown as Parameters<typeof registerSharedDocumentRoutes>[1])
  const person = { organizationId, teamId: team.id, userId: ownerId, actorContext: {
    actionContext: { requestId: randomUUID() }, actor: { actorId: ownerId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, projectId: project.id, teamId: team.id },
  } as AuthorizedActionContext }
  const share = async (pageId: string) => {
    const link = await createDocumentPublicLink(prisma, person, pageId)
    assert.ok('url' in link, JSON.stringify(link))
    return new URL(link.url).pathname.split('/').at(-1)!
  }
  const view = async (token: string) => {
    const response = await app.inject(paths.api(token, new URL(documentPublicAdminOrigin()!).host))
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data as { mime: string; viewer: string }
  }
  return { app, file, guestId, organizationId, ownerId, page, person, prisma, share, space, view }
}

dbTest('a shared web page opens as the page, with the files its own text names', async (t) => {
  const f = await seed(t)
  const folder = await f.page('Website', 'folder')
  const site = await f.file('index.html', 'text/html', SITE, folder.id)
  await f.file('style.css', 'text/plain', 'h1 { color: teal }', folder.id)
  await f.file('shop front.jpg', 'image/jpeg', 'shop', folder.id)
  const pictures = await f.page('img', 'folder', folder.id)
  await f.file('loaf.png', 'image/png', 'loaf', pictures.id)
  await f.file('private.png', 'image/png', 'private', folder.id, { sensitivityTier: 'restricted' })
  await f.file('old.png', 'image/png', 'old', folder.id, { deletedAt: new Date() })
  await f.file('prices.txt', 'text/plain', 'prices', folder.id)
  await f.file('b.png', 'image/png', 'not named', folder.id)
  await f.file('above.png', 'image/png', 'above')
  const token = await f.share(site.id)
  const read = await readDocumentPublicLink(f.prisma, f.person, site.id)
  assert.equal('webPage' in read && read.webPage, true)
  assert.deepEqual([(await f.view(token)).viewer, (await f.view(token)).mime], ['html', 'text/html'])

  const content = await f.app.inject(paths.content(token))
  assert.equal(content.body, SITE)
  assert.equal(content.headers['content-type'], 'text/plain; charset=utf-8', 'the address itself never shows the page')
  assert.equal(content.headers['x-content-type-options'], 'nosniff')

  const beside = async (address: string) => f.app.inject(paths.file(token, address))
  for (const [address, type, body] of [
    ['style.css', 'text/css; charset=utf-8', 'h1 { color: teal }'],
    ['shop%20front.jpg', 'image/jpeg', 'shop'], ['img/loaf.png', 'image/png', 'loaf'],
  ] as const) {
    const response = await beside(address)
    assert.deepEqual([response.statusCode, response.headers['content-type'], response.body], [200, type, body], address)
    assert.match(String(response.headers['content-disposition']), /^attachment/)
    assert.equal(response.headers['content-security-policy'], "default-src 'none'; sandbox")
    assert.equal(response.headers['cache-control'], 'no-store')
  }
  // Missing, restricted, deleted, of another type, outside the folder, elsewhere, not named, and named only in part.
  for (const address of ['gone.png', 'private.png', 'old.png', 'prices.txt', '../above.png',
    'https://elsewhere.test/x.png', 'above.png', 'b.png', 'loaf.png', 'index.html', '']) {
    const response = await beside(address)
    assert.deepEqual([response.statusCode, response.body], [404, ''], address)
  }

  const share = (access: 'edit' | 'view') => f.prisma.knowledgePageShare.create({ data: {
    access, grantedByUserId: f.ownerId, granteeUserId: f.guestId, organizationId: f.organizationId, pageId: site.id,
    spaceId: f.space.id,
  } })
  const reader = await share('view')
  assert.equal((await beside('style.css')).statusCode, 200)
  await f.prisma.knowledgePageShare.delete({ where: { id: reader.id } })
  // A guest who may write this page could name a file beside it that they were never given.
  await share('edit')
  assert.equal((await beside('style.css')).statusCode, 404)
  assert.equal((await f.app.inject(paths.content(token))).statusCode, 200, 'the page itself stays shared')
})

dbTest('only a web page has files beside it, and a very large one is a download', async (t) => {
  const f = await seed(t)
  await f.file('style.css', 'text/css', 'h1 {}')
  const notes = await f.file('notes.txt', 'text/plain', 'see style.css')
  const notesToken = await f.share(notes.id)
  assert.equal((await f.view(notesToken)).viewer, 'download')
  assert.equal((await f.app.inject(paths.file(notesToken, 'style.css'))).statusCode, 404)

  const large = await f.file('large.html', 'text/html', '<link href="style.css">', null, {}, 8n * 1024n * 1024n + 1n)
  const largeToken = await f.share(large.id)
  assert.equal((await f.view(largeToken)).viewer, 'download')
  assert.equal((await f.app.inject(paths.file(largeToken, 'style.css'))).statusCode, 404)
})
