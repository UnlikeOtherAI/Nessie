import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BASELINE_TOLERANCE, BUDGETS, LANDING_SCREEN, LOCALES, initialScripts, judgeSizes, landingScripts, measureBundle,
  measurementRecord, readBaseline, recordDirectory,
} from './check-bundle-budget.mjs'
import { precompressedPath } from './precompress-dist.mjs'

const script = fileURLToPath(new URL('./check-bundle-budget.mjs', import.meta.url))
const budgets = { entry: { raw: 1000, gzip: 400 }, initial: { raw: 1500, gzip: 600 }, landing: null }
const tolerance = { raw: 10, gzip: 5 }
const size = (raw, gzip = Math.round(raw * 0.3)) => ({ raw, gzip, brotli: Math.round(raw * 0.25) })
const sizes = (entry, initial = entry, landing = initial) => ({ entry, initial, landing })
const main = (entry, initial = entry) => ({ schema: 1, commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', sizes: sizes(entry, initial) })
const judge = (measured, options = {}) => judgeSizes({ sizes: measured, budgets, tolerance, enforce: true, ...options })

const HTML = '<script type="module" crossorigin src="/admin-assets/index-a.js"></script>'
  + '<link rel="modulepreload" crossorigin href="/admin-assets/vendor-b.js">'
const ENTRY = { file: 'admin-assets/index-a.js', src: 'index.html', isEntry: true, imports: ['_vendor-b.js'] }
const VENDOR = { file: 'admin-assets/vendor-b.js', name: 'vendor' }
const MANIFEST_IN_ENTRY = { 'index.html': ENTRY, '_vendor-b.js': VENDOR }
const MANIFEST_OWN_CHUNK = {
  ...MANIFEST_IN_ENTRY,
  [LANDING_SCREEN]: {
    file: 'admin-assets/ChannelsPage-d.js', src: LANDING_SCREEN, isDynamicEntry: true,
    imports: ['index.html', '_vendor-b.js', '_feed-e.js'], dynamicImports: ['src/pages/TablesPage.tsx'],
  },
  // The feed imports the page back: a cycle Rollup allows between chunks.
  '_feed-e.js': { file: 'admin-assets/feed-e.js', imports: ['_vendor-b.js', LANDING_SCREEN] },
  'src/pages/TablesPage.tsx': { file: 'admin-assets/TablesPage-f.js', isDynamicEntry: true, imports: ['index.html'] },
}

/** A built admin with files of chosen sizes; the precompressed copies are a third and a quarter as large. */
const writeDist = async ({
  files, manifest = MANIFEST_IN_ENTRY, locales = LOCALES, localePayload = '{"shell":{}}', extraFiles = {},
  manifestIn = 'records',
}) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-bundle-budget-'))
  const dist = join(root, 'dist')
  await mkdir(join(dist, 'admin-assets'), { recursive: true })
  await writeFile(join(dist, 'index.html'), HTML)
  for (const locale of locales) {
    const file = join(dist, 'admin-assets', `locale-${locale}-c.json`)
    await writeFile(file, localePayload)
    await writeFile(precompressedPath(file, 'gz'), Buffer.from(localePayload))
    await writeFile(precompressedPath(file, 'br'), Buffer.from(localePayload))
  }
  for (const [name, content] of Object.entries(extraFiles)) {
    await writeFile(join(dist, 'admin-assets', name), content)
  }
  for (const [name, bytes] of Object.entries(files)) {
    const file = join(dist, 'admin-assets', name)
    await writeFile(file, Buffer.alloc(bytes, 'a'))
    await writeFile(precompressedPath(file, 'gz'), Buffer.alloc(Math.round(bytes / 3), 'a'))
    await writeFile(precompressedPath(file, 'br'), Buffer.alloc(Math.round(bytes / 4), 'a'))
  }
  if (manifestIn !== 'nowhere') {
    const path = manifestIn === 'records' ? join(recordDirectory(dist), 'vite-manifest.json')
      : join(dist, '.vite', 'manifest.json')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(manifest))
  }
  return { root, dist }
}

