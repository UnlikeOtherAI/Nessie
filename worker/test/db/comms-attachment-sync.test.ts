import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { crc32, deflateSync } from 'node:zlib'

import { collectStream, createFileService, type Storage } from '@nessie/runtime'
import { importCommsMetaEvents, type CommsMediaFetch } from '@nessie/team-admin'

import { syncCommsMessageAttachments } from '../../src/control/comms-attachments/sync.js'
import {
  fakeWorkerMetaClient,
  graphId,
  META_WORKER_ENCRYPTION,
  withWorkerMetaChannel,
  type WorkerMetaFixture,
} from './comms-meta-fixture.js'

/*
 * `comms.attachments.sync` (docs/standards/clients-meta-channels.md →
 * "Files"): a customer's files read from the provider and kept through the
 * FileService, a webhook link that expired read again from Meta, a transient
 * failure left for the queue to retry, a file that is gone marked failed at
 * once, and an unsent message's files freed.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const memoryStorage = (): Storage & { blobs: Map<string, Buffer> } => {
  const blobs = new Map<string, Buffer>()
  return {
    blobs,
    putStream: async (key, body) => {
      const buffer = await collectStream(body)
      blobs.set(key, buffer)
      return { bytesWritten: buffer.length }
    },
    getStream: async (key) => (blobs.has(key) ? Readable.from(blobs.get(key) as Buffer) : null),
    put: async (key, bytes) => { blobs.set(key, bytes) },
    get: async (key) => blobs.get(key) ?? null,
    delete: async (key) => { blobs.delete(key) },
  }
}

const chunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}

/** A real 40×30 PNG, so the store strips and previews it like any photo. */
const png = (): Buffer => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(40, 0)
  header.writeUInt32BE(30, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(40 * 3, 120)])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array(30).fill(row)))), chunk('IEND', Buffer.alloc(0)),
  ])
}

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n')

/** The media host: each URL answers as the test says, and every request is recorded. */
const mediaHost = (answers: Record<string, () => Response>) => {
  const requested: string[] = []
  const fetchImpl = (async (url: string | URL | Request) => {
    const target = String(url)
    requested.push(target)
    return answers[target]?.() ?? new Response('', { status: 404 })
  }) as CommsMediaFetch
  return { fetchImpl, requested }
}

const arrive = async (fixture: WorkerMetaFixture, input: {
  attachments: Array<'image' | 'file' | 'share'>; urls: Array<string | null>
}) => {
  const customerId = graphId()
  const messageId = `m_${graphId()}`
  await importCommsMetaEvents(fixture.prisma, {
    endpointId: fixture.facebookEndpointId,
    events: [{
      provider: 'facebook', accountId: fixture.pageId, customerId, kind: 'message', messageId,
      text: 'Posílám fotku a účtenku', attachments: input.attachments, attachmentUrls: input.urls,
      occurredAt: new Date().toISOString(), metadata: null,
    }],
    mode: 'live',
  })
  const row = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { providerMessageId: messageId } })
  return { row, customerId, messageId }
}

const deps = (fixture: WorkerMetaFixture, storage: Storage, fetchImpl: CommsMediaFetch,
  meta = fakeWorkerMetaClient()) => ({
  prisma: fixture.prisma,
  fileService: createFileService({ prisma: fixture.prisma, storage, maxUploadBytes: 25 * 1024 * 1024 }),
  source: {
    encryptionKeyRing: META_WORKER_ENCRYPTION, metaClient: meta.client, sms: null,
    threadTokenSecret: undefined, fetchImpl,
  },
})

const cleanJobs = (fixture: WorkerMetaFixture, messageId: string) => fixture.prisma.queueJob.deleteMany({
  where: { OR: [{ idempotencyKey: { startsWith: `comms-attachments:${messageId}` } }, { topic: 'attachment.thumbnail' }] },
})

