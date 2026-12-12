import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { ReadStream } from 'node:fs'
import type { TestContext } from 'node:test'
import { loadConfig } from '@nessie/config'
import { getStorage, type Storage } from '@nessie/runtime'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'

type Fixture = Pick<Awaited<ReturnType<typeof setupTriggerResources>>, 'prisma' | 'attachment' | 'bytes' | 'privatePage'>
type ReadObservation = { observedAt: string; key: string; opened: boolean; bytesRead: number | null }
type Boundary = { label: string; runId: string | null; reads: ReadObservation[] }

export async function prepareTriggerAttachment(t: TestContext, fixture: Fixture) {
  const { attachment, bytes, privatePage } = fixture
  const versionId = privatePage.latestVersion?.id
  assert.ok(versionId)
  const version = await fixture.prisma.knowledgePageVersion.findFirstOrThrow({
    where: { id: versionId, pageId: privatePage.id, attachmentId: attachment.id },
    select: { id: true, attachmentId: true },
  })
  const config = loadConfig().storage
  assert.equal(config.provider, 'filesystem')
  assert.equal(config.localPath, process.env.NESSIE_STORAGE_LOCAL_PATH)
  const storage = getStorage(config)
  await storage.put(attachment.storageKey, bytes, attachment.mime)
  const sha256 = (value: Buffer) => createHash('sha256').update(value).digest('hex')
  const stored = await storage.get(attachment.storageKey)
  assert.ok(stored)
  const expectedSha256 = sha256(bytes)
  assert.equal(sha256(stored), expectedSha256)
  const prototype = Object.getPrototypeOf(storage) as Pick<Storage, 'getStream'>
  const open = prototype.getStream
  const boundary = new AsyncLocalStorage<Boundary>()
  prototype.getStream = async function (key, range) {
    const sample = boundary.getStore()
    if (!sample || key !== attachment.storageKey) return open.call(this, key, range)
    const stream = await open.call(this, key, range)
    const observation: ReadObservation = { observedAt: new Date().toISOString(), key,
      opened: stream !== null, bytesRead: null }
    sample.reads.push(observation)
    if (stream instanceof ReadStream) stream.once('end', () => { observation.bytesRead = stream.bytesRead })
    return stream
  }
  t.after(() => { prototype.getStream = open })
  const observe = <T>(sample: Boundary, work: () => Promise<T>): Promise<T> => boundary.run(sample, work)
  const sample = (label: string, runId: string | null = null): Boundary => ({ label, runId, reads: [] })
  const assertStorage = (record: Boundary, allowed: boolean) => {
    assert.deepEqual(record.reads.map(read => [read.opened, read.bytesRead]), allowed ? [[true, bytes.length]] : [])
  }
  return { pageId: privatePage.id, version, expectedSha256, byteLength: bytes.length,
    attachmentId: attachment.id, observe, sample, assertStorage }
}

type Attachment = Awaited<ReturnType<typeof prepareTriggerAttachment>>
type ResourceApi = typeof import('../../api/test/fixtures/trigger-resource-api.js').triggerResourceApi
type DownloadApi = Awaited<ReturnType<ResourceApi>>

export async function observeTriggerDownload(
  attachment: Attachment, api: Pick<DownloadApi, 'observeVersionDownload'>,
  owner: string, stillEntitled: string, denied: boolean,
) {
  const download = async (userId: string) => {
    const sample = attachment.sample('signed-version-download')
    const result = await attachment.observe(sample, () =>
      api.observeVersionDownload(attachment.pageId, attachment.version.id, userId))
    const { raw, ...response } = result
    const receivedSha256 = createHash('sha256').update(raw).digest('hex')
    const protectedBytes = sample.reads.reduce((sum, read) => sum + (read.bytesRead ?? 0), 0)
    return { ...response, receivedSha256, protectedBytes, responseBytes: raw.length, storage: sample }
  }
  const request = await download(owner)
  const entitledControl = denied ? await download(stillEntitled) : undefined
  return { ...request, entitledControl }
}

export function assertTriggerDownload(
  attachment: Attachment, request: Awaited<ReturnType<typeof observeTriggerDownload>>, allowed: boolean,
) {
  const check = (result: Omit<typeof request, 'entitledControl'>, entitled: boolean) => {
    attachment.assertStorage(result.storage, entitled)
    assert.equal(result.status, entitled ? 200 : 403, result.body)
    assert.equal(result.protectedBytes, entitled ? attachment.byteLength : 0)
    if (entitled) {
      assert.equal(result.responseBytes, attachment.byteLength)
      assert.equal(result.receivedSha256, attachment.expectedSha256)
    }
  }
  check(request, allowed)
  if (!allowed) {
    assert.ok(request.entitledControl)
    check(request.entitledControl, true)
  }
}
