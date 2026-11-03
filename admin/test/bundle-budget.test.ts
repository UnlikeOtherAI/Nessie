import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkBundleBudget, initialScripts } from '../scripts/check-bundle-budget.mjs'
import { precompress, precompressedPath } from '../scripts/precompress-dist.mjs'

const html = '<script src="/boot-theme.js"></script>'
  + '<script type="module" crossorigin src="/admin-assets/index-a1.js"></script>'
  + '<link rel="modulepreload" crossorigin href="/admin-assets/vendor-b2.js">'
const roomy = { entry: { raw: 5_000, gzip: 1_000 }, initial: { raw: 6_000, gzip: 2_000 } }

const builtDist = async (
  t: test.TestContext, entryBytes: number, locale = 'export default{shell:{}}',
): Promise<string> => {
  const dist = await mkdtemp(join(tmpdir(), 'nessie-admin-dist-'))
  t.after(() => rm(dist, { recursive: true, force: true }))
  await mkdir(join(dist, 'admin-assets'))
  await writeFile(join(dist, 'index.html'), html)
  await writeFile(join(dist, 'admin-assets', 'index-a1.js'), 'x'.repeat(entryBytes))
  await writeFile(join(dist, 'admin-assets', 'vendor-b2.js'), 'export const v = 1\n')
  await writeFile(join(dist, 'admin-assets', 'locale-cs-d4.js'), locale)
  await writeFile(join(dist, 'admin-assets', 'font-c3.woff2'), 'binary')
  await precompress(dist)
  return dist
}

test('reads the entry script and its preloaded chunks from index.html', () => {
  assert.deepEqual(initialScripts(html), {
    entry: 'admin-assets/index-a1.js', preloads: ['admin-assets/vendor-b2.js'],
  })
  assert.throws(() => initialScripts('<div></div>'), /exactly one module entry/)
})

test('keeps the real extension last on each precompressed copy, and only for text assets', async (t) => {
  assert.equal(precompressedPath('/d/admin-assets/index-a1.js', 'br'), '/d/admin-assets/index-a1.br.js')
  const dist = await builtDist(t, 10)
  assert.deepEqual((await readdir(join(dist, 'admin-assets'))).sort(), [
    'font-c3.woff2', 'index-a1.br.js', 'index-a1.gz.js', 'index-a1.js',
    'locale-cs-d4.br.js', 'locale-cs-d4.gz.js', 'locale-cs-d4.js',
    'vendor-b2.br.js', 'vendor-b2.gz.js', 'vendor-b2.js',
  ])
  await precompress(dist)
  assert.equal((await readdir(join(dist, 'admin-assets'))).length, 10, 'a rerun does not compress the copies')
})

test('fails a build whose entry outgrows its raw budget and passes one inside it', async (t) => {
  const dist = await builtDist(t, 2_000)
  assert.deepEqual((await checkBundleBudget(dist, roomy)).failures, [])
  const tight = { ...roomy, entry: { raw: 1_000, gzip: 1_000 } }
  const { failures, measured } = await checkBundleBudget(dist, tight)
  assert.equal(measured.entry.raw, 2_000)
  assert.ok(measured.initial.raw > measured.entry.raw)
  assert.deepEqual(failures, ['entry raw 2000 bytes exceeds its budget of 1000'])
})

test('fails a build whose locale chunk imports the entry that awaits it', async (t) => {
  const dist = await builtDist(t, 10, 'import{a as s}from"./index-a1.js";export default{shell:s}')
  assert.deepEqual((await checkBundleBudget(dist, roomy)).failures,
    ['locale-cs-d4.js imports the entry index-a1.js, which awaits it before rendering'])
})