databaseTest('a customer\'s files are kept, an expired link is read again, and a transient failure waits', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { row } = await arrive(fixture, {
      attachments: ['image', 'file', 'share'],
      urls: ['https://cdn.example.test/photo', 'https://cdn.example.test/expired', null],
    })
    assert.deepEqual(row.attachmentSummary, [
      { kind: 'image', fetch: 'pending' }, { kind: 'file', fetch: 'pending' }, { kind: 'share' },
    ])
    let freshAnswers = 0
    const host = mediaHost({
      'https://cdn.example.test/photo': () => new Response(png(), { headers: { 'content-type': 'image/png' } }),
      'https://cdn.example.test/expired': () => new Response('', { status: 403 }),
      // Meta's fresh link fails once (a 503), then answers.
      'https://cdn.example.test/fresh': () => (freshAnswers += 1) === 1
        ? new Response('', { status: 503 })
        : new Response(PDF, { headers: { 'content-type': 'application/pdf' } }),
    })
    const meta = fakeWorkerMetaClient({
      messageAttachments: async () => [
        { url: 'https://cdn.example.test/photo', mimeType: 'image/png', name: null },
        { url: 'https://cdn.example.test/fresh', mimeType: 'application/pdf', name: 'Účtenka 1182.pdf' },
      ],
    })
    const storage = memoryStorage()
    const job = deps(fixture, storage, host.fetchImpl, meta)
    await assert.rejects(syncCommsMessageAttachments(job, { messageId: row.id, sources: ['https://cdn.example.test/photo',
      'https://cdn.example.test/expired', null] }, { attempt: 1, maxAttempts: 4 }), /could not be fetched yet/)
    const first = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: row.id } })
    const photoId = (first.attachmentSummary as Array<{ attachmentId?: string }>)[0]!.attachmentId
    assert.ok(photoId, 'the photo is kept before the retry')
    assert.deepEqual((first.attachmentSummary as unknown[]).slice(1), [{ kind: 'file', fetch: 'pending' }, { kind: 'share' }])

    await syncCommsMessageAttachments(job, { messageId: row.id }, { attempt: 2, maxAttempts: 4 })
    const files = await fixture.prisma.attachment.findMany({
      where: { commsMessageId: row.id }, orderBy: { createdAt: 'asc' },
    })
    assert.deepEqual(files.map((file) => [file.mime, file.filename, file.uploaderId]), [
      ['image/png', 'image-1.png', null],
      ['application/pdf', 'Účtenka 1182.pdf', null],
    ])
    assert.ok(files[0]!.thumbnailKey, 'a photo is previewed at the store')
    const settled = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: row.id } })
    assert.deepEqual(settled.attachmentSummary, [
      { kind: 'image', attachmentId: files[0]!.id }, { kind: 'file', attachmentId: files[1]!.id }, { kind: 'share' },
    ])
    assert.equal(meta.callsTo('messageAttachments').length, 2, 'Meta is asked once per job')
    // Every byte stored was accounted.
    const usage = await fixture.prisma.storageUsageEvent.aggregate({
      where: { attachmentId: { in: files.map((file) => file.id) } }, _sum: { deltaBytes: true },
    })
    assert.ok(Number(usage._sum.deltaBytes) > 0)
    await cleanJobs(fixture, row.id)
  })
})

databaseTest('a file that is gone is given up on at once, and the last attempt gives up on the rest', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { row } = await arrive(fixture, {
      attachments: ['image', 'file'], urls: ['https://cdn.example.test/gone', 'https://cdn.example.test/flaky'],
    })
    const host = mediaHost({
      'https://cdn.example.test/flaky': () => new Response('', { status: 502 }),
    })
    // Meta no longer lists a file for the photo; the other one is still there.
    const meta = fakeWorkerMetaClient({ messageAttachments: async () => [
      { url: null, mimeType: null, name: null },
      { url: 'https://cdn.example.test/flaky', mimeType: 'application/pdf', name: null },
    ] })
    const job = deps(fixture, memoryStorage(), host.fetchImpl, meta)
    const sources = ['https://cdn.example.test/gone', 'https://cdn.example.test/flaky']
    await assert.rejects(syncCommsMessageAttachments(job, { messageId: row.id, sources },
      { attempt: 1, maxAttempts: 4 }))
    const first = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: row.id } })
    assert.deepEqual(first.attachmentSummary, [{ kind: 'image', fetch: 'failed' }, { kind: 'file', fetch: 'pending' }])
    await syncCommsMessageAttachments(job, { messageId: row.id, sources }, { attempt: 4, maxAttempts: 4 })
    const settled = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: row.id } })
    assert.deepEqual(settled.attachmentSummary, [{ kind: 'image', fetch: 'failed' }, { kind: 'file', fetch: 'failed' }])
    assert.equal(await fixture.prisma.attachment.count({ where: { commsMessageId: row.id } }), 0)
    await cleanJobs(fixture, row.id)
  })
})

databaseTest('what a customer unsent is freed, bytes and all', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { row, customerId, messageId } = await arrive(fixture, {
      attachments: ['image'], urls: ['https://cdn.example.test/photo'],
    })
    const host = mediaHost({
      'https://cdn.example.test/photo': () => new Response(png(), { headers: { 'content-type': 'image/png' } }),
    })
    const storage = memoryStorage()
    const job = deps(fixture, storage, host.fetchImpl)
    await syncCommsMessageAttachments(job, { messageId: row.id, sources: ['https://cdn.example.test/photo'] },
      { attempt: 1, maxAttempts: 4 })
    assert.equal(await fixture.prisma.attachment.count({ where: { commsMessageId: row.id } }), 1)
    assert.ok(storage.blobs.size >= 1)
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [{
        provider: 'facebook', accountId: fixture.pageId, customerId, kind: 'unsent', messageId,
        text: '', attachments: [], occurredAt: new Date().toISOString(), metadata: null,
      }],
      mode: 'live',
    })
    assert.ok(await fixture.prisma.queueJob.findUnique({
      where: { idempotencyKey: `comms-attachments:${row.id}:unsent` },
    }))
    await syncCommsMessageAttachments(job, { messageId: row.id }, { attempt: 1, maxAttempts: 4 })
    assert.equal(await fixture.prisma.attachment.count({ where: { commsMessageId: row.id } }), 0)
    assert.equal(storage.blobs.size, 0, 'the photo and its preview are gone from storage')
    await cleanJobs(fixture, row.id)
  })
})
