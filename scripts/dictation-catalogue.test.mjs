import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { composeCatalogue, publishCatalogue, CATALOG_KEY, INDEX_KEY } from '../infrastructure/dictation-models/catalogue.mjs'
import worker from '../infrastructure/dictation-models/worker.mjs'
const sha = 'a'.repeat(64)
const fixture = () => ({ schema: 2, transcribeCpp: '0.6.0', results: {}, models: [{
  id: 'parakeet-unified-en-0.6b', role: 'asr', license: 'other', minEngine: '0.2.4', repository: 'handy-computer/parakeet',
  revision: 'b'.repeat(40), languages: ['en'], quant: 'Q8', files: { Q8: { filename: 'model.gguf', size: 1000, sha256: sha } },
}] })
class Bucket {
  objects = new Map()
  async get(key) {
    const value = this.objects.get(key)
    return value && { ...value, json: async () => JSON.parse(value.body) }
  }
  async put(key, body, options = {}) {
    const current = this.objects.get(key)
    if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null
    if (options.onlyIf?.etagDoesNotMatch === '*' && current) return null
    const value = { body, etag: String((Number(current?.etag) || 0) + 1) }
    this.objects.set(key, value)
    return value
  }
}
test('one model carries qualified desktop and phone variants', () => {
  const { catalogue, artifacts } = composeCatalogue(fixture())
  assert.equal(catalogue.models.length, 1)
  assert.deepEqual(Object.keys(catalogue.models[0].variants), ['transcribe-cpp', 'sherpa-onnx'])
  assert.equal(artifacts[sha].url, `https://huggingface.co/handy-computer/parakeet/resolve/${'b'.repeat(40)}/model.gguf`)
})
test('rejects unsafe upstream metadata before publication', () => {
  for (const field of ['repository', 'revision', 'id']) {
    const source = fixture(); source.models[0][field] = '../escape'
    assert.throws(() => composeCatalogue(source))
  }
  const source = fixture(); source.models[0].files.Q8.sha256 = 'bad'
  assert.throws(() => composeCatalogue(source))
})
test('excludes incompatible engines and unapproved licences', () => {
  for (const change of [{ license: 'unknown' }, { minEngine: '0.7.0' }]) {
    const source = fixture(); Object.assign(source.models[0], change)
    assert.throws(() => composeCatalogue(source), /default_missing/)
  }
  const source = fixture()
  source.models.push(
    { id: 'cohere-transcribe-2.0-nano', role: 'asr', license: 'apache-2.0', minEngine: '0.6.0',
      repository: 'handy-computer/cohere-transcribe-2.0-nano-gguf', revision: 'd'.repeat(40),
      languages: ['en'], quant: 'Q8_0', files: { Q8_0: { filename: 'cohere-transcribe-2.0-nano-Q8_0.gguf', size: 2000, sha256: 'e'.repeat(64) } } },
    { id: 'unapproved-other', role: 'asr', license: 'other', minEngine: '0.2.4',
      repository: 'handy-computer/unapproved', revision: 'f'.repeat(40),
      languages: ['en'], quant: 'Q8_0', files: { Q8_0: { filename: 'unapproved.gguf', size: 2000, sha256: 'f'.repeat(64) } } },
  )
  const { catalogue } = composeCatalogue(source)
  assert.deepEqual(catalogue.models.map(m => [m.id, m.variants['transcribe-cpp'].engineVersion]), [
    ['parakeet-unified-en-0.6b', '0.2.4'],
    ['cohere-transcribe-2.0-nano', '0.6.0'],
  ])
})
test('keeps immutable downloads after upstream replacement and failed refresh', async () => {
  const bucket = new Bucket()
  const source = fixture()
  await publishCatalogue(bucket, composeCatalogue(source))
  source.models[0].files.Q8.sha256 = 'c'.repeat(64)
  await publishCatalogue(bucket, composeCatalogue(source))
  assert.equal(Object.keys(await (await bucket.get(INDEX_KEY)).json()).length, 2)
  const before = (await bucket.get(CATALOG_KEY)).body
  source.models[0].files.Q8.size++
  await assert.rejects(publishCatalogue(bucket, composeCatalogue(source)), /immutable_artifact_conflict/)
  assert.equal((await bucket.get(CATALOG_KEY)).body, before)
})
test('the worker has no arbitrary upstream proxy or public write endpoint', async () => {
  const env = { MODELS: new Bucket() }
  for (const [url, method, expected] of [
    ['https://downloads.nessie.works/models/speech/unknown/model.gguf', 'GET', 404],
    ['https://downloads.nessie.works/' + CATALOG_KEY, 'POST', 405],
    ['https://downloads.nessie.works/' + CATALOG_KEY, 'GET', 503],
  ]) assert.equal((await worker.fetch(new Request(url, { method }), env)).status, expected)
})
test('range downloads forward only the range and return immutable metadata', async t => {
  const bucket = new Bucket(); await publishCatalogue(bucket, composeCatalogue(fixture()))
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/huggingface.co\/handy-computer\//u)
    assert.deepEqual([...options.headers], [['range', 'bytes=3-5']])
    return new Response('abc', { status: 206, headers: { 'Content-Range': 'bytes 3-5/1000', 'Content-Length': '3' } })
  })
  const response = await worker.fetch(new Request(`https://downloads.nessie.works/models/speech/${sha}/model.gguf`,
    { headers: { Range: 'bytes=3-5', Authorization: 'not-forwarded' } }), { MODELS: bucket })
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('X-Content-SHA256'), sha)
  assert.equal(response.headers.get('Content-Range'), 'bytes 3-5/1000')
  assert.equal(await response.text(), 'abc')
})
test('the common bundled snapshot includes only qualified mobile weights', async () => {
  const catalogue = JSON.parse(await readFile(new URL('../native/dictation/catalog.json', import.meta.url)))
  const model = catalogue.models.find(model => model.id === catalogue.defaultModel)
  const mobile = JSON.parse(await readFile(new URL('../infrastructure/dictation-models/mobile-variant.json', import.meta.url)))
  assert.deepEqual(model.variants['sherpa-onnx'].files, mobile.files)
  assert.ok(catalogue.models.length > 0)
})