const check = (dist, args = [], env = {}) => spawnSync(process.execPath, [script, dist, ...args], {
  encoding: 'utf8', env: { ...process.env, CI: '', GITHUB_OUTPUT: '', GITHUB_SHA: '', ...env },
})

test('reads the entry and its preloads from index.html and refuses a second entry', () => {
  assert.deepEqual(initialScripts(HTML), { entry: 'admin-assets/index-a.js', preloads: ['admin-assets/vendor-b.js'] })
  assert.throws(() => initialScripts(`${HTML}<script type="module" src="/admin-assets/other.js"></script>`),
    /exactly one module entry/)
  assert.throws(() => initialScripts('<p>no script</p>'), /exactly one module entry/)
})

test('the landing screen in the entry adds nothing; as its own chunk it adds that chunk and its static imports', () => {
  assert.deepEqual(landingScripts(MANIFEST_IN_ENTRY, 'admin-assets/index-a.js'), { chunk: null, files: [] })
  const own = landingScripts(MANIFEST_OWN_CHUNK, 'admin-assets/index-a.js')
  assert.equal(own.chunk, 'admin-assets/ChannelsPage-d.js')
  assert.deepEqual(own.files.sort(), ['admin-assets/ChannelsPage-d.js', 'admin-assets/feed-e.js',
    'admin-assets/index-a.js', 'admin-assets/vendor-b.js'])
  assert.ok(!own.files.includes('admin-assets/TablesPage-f.js'), 'a page loaded on demand is not counted')
})

test('refuses a manifest from another build or one with a dangling import', () => {
  assert.throws(() => landingScripts(MANIFEST_IN_ENTRY, 'admin-assets/index-z.js'), /another build/)
  assert.throws(() => landingScripts({ ...MANIFEST_IN_ENTRY,
    [LANDING_SCREEN]: { file: 'admin-assets/ChannelsPage-d.js', imports: ['_gone.js'] } }, 'admin-assets/index-a.js'),
  /_gone\.js/)
})

test('counts the conversation chunk when its manifest entry uses another module path', () => {
  const sharedSource = 'src/facades/notifications/preferences.ts'
  const manifest = {
    ...MANIFEST_IN_ENTRY,
    [sharedSource]: { file: 'admin-assets/ChannelsPage-d.js', src: sharedSource, imports: ['_vendor-b.js'] },
  }
  assert.deepEqual(landingScripts(manifest, ENTRY.file), {
    chunk: 'admin-assets/ChannelsPage-d.js',
    files: ['admin-assets/ChannelsPage-d.js', VENDOR.file],
  })
})

test('under budget passes, whatever main measures', () => {
  for (const baseline of [null, main(size(100)), main(size(5000))]) {
    assert.deepEqual(judge(sizes(size(1000, 400)), { baseline }), { over: [], failures: [], notes: [] })
  }
})

test('over budget with nothing to compare with fails on the budget and says so', () => {
  const { over, failures, notes } = judge(sizes(size(1016, 300)))
  assert.deepEqual(over, [{ name: 'entry', kind: 'raw', measured: 1016, budget: 1000, over: 16 }])
  assert.deepEqual(notes, [])
  assert.equal(failures.length, 1)
  assert.match(failures[0], /entry raw 1,016 bytes is 16 over its budget of 1,000\. There is no measurement of main/)
})

