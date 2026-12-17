import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import multipart from '@fastify/multipart'
import { collectStream, createFileService, type FileService, type Storage } from '@nessie/runtime'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'
import { registerKnowledgeBaseFileRoutes } from '../src/routes/knowledge-base-files.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('replacing an active file draft requires the version and revision the upload dialog saw', async t => {
  let fileService: FileService
  const f = await seedKnowledgeCreation(t, { readMarkdownAttachment: async (id, org) =>
    (await fileService.openStream(id, org))?.stream ?? null })
  const blobs = new Map<string, Buffer>()
  const storage: Storage = {
    put: async (key, bytes) => { blobs.set(key, bytes) },
    delete: async key => { blobs.delete(key) },
    get: async key => blobs.get(key) ?? null,
    putStream: async (key, stream) => {
      const bytes = await collectStream(stream)
      blobs.set(key, bytes)
      return { bytesWritten: bytes.length }
    },
    getStream: async key => blobs.has(key) ? Readable.from([blobs.get(key)!]) : null,
  }
  fileService = createFileService({ prisma: f.prisma, storage, maxUploadBytes: 4096 })
  await f.app.register(multipart)
  registerKnowledgeBaseFileRoutes(f.app, { prisma: f.prisma, knowledgeProvider: f.provider, fileService,
    requireActorContext: () => f.actor } as unknown as Parameters<typeof registerKnowledgeBaseFileRoutes>[1])
  const original = await fileService.store({ organizationId: f.org.id, uploaderId: f.user.id, filename: 'notes.md',
    mime: 'text/markdown', body: Readable.from(['# Original']),
    attribution: { organizationId: f.org.id, actorId: f.user.id, actorType: 'user' } })
  const page = await f.provider.createPage({
    organizationId: f.org.id, spaceId: f.space.id, kind: 'file', title: 'notes.md',
    authorType: 'user', authorId: f.user.id, createdBy: f.user.id, attachmentId: original.attachment.id,
  })
  const head = page.latestVersion!
  const upload = (fields: Record<string, string>, text: string) => {
    const boundary = 'w45-file-draft'
    const parts = Object.entries(fields).map(([key, value]) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`)
    const payload = parts.join('') + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="notes.md"\r\n`
      + `Content-Type: text/markdown\r\n\r\n${text}\r\n--${boundary}--\r\n`
    return f.app.inject({ method: 'POST', url: `/api/v1/knowledge/pages/${page.id}/file-version`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload })
  }
  const blind = await upload({}, '# Blind')
  assert.equal(blind.statusCode, 409, blind.body)
  assert.equal((await upload({ baseVersionId: head.id }, '# ID only')).statusCode, 409)
  const observed = { baseVersionId: head.id, baseDraftRevision: '0' }
  const saved = await upload(observed, '# New')
  assert.equal(saved.statusCode, 201, saved.body)
  assert.equal(saved.json().data.id, head.id)
  assert.equal(saved.json().data.draftRevision, 1)
  assert.equal((await upload(observed, '# Stale')).statusCode, 409)
  const final = (await f.provider.getPage(f.org.id, page.id))!.latestVersion!
  assert.match(final.body!, /New/)
  assert.equal(blobs.size, 1)
  f.markSuccessful()
})
