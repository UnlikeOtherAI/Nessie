import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Attachment, PrismaClient } from '@prisma/client'
import { createFileService } from '../src/files/index.js'
import { collectStream, type StorageByteRange } from '../src/storage/base.js'
import { FilesystemStorage } from '../src/storage/filesystem.js'
import { S3Storage } from '../src/storage/s3.js'
import { GcsStorage } from '../src/storage/gcs.js'

test('file continuations read each byte once, clamp the final range and keep tenancy checks', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-file-ranges-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const source = randomBytes(128 * 1024 + 19)
  const storage = new FilesystemStorage(directory)
  await storage.put('source.bin', source, 'application/octet-stream')
  const ranges: StorageByteRange[] = []
  let bytesRead = 0
  const original = storage.getStream.bind(storage)
  storage.getStream = async (key, range) => {
    assert.ok(range, 'Every source continuation is a storage range')
    ranges.push(range)
    const stream = await original(key, range)
    stream?.on('data', chunk => { bytesRead += Buffer.byteLength(chunk) })
    return stream
  }
  const attachment = { id: 'file', organizationId: 'team-org', storageKey: 'source.bin',
    sizeBytes: BigInt(source.length) } as Attachment
  const prisma = { attachment: { findUnique: async ({ where }: { where: { id: string } }) =>
    where.id === attachment.id ? attachment : null } } as unknown as PrismaClient
  const files = createFileService({ prisma, storage, maxUploadBytes: 10 * 1024 * 1024 })
  const chunks: Buffer[] = []
  for (let start = 0; start < source.length; start += 12_000) {
    const opened = await files.openStream(attachment.id, attachment.organizationId, { start, end: start + 11_999 })
    assert.ok(opened)
    chunks.push(await collectStream(opened.stream))
  }
  assert.deepEqual(Buffer.concat(chunks), source)
  assert.equal(bytesRead, source.length, 'Reading the whole file never transfers the preceding bytes again')
  assert.deepEqual(ranges.at(-1), { start: 120_000, end: source.length - 1 })
  const requests = ranges.length
  const eof = await files.openStream(attachment.id, attachment.organizationId,
    { start: source.length, end: source.length + 11_999 })
  assert.ok(eof)
  assert.equal((await collectStream(eof.stream)).length, 0)
  attachment.sizeBytes = 0n
  const empty = await files.openStream(attachment.id, attachment.organizationId, { start: 0, end: 11_999 })
  assert.ok(empty)
  assert.equal((await collectStream(empty.stream)).length, 0)
  assert.equal(await files.openStream(attachment.id, 'another-org', { start: 0, end: 4 }), null)
  assert.equal(await files.openStream('missing', attachment.organizationId, { start: 0, end: 4 }), null)
  for (const range of [{ start: -1, end: 1 }, { start: 3, end: 2 }, { start: 0, end: Infinity }]) {
    await assert.rejects(files.openStream(attachment.id, attachment.organizationId, range), RangeError)
  }
  assert.equal(ranges.length, requests, 'EOF and unauthorized/invalid reads do not touch storage')
})

test('S3 requests the exact HTTP byte range rather than downloading the original object', async t => {
  const source = randomBytes(256 * 1024)
  const requests: Array<string | undefined> = []
  let transferred = 0
  const server = createServer((request, response) => {
    requests.push(request.headers.range)
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')
    if (!match) { response.writeHead(400).end(); return }
    const start = Number(match[1])
    const end = Number(match[2])
    const chunk = source.subarray(start, end + 1)
    transferred += chunk.length
    response.writeHead(206, { 'content-range': `bytes ${start}-${end}/${source.length}`,
      'content-length': chunk.length, 'content-type': 'application/octet-stream' }).end(chunk)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const storage = new S3Storage({ provider: 's3', bucket: 'documents', region: 'us-east-1',
    endpoint: `http://127.0.0.1:${address.port}`, accessKeyId: 'test-access', secretAccessKey: 'test-secret' })
  const stream = await storage.getStream('source.bin', { start: 200_000, end: 211_999 })
  assert.ok(stream)
  assert.deepEqual(await collectStream(stream), source.subarray(200_000, 212_000))
  assert.deepEqual(requests, ['bytes=200000-211999'])
  assert.equal(transferred, 12_000)
})

test('the GCS adapter passes byte bounds to the download request', async () => {
  const requests: Array<StorageByteRange | undefined> = []
  const source = Buffer.from('original file bytes')
  const storage = new GcsStorage({ bucket: () => ({ getFiles: async () => [[]], file: () => ({
    name: 'source.bin', metadata: {}, save: async () => undefined, delete: async () => undefined,
    exists: async () => [true], getMetadata: async () => [{ name: 'source.bin', size: String(source.length),
      contentType: 'application/octet-stream', updated: '' }], download: async range => {
      requests.push(range)
      return [range ? source.subarray(range.start, range.end + 1) : source]
    },
  }) }) }, 'documents')
  const stream = await storage.getStream('source.bin', { start: 9, end: 12 })
  assert.ok(stream)
  assert.equal((await collectStream(stream)).toString(), 'file')
  assert.deepEqual(requests, [{ start: 9, end: 12 }])
})
