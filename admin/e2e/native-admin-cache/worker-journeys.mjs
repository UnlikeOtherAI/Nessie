import assert from 'node:assert/strict'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright-core'
import { composeShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'
import { serveAdminCache } from './server.mjs'

// Real Chromium service worker, IndexedDB and CacheStorage. No mocked worker
// APIs or Playwright request routes; this suite stays outside CI.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE ?? resolve(repo, '.nessie/testing/native-admin-cache/worker-journeys'))
const root = resolve(output, 'server')
await mkdir(resolve(root, 'admin-assets'), { recursive: true })
for (const file of ['sw.js', 'native-admin-cache-store.js', 'native-admin-cache-controller.js', 'native-admin-cache-worker.js']) {
  await cp(resolve(repo, 'admin/public', file), resolve(root, file))
}
const icon = Buffer.concat(Array.from({ length: 32 }, (_, index) => createHash('sha256').update(String(index)).digest()))
await writeFile(resolve(root, 'favicon.ico'), icon)
const release = async (label) => {
  await writeFile(resolve(root, 'index.html'), `<!doctype html><html><head><title>Nessie ${label}</title>`
    + '<link rel="icon" href="data:,"></head>'
    + `<body><main>Release ${label}</main><script src="/admin-assets/main.js"></script></body></html>`)
  await writeFile(resolve(root, 'admin-assets/main.js'), `window.release = '${label}'`)
  await writeFile(resolve(root, 'admin-assets/unvisited.js'), `export default '${label}'`)
  const result = await writeNativeAdminBundle(root)
  return { ...JSON.parse(await readFile(resolve(root, '.nessie-native-admin-version.json'), 'utf8')), label,
    manifest: JSON.parse(await readFile(resolve(root, '.nessie-native-admin/manifests', `${result.version}.json`), 'utf8')) }
}
const a = await release('A')
const fixture = await serveAdminCache({ directory: root, latencyMs: 20, gzipArchive: true })
let context
let publicContext
let documentContext
let page
const results = []
const record = async (name) => {
  results.push({ name, passedAt: new Date().toISOString() })
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  process.stdout.write(`PASS ${name}\n`)
}
const launch = async () => {
  context = await chromium.launchPersistentContext(resolve(output, 'profile'), {
    executablePath: process.env.CHROMIUM_PATH || undefined, headless: true,
    args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1'],
  })
  await composeShellBoot(context)
  page = context.pages()[0] ?? await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${fixture.origin}/channels`)
}
const rpc = (target, command) => target.evaluate((command) => new Promise((done, reject) => {
  const channel = new MessageChannel()
  const timer = setTimeout(() => { channel.port1.close(); reject(new Error('worker reply timeout')) }, 20_000)
  channel.port1.onmessage = ({ data }) => { clearTimeout(timer); channel.port1.close(); done(data) }
  navigator.serviceWorker.controller.postMessage({ type: 'nessie.native-admin-cache', ...command }, [channel.port2])
}), command)
const status = (target = page) => rpc(target, { action: 'status' })
const stage = async (candidate, action = 'accept', target = page, extra = {}) => rpc(target, {
  action, version: candidate.version, manifestSha256: candidate.manifestSha256,
  operationId: crypto.randomUUID(), expectedGeneration: (await status(target)).generation,
  deadline: Date.now() + 120_000, ...extra,
})
const version = (target = page) => target.locator('meta[name="nessie-admin-release"]').getAttribute('content')
const assertVersion = async (candidate, target = page) => {
  assert.equal(await version(target), candidate.version)
  await target.waitForFunction((label) => window.release === label, candidate.label)
}
const object = (candidate, path) => {
  const file = candidate.manifest.files.find((file) => file.url === path)
  return `/.nessie-native-admin/objects/${file.sha256}${extname(path) || '.bin'}`
}
const clearHttpCache = async () => {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.clearBrowserCache')
  await cdp.detach()
}
try {
  await launch()
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?nativeCache=1')
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise((done) => navigator.serviceWorker
      .addEventListener('controllerchange', done, { once: true }))
  })
  assert.equal((await rpc(page, { action: 'status', version: a.version })).selected, a.version)
  const b = await release('B') // Mutable URLs now contain B before A's first seed.
  await rpc(page, { action: 'dismiss', version: b.version })
  const encodedIcon = await fetch(`${fixture.origin.replace('app.localhost', '127.0.0.1')}${object(a, '/favicon.ico')}`, {
    headers: { 'accept-encoding': 'gzip' },
  })
  assert.equal(encodedIcon.headers.get('content-encoding'), 'gzip')
  assert(Number(encodedIcon.headers.get('content-length')) > icon.length)
  assert.deepEqual(Buffer.from(await encodedIcon.arrayBuffer()), icon)
  assert.equal((await stage(a, 'seed')).active, a.version)
  await record('complete release accepts gzip wire bytes larger than the decoded inventory size')
  await context.close()
  fixture.setOffline(true); fixture.resetRequests()
  await launch()
  await assertVersion(a)
  assert.equal((await status()).dismissed, b.version)
  assert.equal(await page.evaluate(async () => (await import('/admin-assets/unvisited.js')).default), 'A')
  assert.equal(fixture.requests.filter((request) => !request.api).reduce((sum, request) => sum + request.bytes, 0), 0)
  await record('deployment during first adoption; Cancel survives process restart; unvisited chunk offline')

  fixture.setOffline(false)
  assert.equal((await stage(b)).active, b.version)
  await page.reload(); await assertVersion(b)
  const savedName = await page.evaluate(async (version) => (await caches.keys())
    .find((name) => name.startsWith(`nessie-native-admin-${version}-`)), b.version)
  await page.evaluate(async (name) => { await (await caches.open(name)).delete('/index.html') }, savedName)
  await page.reload(); await assertVersion(b)
  await page.evaluate(async (name) => { await (await caches.open(name)).put('/admin-assets/main.js',
    new Response('window.release="CORRUPT"', { headers: { 'content-type': 'text/javascript' } })) }, savedName)
  await page.reload(); await assertVersion(b)
  const c = await release('C')
  await page.evaluate((name) => caches.delete(name), savedName)
  await clearHttpCache()
  fixture.setOffline(true)
  await page.reload()
  await page.getByRole('link', { name: 'Try again', exact: true }).waitFor()
  await page.screenshot({ path: resolve(output, 'cache-loss-offline.png') })
  fixture.setOffline(false)
  await page.getByRole('link', { name: 'Try again', exact: true }).click()
  await assertVersion(b)
  await record('missing HTML, corrupt script and cache eviction repair only the accepted release; offline retry recovers')

  const older = await context.newPage()
  await older.goto(`${fixture.origin}/channels`); await assertVersion(b, older)
  assert.equal((await stage(c)).active, c.version)
  await page.reload(); await assertVersion(c)
  await assertVersion(b, older)
  const oldWindowStatus = await rpc(older, { action: 'status', version: b.version })
  assert.equal(oldWindowStatus.pinnedVersion, b.version, 'foreground readiness retains the old window pin')
  assert.equal(oldWindowStatus.selected, c.version)
  const d = await release('D')
  assert.equal((await rpc(page, { action: 'status', version: d.version })).pinnedVersion, null,
    'a newly loaded unaccepted version cannot establish its own pin')
  assert.equal((await stage(d, 'seed')).ok, false, 'seeding cannot accept an unselected deployment')
  assert.equal((await stage(d, 'accept', older)).active, d.version)
  await older.reload(); await assertVersion(d, older)
  await assertVersion(c)
  await record('concurrent windows keep independent pins; older window explicitly accepts the newest release')

  const e = await release('E')
  const blocked = object(e, '/admin-assets/main.js')
  fixture.holdPath(blocked)
  const id = crypto.randomUUID()
  const command = { action: 'accept', version: e.version, operationId: id,
    expectedGeneration: (await status()).generation, deadline: Date.now() + 10_000 }
  const waiting = rpc(page, command)
  const waitUntil = Date.now() + 10_000
  while (!fixture.requests.some((request) => request.path === blocked) && Date.now() < waitUntil) {
    await new Promise((done) => setTimeout(done, 10))
  }
  assert(fixture.requests.some((request) => request.path === blocked), 'acceptance reaches held object')
  assert.equal((await rpc(page, { action: 'cancel', operationId: id, version: e.version })).operation.status, 'cancelled')
  fixture.releasePath(blocked)
  assert.equal((await waiting).ok, false)
  assert.equal((await status()).active, d.version)
  const tombstone = crypto.randomUUID()
  await rpc(page, { action: 'cancel', operationId: tombstone, version: e.version })
  assert.equal((await stage(e, 'accept', page, { operationId: tombstone })).ok, false)
  await record('interrupted acceptance and cancellation tombstone prevent late activation')

  fixture.holdPath(blocked)
  const superseded = stage(e)
  await new Promise((done) => setTimeout(done, 150))
  await rpc(older, { action: 'dismiss', version: e.version })
  fixture.releasePath(blocked)
  const supersededResult = await superseded
  assert.equal(supersededResult.operation.status, 'conflict')
  assert.equal((await status()).active, d.version)
  await record('newer Cancel fences an acceptance owned by another renderer')

  await clearHttpCache()
  fixture.corrupt(blocked)
  assert.equal((await stage(e)).ok, false)
  assert.equal((await status()).active, d.version)
  fixture.corrupt(null)
  assert.equal((await stage(e)).active, e.version)
  await page.reload(); await assertVersion(e)
  await record('download integrity failure preserves selected release and a fresh retry succeeds')

  const f = await release('F')
  const delayed = object(f, '/admin-assets/main.js')
  fixture.holdPath(delayed)
  const expired = stage(f, 'accept', page, { deadline: Date.now() + 400 })
  await new Promise((done) => setTimeout(done, 600))
  fixture.releasePath(delayed)
  assert.equal((await expired).ok, false)
  assert.equal((await status()).active, e.version)
  await record('worker-enforced deadline prevents activation after the caller deadline')

  const oldController = await page.evaluate(() => navigator.serviceWorker.controller.scriptURL)
  await writeFile(resolve(root, 'sw.js'), `${await readFile(resolve(repo, 'admin/public/sw.js'), 'utf8')}\n// replacement\n`)
  await page.evaluate(async () => {
    const changed = new Promise((done) => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }))
    await (await navigator.serviceWorker.getRegistration()).update()
    await changed
  })
  assert.equal((await status()).protocol, 1)
  assert.equal((await status()).active, e.version)
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller.scriptURL), oldController)
  await page.reload(); await assertVersion(e)
  await record('service worker replacement retains accepted release and protocol readiness')

  publicContext = await chromium.launchPersistentContext(resolve(output, 'public-profile'), {
    executablePath: process.env.CHROMIUM_PATH || undefined, headless: true,
    args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1'],
  })
  await composeShellBoot(publicContext)
  const publicPage = publicContext.pages()[0]
  await publicPage.goto(`${fixture.origin}/newsletter/subscribe/example`)
  await publicPage.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?nativeCache=1')
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise((done) => navigator.serviceWorker
      .addEventListener('controllerchange', done, { once: true }))
  })
  const publicStatus = await rpc(publicPage, { action: 'status', version: f.version })
  assert.equal(publicStatus.cacheable, false)
  assert.equal(publicStatus.selected, null, 'public first visits cannot select an admin release')
  assert.equal((await stage(f, 'seed', publicPage)).ok, false)
  await publicPage.goto(`${fixture.origin}/channels`)
  assert.equal((await rpc(publicPage, { action: 'status', version: f.version })).cacheable, true)
  assert.equal((await stage(f, 'seed', publicPage)).active, f.version)
  await record('public first visits cannot select, pin or seed the native admin installation')

  documentContext = await chromium.launchPersistentContext(resolve(output, 'document-profile'), {
    executablePath: process.env.CHROMIUM_PATH || undefined, headless: true,
    args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1'],
  })
  await composeShellBoot(documentContext)
  const nativePage = documentContext.pages()[0]
  await nativePage.goto(fixture.origin + '/channels')
  assert.equal(await nativePage.evaluate(() => navigator.serviceWorker.controller), null)
  for (const script of ['native-admin-cache-store.js', 'native-admin-cache-controller.js']) {
    await nativePage.addScriptTag({ url: fixture.origin + '/' + script })
  }
  const nativeResult = await nativePage.evaluate(async (candidate) => {
    const source = { id: 'native-document', url: location.href }
    const controller = self.createNessieNativeAdminCacheController(async () => [source])
    const command = (message, client = source) => controller.command({ type: 'nessie.native-admin-cache', ...message }, client)
    let forgedError
    try { await command({ action: 'status', version: candidate.version }, { ...source, url: 'https://untrusted.invalid/' }) }
    catch (error) { forgedError = error.code }
    const before = await self.nessieNativeAdminStore.state()
    const initial = await command({ action: 'status', version: candidate.version })
    const operationId = crypto.randomUUID()
    const seed = { action: 'seed', version: candidate.version, manifestSha256: candidate.manifestSha256,
      operationId, expectedGeneration: initial.generation, deadline: Date.now() + 60_000 }
    const prepared = await command(seed)
    const replayed = await command(seed)
    let ownerError
    try { await command({ action: 'cancel', version: candidate.version, operationId }, { ...source, id: 'other-document' }) }
    catch (error) { ownerError = error.code }
    const publicStatus = await command({ action: 'status', version: candidate.version },
      { id: 'public-document', url: location.origin + '/newsletter/subscribe/example' })
    const release = await self.nessieNativeAdminStore.read('release:' + candidate.version)
    const script = await (await (await caches.open(release.cacheName)).match('/admin-assets/main.js')).text()
    return { forgedError, before, prepared, replayed, ownerError, publicStatus, script }
  }, f)
  assert.equal(nativeResult.forgedError, 'invalid-client')
  assert.equal(nativeResult.before.selected, null, 'forged origins cannot establish a selection')
  assert.equal(nativeResult.prepared.active, f.version)
  assert.equal(nativeResult.replayed.operation.id, nativeResult.prepared.operation.id)
  assert.equal(nativeResult.replayed.operation.status, 'committed')
  assert.equal(nativeResult.ownerError, 'operation-owner')
  assert.equal(nativeResult.publicStatus.cacheable, false)
  assert.equal(nativeResult.publicStatus.pinnedVersion, null)
  assert.equal(nativeResult.script, "window.release = 'F'")
  await record('document transport uses the same verified cache, idempotent operations, origin boundary and owner fences')

} catch (error) {
  await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
  await writeFile(
    resolve(output, 'failure.json'),
    JSON.stringify({ error: String(error), requests: fixture.requests }, null, 2),
  )
  throw error
} finally {
  await documentContext?.close()
  await publicContext?.close()
  await context?.close()
  await fixture.close()
}
