// The size check measures what the build's own compression step wrote. Its
// decisions (budget, main's measurement, tolerance, static locale JSON verification)
// are tested beside it, in scripts/check-bundle-budget.test.mjs; this file covers
// the two scripts together, on files compressed for real.

import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LOCALES, judgeSizes, measureBundle, recordDirectory } from '../scripts/check-bundle-budget.mjs'
import { precompress, precompressedPath } from '../scripts/precompress-dist.mjs'

const html = '<script src="/boot-theme.js"></script>'
  + '<script type="module" crossorigin src="/admin-assets/index-a1.js"></script>'
  + '<link rel="modulepreload" crossorigin href="/admin-assets/vendor-b2.js">'
const manifest = { 'index.html': { file: 'admin-assets/index-a1.js', src: 'index.html', isEntry: true } }
const roomy = { entry: { raw: 5_000, gzip: 1_000 }, initial: { raw: 6_000, gzip: 2_000 }, landing: null }

const builtDist = async (t: test.TestContext, entryBytes: number): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-admin-dist-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dist = join(root, 'dist')
  await mkdir(join(dist, 'admin-assets'), { recursive: true })
  await writeFile(join(dist, 'index.html'), html)
  await writeFile(join(dist, 'admin-assets', 'index-a1.js'), 'x'.repeat(entryBytes))
  await writeFile(join(dist, 'admin-assets', 'vendor-b2.js'), 'export const v = 1\n')
  for (const locale of LOCALES) {
    await writeFile(join(dist, 'admin-assets', `locale-${locale}-d4.json`), '{"shell":{}}')
  }
  await writeFile(join(dist, 'admin-assets', 'font-c3.woff2'), 'binary')
  await mkdir(recordDirectory(dist), { recursive: true })
  await writeFile(join(recordDirectory(dist), 'vite-manifest.json'), JSON.stringify(manifest))
  await precompress(dist)
  return dist
}

test('keeps the real extension last on each precompressed copy, and only for text assets', async (t) => {
  assert.equal(precompressedPath('/d/admin-assets/index-a1.js', 'br'), '/d/admin-assets/index-a1.br.js')
  assert.equal(precompressedPath('/d/admin-assets/locale-cs-d4.json', 'br'), '/d/admin-assets/locale-cs-d4.br.json')
  const dist = await builtDist(t, 10)
  const expectedAssets = [
    'font-c3.woff2',
    'index-a1.br.js', 'index-a1.gz.js', 'index-a1.js',
    ...LOCALES.flatMap((locale) => [
      `locale-${locale}-d4.br.json`,
      `locale-${locale}-d4.gz.json`,
      `locale-${locale}-d4.json`,
    ]),
    'vendor-b2.br.js', 'vendor-b2.gz.js', 'vendor-b2.js',
  ].sort()
  assert.deepEqual((await readdir(join(dist, 'admin-assets'))).sort(), expectedAssets)
  await precompress(dist)
  assert.equal(
    (await readdir(join(dist, 'admin-assets'))).length,
    expectedAssets.length,
    'a rerun does not compress the copies',
  )
})

test('measures the copies the build compressed, and keeps its records out of the served directory', async (t) => {
  const dist = await builtDist(t, 2_000)
  const { sizes, localeFailures } = await measureBundle(dist)
  const entry = join(dist, 'admin-assets', 'index-a1.js')
  assert.equal(sizes.entry.raw, 2_000)
  assert.equal(sizes.entry.gzip, (await stat(precompressedPath(entry, 'gz'))).size)
  assert.equal(sizes.entry.brotli, (await stat(precompressedPath(entry, 'br'))).size)
  assert.ok(sizes.entry.gzip < 100, 'two thousand of one letter compress to almost nothing')
  assert.ok(sizes.initial.raw > sizes.entry.raw)
  assert.deepEqual(sizes.landing, sizes.initial)
  assert.deepEqual(localeFailures, [])
  assert.deepEqual((await readdir(dist)).sort(), ['admin-assets', 'index.html'])
})

test('fails a build with a compiled locale JS chunk or missing static locale JSON', async (t) => {
  const dist = await builtDist(t, 500)
  await rm(join(dist, 'admin-assets', 'locale-cs-d4.json'))
  await writeFile(join(dist, 'admin-assets', 'locale-cs-d4.js'), 'export default {}')
  const { localeFailures } = await measureBundle(dist)
  assert.deepEqual(localeFailures, [
    'unexpected compiled locale JS chunk locale-cs-d4.js; locale catalogs must ship as static JSON assets',
    'missing static locale asset for cs',
  ])
})

test('fails a build whose entry outgrows its raw budget and passes one inside it', async (t) => {
  const { sizes } = await measureBundle(await builtDist(t, 2_000))
  assert.deepEqual(judgeSizes({ sizes, budgets: roomy, enforce: true }).failures, [])
  const tight = { ...roomy, entry: { raw: 1_000, gzip: 1_000 } }
  assert.deepEqual(judgeSizes({ sizes, budgets: tight, enforce: true }).failures, ['entry raw 2,000 bytes is 1,000 over'
    + ' its budget of 1,000. There is no measurement of main to compare with, so the budget applies as it stands.'])
})
