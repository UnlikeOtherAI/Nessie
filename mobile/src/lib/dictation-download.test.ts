import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { downloadModelFiles, partIdentity, resumedBytes, type DownloadStore, type ModelFile } from './dictation-download'

const body = (name: string, size: number) =>
  Buffer.from(Array.from({ length: size }, (_, i) => (i * 7 + name.length) % 251))
const describe = (name: string, bytes: Buffer): ModelFile => ({
  name, url: `https://downloads.nessie.works/models/test/${name}`, bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
})
type Server = { ranges: boolean; served: Map<string, Buffer>; dropAfter?: number; requests: string[] }

/** In-memory disk plus a server that honours (or ignores) Range, and can drop the connection. */
const memoryStore = (server: Server) => {
  const disk = new Map<string, Buffer>()
  const sha = (value: Buffer | undefined) => value && createHash('sha256').update(value).digest('hex')
  let fetched = 0
  const store: DownloadStore = {
    complete: async (file) => sha(disk.get(file.name)) === file.sha256 && disk.get(file.name)!.length === file.bytes,
    presentBytes: (file) => disk.get(file.name)?.length === file.bytes ? file.bytes
      : disk.get(`${file.name}.part.json`)?.toString() === partIdentity(file) ? disk.get(`${file.name}.part`)?.length ?? 0 : 0,
    partBytes: (file) => disk.get(`${file.name}.part`)?.length ?? 0,
    partIdentity: (file) => disk.get(`${file.name}.part.json`)?.toString() ?? null,
    startPart: (file, identity) => {
      disk.delete(`${file.name}.part`)
      disk.set(`${file.name}.part.json`, Buffer.from(identity))
    },
    fetchChunk: async (file, start, end, written) => {
      server.requests.push(`${file.name} ${start}-${end}`)
      if (server.dropAfter !== undefined && fetched++ >= server.dropAfter) throw new Error('network')
      const whole = server.served.get(file.name)!
      const slice = server.ranges ? whole.subarray(start, end + 1) : whole
      disk.set(`${file.name}.chunk`, Buffer.from(slice))
      written(slice.length)
      return { status: server.ranges ? 206 : 200, bytes: slice.length,
        contentRange: server.ranges ? `bytes ${start}-${start + slice.length - 1}/${whole.length}` : null }
    },
    appendChunk: (file) => {
      disk.set(`${file.name}.part`, Buffer.concat([disk.get(`${file.name}.part`) ?? Buffer.alloc(0), disk.get(`${file.name}.chunk`)!]))
      disk.delete(`${file.name}.chunk`)
    },
    replacePartWithChunk: (file) => { disk.set(`${file.name}.part`, disk.get(`${file.name}.chunk`)!); disk.delete(`${file.name}.chunk`) },
    discardChunk: (file) => { disk.delete(`${file.name}.chunk`) },
    verifyPart: async (file) => sha(disk.get(`${file.name}.part`)) === file.sha256,
    install: (file) => {
      disk.set(file.name, disk.get(`${file.name}.part`)!)
      disk.delete(`${file.name}.part`); disk.delete(`${file.name}.part.json`)
    },
  }
  return { store, disk }
}
const encoder = body('encoder.int8.onnx', 100)
const tokens = body('tokens.txt', 30)
const files = [describe('encoder.int8.onnx', encoder), describe('tokens.txt', tokens)]
const serve = (ranges = true): Server => ({ ranges, requests: [], served: new Map([['encoder.int8.onnx', encoder], ['tokens.txt', tokens]]) })

test('an interrupted download resumes from its partial file and reports the kept bytes at once', async () => {
  const server: Server = { ...serve(), dropAfter: 3 }
  const { store, disk } = memoryStore(server)
  await assert.rejects(downloadModelFiles(files, store, () => {}, 16), /network/u)
  // Three 16-byte chunks were kept, as after a dropped network or a killed app.
  assert.equal(disk.get('encoder.int8.onnx.part')?.length, 48)
  assert.equal(resumedBytes(files, store), 48)
  server.dropAfter = undefined
  server.requests.length = 0
  const progress: number[] = []
  await downloadModelFiles(files, store, (bytes) => progress.push(bytes), 16)
  assert.equal(progress[0], 48)
  assert.equal(server.requests[0], 'encoder.int8.onnx 48-63')
  assert.equal(progress.at(-1), 130)
  assert.deepEqual(disk.get('encoder.int8.onnx'), encoder)
  assert.deepEqual(disk.get('tokens.txt'), tokens)
})
test('files already complete and verified are skipped', async () => {
  const server = serve()
  const { store, disk } = memoryStore(server)
  disk.set('encoder.int8.onnx', encoder)
  const progress: number[] = []
  await downloadModelFiles(files, store, (bytes) => progress.push(bytes), 16)
  assert.equal(progress[0], 100)
  assert.ok(server.requests.every((request) => request.startsWith('tokens.txt')))
})
test('a server that ignores Range restarts the file from the whole response', async () => {
  const server = serve(false)
  const { store, disk } = memoryStore(server)
  store.startPart(files[0], partIdentity(files[0]))
  disk.set('encoder.int8.onnx.part', encoder.subarray(0, 40))
  await downloadModelFiles(files, store, () => {}, 16)
  assert.equal(server.requests[0], 'encoder.int8.onnx 40-55')
  assert.deepEqual(disk.get('encoder.int8.onnx'), encoder)
})
test('a completed file with the wrong hash is discarded so the next attempt restarts', async () => {
  const server = serve()
  const corrupt = Buffer.from(encoder)
  corrupt[90] ^= 1
  server.served.set('encoder.int8.onnx', corrupt)
  const { store, disk } = memoryStore(server)
  await assert.rejects(downloadModelFiles(files, store, () => {}, 16), /integrity/u)
  assert.equal(disk.get('encoder.int8.onnx'), undefined)
  assert.equal(store.partBytes(files[0]), 0)
  // A range that no longer matches the catalogue size is refused too.
  server.served.set('encoder.int8.onnx', Buffer.concat([encoder, Buffer.from('x')]))
  disk.set('encoder.int8.onnx.part', encoder.subarray(0, 96))
  await assert.rejects(downloadModelFiles(files, store, () => {}, 16), /integrity/u)
  assert.equal(store.partBytes(files[0]), 0)
})
test('a catalogue change discards the stale part instead of continuing it', async () => {
  const server = serve()
  const { store, disk } = memoryStore(server)
  const previous = { ...files[0], sha256: 'a'.repeat(64) }
  store.startPart(previous, partIdentity(previous))
  disk.set('encoder.int8.onnx.part', Buffer.alloc(64, 1))
  assert.equal(resumedBytes(files, store), 0)
  await downloadModelFiles(files, store, () => {}, 16)
  assert.equal(server.requests[0], 'encoder.int8.onnx 0-15')
  assert.deepEqual(disk.get('encoder.int8.onnx'), encoder)
})
