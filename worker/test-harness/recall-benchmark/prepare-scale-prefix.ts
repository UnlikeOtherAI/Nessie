import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import { buildCorpus, storeAt } from './corpus.js'
import { embeddingKey } from './embeddings.js'
import type { BenchCorpus } from './types.js'

const [baselineDir, outputDir, sizeArg = '20000'] = process.argv.slice(2)
if (!baselineDir || !outputDir) throw new Error('Pass <frozen-baseline-directory> <new-output-directory> [largest-size]')
const size = Number(sizeArg)
assert.ok([3000, 10000, 20000].includes(size), 'Requested size must be 3000, 10000 or 20000')
const load = (name: string) => readFileSync(resolve(baselineDir, name))
const hash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex')
const frozenBytes = load('corpus.json')
const frozen = JSON.parse(frozenBytes.toString('utf8')) as BenchCorpus
assert.equal(hash(frozenBytes), 'b12cd4f8b83fca92a1373c1f474ecd9015f01cf4e028bc2076acfcc18afbb8fb')
assert.equal(frozen.queries.length, 341)
const extended = buildCorpus(size - frozen.core.length, 'own')
assert.deepEqual(frozen.queries, extended.queries)
assert.deepEqual(frozen.core, extended.core)
const sharedLength = Math.min(frozen.filler.length, extended.filler.length)
assert.deepEqual(frozen.filler.slice(0, sharedLength), extended.filler.slice(0, sharedLength))
assert.equal(storeAt(extended, size).length, size)

const manifestBytes = load('embedding.json')
const manifest = JSON.parse(manifestBytes.toString('utf8')) as { model: string; asymmetric: boolean; file: string }
assert.equal(manifest.model, 'jina-embeddings-v3')
assert.equal(manifest.asymmetric, true)
assert.equal(manifest.file, basename(manifest.file))
const cache = load(manifest.file)
const keys = new Set<string>()
for (const line of cache.toString('utf8').trimEnd().split('\n')) {
  const { k, v } = JSON.parse(line) as { k: string; v: string }
  assert.match(k, /^[a-f0-9]{64}$/u)
  assert.ok(!keys.has(k), `Duplicate key in frozen cache: ${k}`)
  assert.equal(Buffer.from(v, 'base64').length, 4096)
  keys.add(k)
}
const noneKeys = (texts: string[]) => new Set(texts.map(text => embeddingKey('none', text)))
const queries = extended.queries.map(query => query.text)
const atSize = (count: number) => [...noneKeys([...queries, ...storeAt(extended, count).map(memory => memory.text)])]
const missingBySize = Object.fromEntries([300, 1000, 3000, 10000, 20000].filter(count => count <= size)
  .map(count => [count, atSize(count).filter(key => !keys.has(key)).length]))
assert.equal(missingBySize[1000], 0)
const retired = extended.core.filter(memory => memory.supersededBy !== null).length
const extendedBytes = Buffer.from(JSON.stringify(extended))
const receipt = {
  sourceCorpusSha256: hash(frozenBytes), extendedCorpusSha256: hash(extendedBytes), cacheSha256: hash(cache),
  sourceCacheKeys: keys.size, questionCount: queries.length, verifiedCore: extended.core.length,
  verifiedFillerPrefix: sharedLength, largestNominalSize: size, retiredInResolved: retired,
  missingThoughtKeysBeforeEmbedding: missingBySize,
}
mkdirSync(resolve(outputDir))
writeFileSync(resolve(outputDir, 'corpus.json'), extendedBytes, { flag: 'wx' })
writeFileSync(resolve(outputDir, 'embedding.json'), manifestBytes, { flag: 'wx' })
copyFileSync(resolve(baselineDir, manifest.file), resolve(outputDir, manifest.file))
writeFileSync(resolve(outputDir, 'verified-prefix.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
process.stdout.write(JSON.stringify(receipt, null, 2) + '\n')