test('over budget but no larger than main passes and says main is over', () => {
  for (const mainEntry of [1016, 1200]) {
    const { over, failures, notes } = judge(sizes(size(1016, 300)), { baseline: main(size(mainEntry, 300)) })
    assert.deepEqual(failures, [])
    assert.equal(over[0].tolerated, true)
    assert.match(notes[0], /main is over: this build is no larger than main's 1,(016|200) at a1b2c3d4e5\./)
  }
})

test('over budget and larger than main within the tolerance passes; one byte more fails', () => {
  const within = judge(sizes(size(1026, 300)), { baseline: main(size(1016, 300)) })
  assert.deepEqual(within.failures, [])
  assert.match(within.notes[0], /this build is 10 bytes larger than main's 1,016 at a1b2c3d4e5, within the 10 bytes allowed/)
  const beyond = judge(sizes(size(1027, 300)), { baseline: main(size(1016, 300)) })
  assert.deepEqual(beyond.notes, [])
  assert.match(beyond.failures[0],
    /entry raw 1,027 bytes is 27 over its budget of 1,000, and 11 bytes larger than main's 1,016 at a1b2c3d4e5: more than the 10 bytes allowed/)
})

test('a branch that grows while main is under budget fails only once it crosses the budget', () => {
  assert.deepEqual(judge(sizes(size(990, 300)), { baseline: main(size(500, 100)) }).failures, [])
  assert.equal(judge(sizes(size(1001, 300)), { baseline: main(size(500, 100)) }).failures.length, 1)
})

test('raw and gzip, entry and initial are judged each on their own', () => {
  const measured = sizes(size(1016, 406), size(1600, 500))
  const { over, failures, notes } = judge(measured, { baseline: main(size(1016, 400), size(1400, 500)) })
  assert.deepEqual(over.map((item) => `${item.name} ${item.kind}`), ['entry raw', 'entry gzip', 'initial raw'])
  assert.equal(notes.length, 1, 'entry raw equals main')
  assert.equal(failures.length, 2)
  assert.match(failures[0], /entry gzip 406 bytes is 6 over its budget of 400, and 6 bytes larger .* the 5 bytes allowed/)
  assert.match(failures[1], /initial raw 1,600 bytes is 100 over its budget of 1,500, and 200 bytes larger/)
})

test('a size main did not measure falls back to its budget', () => {
  const baseline = { schema: 1, commit: null, sizes: { initial: size(1600, 500) } }
  const { failures, notes } = judge(sizes(size(1016, 300), size(1600, 500)), { baseline })
  assert.match(failures[0], /entry raw .* There is no measurement of main/)
  assert.match(notes[0], /initial raw .* no larger than main's 1,600\./)
})

test('a size without a budget never fails, and a reporting build fails on nothing', () => {
  assert.deepEqual(judge(sizes(size(900, 300), size(1400, 500), size(9_000_000))).over, [])
  const report = judge(sizes(size(5000, 2000)), { enforce: false, baseline: main(size(1000, 300)) })
  assert.deepEqual(report.failures, [])
  assert.equal(report.over.length, 4)
  assert.equal(report.notes.length, 4)
  assert.match(judge(sizes(size(1016, 300)), { enforce: false }).notes[0], /over its budget of 1,000\.$/)
})

test('the stated tolerance and budgets are what the decision uses by default', () => {
  assert.deepEqual(BASELINE_TOLERANCE, { raw: 1024, gzip: 512 })
  for (const kind of ['raw', 'gzip']) {
    assert.ok(BUDGETS.entry[kind] < BUDGETS.initial[kind] && BUDGETS.initial[kind] < BUDGETS.landing[kind], kind)
  }
  const entry = size(BUDGETS.entry.raw + 2000, 1000)
  const at = (added) => main(size(entry.raw - added, 1000), size(entry.raw - added, 1000))
  assert.deepEqual(judgeSizes({ sizes: sizes(entry), baseline: at(1024), enforce: true }).failures, [])
  assert.equal(judgeSizes({ sizes: sizes(entry), baseline: at(1025), enforce: true }).failures.length, 1)
})

test('measures the served files and sums the three sizes for both shapes of the landing screen', async () => {
  const inEntry = await writeDist({ files: { 'index-a.js': 900, 'vendor-b.js': 300 } })
  const ownChunk = await writeDist({ manifest: MANIFEST_OWN_CHUNK, manifestIn: 'dist',
    files: { 'index-a.js': 600, 'vendor-b.js': 300, 'ChannelsPage-d.js': 240, 'feed-e.js': 120, 'TablesPage-f.js': 4000 } })
  try {
    const first = await measureBundle(inEntry.dist)
    assert.deepEqual(first.sizes.entry, { raw: 900, gzip: 300, brotli: 225 })
    assert.deepEqual(first.sizes.initial, { raw: 1200, gzip: 400, brotli: 300 })
    assert.deepEqual(first.sizes.landing, first.sizes.initial)
    assert.equal(first.landing.chunk, null)
    assert.deepEqual(first.localeFailures, [])
    const second = await measureBundle(ownChunk.dist)
    assert.deepEqual(second.sizes.entry, { raw: 600, gzip: 200, brotli: 150 })
    assert.deepEqual(second.sizes.initial, { raw: 900, gzip: 300, brotli: 225 })
    assert.deepEqual(second.sizes.landing, { raw: 1260, gzip: 420, brotli: 315 })
    assert.equal(second.landing.chunk, 'admin-assets/ChannelsPage-d.js')
    assert.equal(second.landing.files.length, 4)
  } finally {
    await rm(inEntry.root, { recursive: true, force: true })
    await rm(ownChunk.root, { recursive: true, force: true })
  }
})

test('names a build with no manifest, a missing compressed copy, compiled locale JS chunks, or missing locale JSON', async () => {
  const bare = await writeDist({ files: { 'index-a.js': 10, 'vendor-b.js': 10 }, manifestIn: 'nowhere' })
  const brokenLocales = await writeDist({
    files: { 'index-a.js': 10, 'vendor-b.js': 10 },
    locales: LOCALES.filter((locale) => locale !== 'cs'),
    extraFiles: { 'locale-en-GB-c.js': 'export default {}' },
  })
  const invalidJson = await writeDist({
    files: { 'index-a.js': 10, 'vendor-b.js': 10 },
    locales: ['en-GB'],
    localePayload: '{bad',
  })
  try {
    await assert.rejects(measureBundle(bare.dist), /Vite's manifest is missing/)
    const { localeFailures } = await measureBundle(brokenLocales.dist)
    assert.deepEqual(localeFailures, [
      'unexpected compiled locale JS chunk locale-en-GB-c.js; locale catalogs must ship as static JSON assets',
      'missing static locale asset for cs',
    ])
    const malformed = await measureBundle(invalidJson.dist)
    assert.ok(malformed.localeFailures.some((failure) => failure.includes('locale-en-GB-c.json is not valid JSON')))
    await rm(precompressedPath(join(brokenLocales.dist, 'admin-assets/vendor-b.js'), 'gz'))
    await assert.rejects(measureBundle(brokenLocales.dist), /vendor-b\.gz\.js is missing; run scripts\/precompress-dist\.mjs/)
  } finally {
    await rm(bare.root, { recursive: true, force: true })
    await rm(brokenLocales.root, { recursive: true, force: true })
    await rm(invalidJson.root, { recursive: true, force: true })
  }
})

test('a baseline is a measurement another build wrote, or a stated reason', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-bundle-baseline-'))
  try {
    const path = join(root, 'baseline.json')
    assert.match((await readBaseline(path)).reason, /does not exist/)
    await writeFile(path, 'not json')
    assert.match((await readBaseline(path)).reason, /is not JSON/)
    await writeFile(path, JSON.stringify({ schema: 2, sizes: sizes(size(1)) }))
    assert.match((await readBaseline(path)).reason, /is not a bundle measurement/)
    const measured = { entry: 'e.js', preloads: [], landing: { screen: LANDING_SCREEN, chunk: null, files: ['e.js'] }, sizes: sizes(size(7)) }
    const record = measurementRecord({ measured, over: [], commit: 'c'.repeat(40) })
    await writeFile(path, JSON.stringify(record))
    assert.deepEqual(await readBaseline(path), { baseline: record, reason: null })
    assert.deepEqual(record.budgets, BUDGETS)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the command fails a local build over its budget, reports under CI, and decides against main when told to', async () => {
  const over = BUDGETS.entry.raw + 15_445
  // The words are checked against whatever the budget is today.
  const written = (bytes) => bytes.toLocaleString('en-US')
  const { root, dist } = await writeDist({ files: { 'index-a.js': over, 'vendor-b.js': 300 } })
  // Main's files, compressed as this fixture's are: a third of their raw size.
  const baselineAt = async (entryRaw) => {
    const path = join(root, `baseline-${entryRaw}.json`)
    const gzip = Math.round(entryRaw / 3)
    await writeFile(path, JSON.stringify(main(size(entryRaw, gzip), size(entryRaw + 300, gzip + 100))))
    return path
  }
  try {
    const local = check(dist)
    assert.equal(local.status, 1)
    assert.ok(local.stderr.includes(`Admin bundle check failed:\n  entry raw ${written(over)} bytes is 15,445 over its budget of `
      + `${written(BUDGETS.entry.raw)}. There is no measurement of main`), local.stderr)
    const record = JSON.parse(await readFile(join(recordDirectory(dist), 'bundle-size.json'), 'utf8'))
    assert.equal(record.sizes.entry.raw, over)
    assert.equal(record.over.length, 2, 'entry gzip is over too')

    const underCi = check(dist, [], { CI: 'true' })
    assert.equal(underCi.status, 0, underCi.stderr)
    assert.match(underCi.stdout, /Over budget\. Under CI the workflow decides in a step of its own\./)

    const outputs = join(root, 'outputs.txt')
    const out = join(root, 'out', 'size.json')
    const report = check(dist, ['--report', '--out', out], { CI: 'true', GITHUB_OUTPUT: outputs, GITHUB_SHA: 'd'.repeat(40) })
    assert.equal(report.status, 0, report.stderr)
    assert.match(report.stdout, /Over budget\. This run reports and does not fail on size\./)
    assert.equal(await readFile(outputs, 'utf8'), 'state=over\n')
    assert.equal(JSON.parse(await readFile(out, 'utf8')).commit, 'd'.repeat(40))

    const same = check(dist, ['--enforce', '--baseline', await baselineAt(over)], { CI: 'true' })
    assert.equal(same.status, 0, same.stderr)
    assert.ok(same.stdout.includes(`main is over: this build is no larger than main's ${written(over)} at a1b2c3d4e5.`), same.stdout)

    const heavier = check(dist, ['--enforce', '--baseline', await baselineAt(over - 5000)], { CI: 'true' })
    assert.equal(heavier.status, 1)
    assert.ok(heavier.stderr.includes(
      `and 5,000 bytes larger than main's ${written(over - 5000)} at a1b2c3d4e5: more than the 1,024 bytes allowed`,
    ), heavier.stderr)

    const missing = check(dist, ['--enforce', '--baseline', join(root, 'none.json')], { CI: 'true' })
    assert.equal(missing.status, 1)
    assert.match(missing.stdout, /no measurement of main: .*none\.json does not exist/)
    assert.match(missing.stderr, /There is no measurement of main to compare with, so the budget applies as it stands/)

    assert.equal(check(dist, ['--report', '--enforce']).status, 1)
    assert.equal(check(dist, ['--surprise']).status, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a compiled locale JS chunk or missing locale JSON fails a build that only reports', async () => {
  const { root, dist } = await writeDist({
    files: { 'index-a.js': 10, 'vendor-b.js': 10 },
    locales: LOCALES.filter((locale) => locale !== 'fr'),
    extraFiles: { 'locale-en-GB-c.js': 'export default {}' },
  })
  try {
    const under = check(dist, ['--report'], { GITHUB_OUTPUT: join(root, 'outputs.txt') })
    assert.equal(under.status, 1)
    assert.match(under.stderr, /unexpected compiled locale JS chunk locale-en-GB-c\.js/)
    assert.match(under.stderr, /missing static locale asset for fr/)
    assert.equal(await readFile(join(root, 'outputs.txt'), 'utf8'), 'state=under\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
